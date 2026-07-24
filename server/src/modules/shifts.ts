import { Router } from 'express';
import { z } from 'zod';
import type { Shift } from '@prisma/client';
import type { PaymentMethod, ShiftDTO } from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { clientIp, requireAdmin, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { logAudit } from '../services/audit';

const MAX_CASH = 100_000_000;

type ShiftWithStaff = Shift & { staff: { displayName: string } };

const staffNameInclude = { staff: { select: { displayName: true } } } as const;

function toShiftDTO(s: ShiftWithStaff): ShiftDTO {
  return {
    id: s.id,
    staffId: s.staffId,
    staffName: s.staff.displayName,
    openedAt: s.openedAt.toISOString(),
    closedAt: s.closedAt ? s.closedAt.toISOString() : null,
    openingCash: s.openingCash,
    closingCash: s.closingCash,
    expectedCash: s.expectedCash,
    notes: s.notes,
  };
}

/** Totals of a shift's payments per method (zero for absent methods). */
async function paymentsByMethod(shiftId: string): Promise<Record<PaymentMethod, number>> {
  const groups = await prisma.payment.groupBy({
    by: ['method'],
    where: { shiftId },
    _sum: { amount: true },
  });
  const totals: Record<PaymentMethod, number> = { CASH: 0, CARD: 0, MEMBER_BALANCE: 0 };
  for (const g of groups) {
    if (g.method === 'CASH' || g.method === 'CARD' || g.method === 'MEMBER_BALANCE') {
      totals[g.method] = g._sum.amount ?? 0;
    }
  }
  return totals;
}

function findOpenShift(staffId: string): Promise<ShiftWithStaff | null> {
  return prisma.shift.findFirst({
    where: { staffId, closedAt: null },
    orderBy: { openedAt: 'desc' },
    include: staffNameInclude,
  });
}

const openSchema = z
  .object({
    openingCash: z.number().int().min(0).max(MAX_CASH),
  })
  .strict();

const closeSchema = z
  .object({
    closingCash: z.number().int().min(0).max(MAX_CASH),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const shiftsRouter = Router();
shiftsRouter.use(requireAuth);

shiftsRouter.get(
  '/current',
  h(async (req, res) => {
    const shift = await findOpenShift(req.staff!.sub);
    if (!shift) {
      res.json(null);
      return;
    }
    const byMethod = await paymentsByMethod(shift.id);
    res.json({ shift: toShiftDTO(shift), byMethod });
  })
);

shiftsRouter.post(
  '/open',
  validateBody(openSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof openSchema>;
    const existing = await findOpenShift(req.staff!.sub);
    if (existing) throw new ApiError(409, 'You already have an open shift');

    const shift = await prisma.shift.create({
      data: { staffId: req.staff!.sub, openingCash: body.openingCash },
      include: staffNameInclude,
    });

    logAudit({
      staffId: req.staff!.sub,
      action: 'shift.open',
      entity: 'Shift',
      entityId: shift.id,
      detail: { openingCash: body.openingCash },
      ip: clientIp(req),
    });
    res.status(201).json(toShiftDTO(shift));
  })
);

shiftsRouter.post(
  '/close',
  validateBody(closeSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof closeSchema>;
    const shift = await findOpenShift(req.staff!.sub);
    if (!shift) throw new ApiError(404, 'No open shift to close');

    const byMethod = await paymentsByMethod(shift.id);
    const expectedCash = shift.openingCash + byMethod.CASH;
    const difference = body.closingCash - expectedCash;

    const updated = await prisma.shift.update({
      where: { id: shift.id },
      data: {
        closingCash: body.closingCash,
        expectedCash,
        notes: body.notes ?? null,
        closedAt: new Date(),
      },
      include: staffNameInclude,
    });

    logAudit({
      staffId: req.staff!.sub,
      action: 'shift.close',
      entity: 'Shift',
      entityId: shift.id,
      detail: { closingCash: body.closingCash, expectedCash, difference },
      ip: clientIp(req),
    });
    res.json({
      shift: toShiftDTO(updated),
      summary: {
        openingCash: shift.openingCash,
        cashPayments: byMethod.CASH,
        cardPayments: byMethod.CARD,
        memberBalancePayments: byMethod.MEMBER_BALANCE,
        expectedCash,
        closingCash: body.closingCash,
        difference,
      },
    });
  })
);

shiftsRouter.get(
  '/',
  requireAdmin,
  h(async (req, res) => {
    const takeRaw = Number(req.query.take);
    const take = Number.isFinite(takeRaw) ? Math.min(100, Math.max(1, Math.floor(takeRaw))) : 50;
    const [rows, total] = await Promise.all([
      prisma.shift.findMany({
        orderBy: { openedAt: 'desc' },
        take,
        include: staffNameInclude,
      }),
      prisma.shift.count(),
    ]);
    res.json({ rows: rows.map(toShiftDTO), total });
  })
);

shiftsRouter.get(
  '/:id/summary',
  h(async (req, res) => {
    const id = req.params.id as string;
    const shift = await prisma.shift.findUnique({ where: { id }, include: staffNameInclude });
    if (!shift) throw new ApiError(404, 'Shift not found');
    if (req.staff!.role !== 'ADMIN' && shift.staffId !== req.staff!.sub) {
      throw new ApiError(403, 'You may only view your own shifts');
    }

    const [byMethod, payments] = await Promise.all([
      paymentsByMethod(shift.id),
      prisma.payment.findMany({
        where: { shiftId: shift.id },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { id: true, amount: true, method: true, note: true, createdAt: true },
      }),
    ]);

    res.json({
      shift: toShiftDTO(shift),
      byMethod,
      payments: payments.map((p) => ({
        id: p.id,
        amount: p.amount,
        method: p.method as PaymentMethod,
        note: p.note,
        createdAt: p.createdAt.toISOString(),
      })),
    });
  })
);
