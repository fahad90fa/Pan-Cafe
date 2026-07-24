import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma, type Member, type MemberTransaction } from '@prisma/client';
import type { MemberDTO, MemberTxType } from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { clientIp, requireAdmin, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { logAudit } from '../services/audit';
import { recordPayment } from '../services/payments';

const MAX_CODE_ATTEMPTS = 8;

function toMemberDTO(m: Member): MemberDTO {
  return {
    id: m.id,
    code: m.code,
    fullName: m.fullName,
    phone: m.phone,
    email: m.email,
    balance: m.balance,
    active: m.active,
    notes: m.notes,
    createdAt: m.createdAt.toISOString(),
  };
}

function toTxDTO(t: MemberTransaction): {
  id: string;
  type: MemberTxType;
  amount: number;
  note: string | null;
  createdAt: string;
} {
  return {
    id: t.id,
    type: t.type as MemberTxType,
    amount: t.amount,
    note: t.note,
    createdAt: t.createdAt.toISOString(),
  };
}

async function findMemberOr404(id: string): Promise<Member> {
  const member = await prisma.member.findUnique({ where: { id } });
  if (!member) throw new ApiError(404, 'Member not found');
  return member;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function randomCode(): string {
  return `M${randomInt(0, 1_000_000).toString().padStart(6, '0')}`;
}

const codeSchema = z
  .string()
  .trim()
  .min(3)
  .max(20)
  .regex(/^[A-Za-z0-9-]+$/, 'Code may contain only letters, digits and dashes');
const fullNameSchema = z.string().trim().min(1).max(80);
const phoneSchema = z.string().trim().max(20);
const emailSchema = z.string().trim().email().max(120);
const notesSchema = z.string().trim().max(500);

const createSchema = z
  .object({
    code: codeSchema.optional(),
    fullName: fullNameSchema,
    phone: phoneSchema.optional(),
    email: emailSchema.optional(),
    notes: notesSchema.optional(),
  })
  .strict();

const patchSchema = z
  .object({
    fullName: fullNameSchema.optional(),
    phone: phoneSchema.nullable().optional(),
    email: emailSchema.nullable().optional(),
    notes: notesSchema.nullable().optional(),
    active: z.boolean().optional(),
  })
  .strict();

const topupSchema = z
  .object({
    amount: z.number().int().positive().max(100_000_000),
    method: z.enum(['CASH', 'CARD']),
  })
  .strict();

const adjustSchema = z
  .object({
    amount: z
      .number()
      .int()
      .refine((v) => v !== 0, 'amount must not be zero'),
    note: z.string().trim().min(1).max(200),
  })
  .strict();

export const membersRouter = Router();
membersRouter.use(requireAuth);

membersRouter.get(
  '/',
  h(async (req, res) => {
    const raw = req.query.q;
    const q = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';
    const members = await prisma.member.findMany({
      where: q
        ? { OR: [{ code: { contains: q } }, { fullName: { contains: q } }, { phone: { contains: q } }] }
        : {},
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
      take: 50,
    });
    res.json(members.map(toMemberDTO));
  })
);

membersRouter.get(
  '/:id',
  h(async (req, res) => {
    const id = req.params.id as string;
    const member = await prisma.member.findUnique({
      where: { id },
      include: { transactions: { orderBy: { createdAt: 'desc' }, take: 20 } },
    });
    if (!member) throw new ApiError(404, 'Member not found');
    const spent = await prisma.memberTransaction.aggregate({
      where: { memberId: id, type: 'SPEND' },
      _sum: { amount: true },
    });
    res.json({
      ...toMemberDTO(member),
      totalSpent: Math.abs(spent._sum.amount ?? 0),
      transactions: member.transactions.map(toTxDTO),
    });
  })
);

membersRouter.get(
  '/:id/transactions',
  h(async (req, res) => {
    const id = req.params.id as string;
    await findMemberOr404(id);
    const takeRaw = Number(req.query.take);
    const take = Number.isFinite(takeRaw) ? Math.min(100, Math.max(1, Math.floor(takeRaw))) : 50;
    const transactions = await prisma.memberTransaction.findMany({
      where: { memberId: id },
      orderBy: { createdAt: 'desc' },
      take,
    });
    res.json(transactions.map(toTxDTO));
  })
);

membersRouter.post(
  '/',
  validateBody(createSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    const data = {
      fullName: body.fullName,
      phone: body.phone ?? null,
      email: body.email ?? null,
      notes: body.notes ?? null,
    };

    let member: Member | null = null;
    if (body.code) {
      try {
        member = await prisma.member.create({ data: { ...data, code: body.code } });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ApiError(409, 'A member with that code already exists');
        throw err;
      }
    } else {
      for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS && !member; attempt++) {
        try {
          member = await prisma.member.create({ data: { ...data, code: randomCode() } });
        } catch (err) {
          // generated-code collision: try again with a fresh code
          if (!isUniqueViolation(err)) throw err;
        }
      }
      if (!member) throw new ApiError(409, 'Could not allocate a unique member code, please retry');
    }

    logAudit({
      staffId: req.staff!.sub,
      action: 'member.create',
      entity: 'Member',
      entityId: member.id,
      detail: { code: member.code, fullName: member.fullName },
      ip: clientIp(req),
    });
    res.status(201).json(toMemberDTO(member));
  })
);

membersRouter.patch(
  '/:id',
  validateBody(patchSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const patch = req.body as z.infer<typeof patchSchema>;
    await findMemberOr404(id);

    const data: Prisma.MemberUpdateInput = {
      ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
      ...(patch.email !== undefined ? { email: patch.email } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.active !== undefined ? { active: patch.active } : {}),
    };
    const updated = await prisma.member.update({ where: { id }, data });

    logAudit({
      staffId: req.staff!.sub,
      action: 'member.update',
      entity: 'Member',
      entityId: id,
      detail: patch,
      ip: clientIp(req),
    });
    res.json(toMemberDTO(updated));
  })
);

membersRouter.post(
  '/:id/topup',
  validateBody(topupSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const body = req.body as z.infer<typeof topupSchema>;
    await findMemberOr404(id);

    const [updated] = await prisma.$transaction([
      prisma.member.update({
        where: { id },
        data: { balance: { increment: body.amount } },
      }),
      prisma.memberTransaction.create({
        data: { memberId: id, type: 'TOPUP', amount: body.amount, staffId: req.staff!.sub },
      }),
    ]);
    await recordPayment({
      amount: body.amount,
      method: body.method,
      staffId: req.staff!.sub,
      memberId: id,
      note: 'Balance top-up',
    });

    logAudit({
      staffId: req.staff!.sub,
      action: 'member.topup',
      entity: 'Member',
      entityId: id,
      detail: { amount: body.amount, method: body.method },
      ip: clientIp(req),
    });
    res.json(toMemberDTO(updated));
  })
);

membersRouter.post(
  '/:id/adjust',
  requireAdmin,
  validateBody(adjustSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const body = req.body as z.infer<typeof adjustSchema>;

    // Balance check and write happen in one transaction so a concurrent
    // spend cannot slip the balance below zero between them.
    const updated = await prisma.$transaction(async (tx) => {
      const member = await tx.member.findUnique({ where: { id } });
      if (!member) throw new ApiError(404, 'Member not found');
      if (member.balance + body.amount < 0) {
        throw new ApiError(409, 'Adjustment would make the balance negative');
      }
      const m = await tx.member.update({
        where: { id },
        data: { balance: { increment: body.amount } },
      });
      await tx.memberTransaction.create({
        data: {
          memberId: id,
          type: 'ADJUST',
          amount: body.amount,
          note: body.note,
          staffId: req.staff!.sub,
        },
      });
      return m;
    });

    logAudit({
      staffId: req.staff!.sub,
      action: 'member.adjust',
      entity: 'Member',
      entityId: id,
      detail: { amount: body.amount, note: body.note },
      ip: clientIp(req),
    });
    res.json(toMemberDTO(updated));
  })
);
