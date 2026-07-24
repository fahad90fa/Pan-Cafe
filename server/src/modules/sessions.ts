import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import type { SessionMode, SessionStatus } from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import {
  endSession,
  extendSession,
  getActiveSessions,
  pauseSession,
  resumeSession,
  startSession,
} from '../services/sessionEngine';

interface SessionHistoryRow {
  id: string;
  computerName: string;
  memberName: string | null;
  staffName: string | null;
  mode: SessionMode;
  status: SessionStatus;
  startedAt: string;
  endedAt: string | null;
  plannedMinutes: number | null;
  amountDue: number;
  amountPaid: number;
}

/** The engine loads sessions with findUniqueOrThrow; check first so a bad id is a 404, not a 500. */
async function assertSessionExists(id: string): Promise<void> {
  const found = await prisma.session.findUnique({ where: { id }, select: { id: true } });
  if (!found) throw new ApiError(404, 'Session not found');
}

/** Defensive integer coercion for query params. */
function coerceInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function optionalId(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

const idSchema = z.string().min(1).max(64);

const startSchema = z
  .object({
    computerId: idSchema,
    mode: z.enum(['PREPAID_TIME', 'OPEN_TIME', 'MEMBER_BALANCE']),
    tariffId: idSchema.optional(),
    plannedMinutes: z.number().int().min(1).max(1440).optional(),
    memberId: idSchema.optional(),
    method: z.enum(['CASH', 'CARD']).optional(),
  })
  .strict();

const endSchema = z
  .object({
    method: z.enum(['CASH', 'CARD', 'MEMBER_BALANCE']).optional(),
  })
  .strict();

const extendSchema = z
  .object({
    addMinutes: z.number().int().min(1).max(1440),
    method: z.enum(['CASH', 'CARD']),
  })
  .strict();

export const sessionsRouter = Router();
sessionsRouter.use(requireAuth);

sessionsRouter.get(
  '/active',
  h(async (_req, res) => {
    res.json(await getActiveSessions());
  })
);

sessionsRouter.post(
  '/start',
  validateBody(startSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof startSchema>;
    const info = await startSession({ ...body, staffId: req.staff!.sub });
    res.status(201).json(info);
  })
);

sessionsRouter.post(
  '/:id/end',
  validateBody(endSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const { method } = req.body as z.infer<typeof endSchema>;
    await assertSessionExists(id);
    res.json(await endSession(id, { staffId: req.staff!.sub, method }));
  })
);

sessionsRouter.post(
  '/:id/cancel',
  h(async (req, res) => {
    const id = req.params.id as string;
    await assertSessionExists(id);
    res.json(await endSession(id, { staffId: req.staff!.sub, cancelled: true }));
  })
);

sessionsRouter.post(
  '/:id/pause',
  h(async (req, res) => {
    const id = req.params.id as string;
    await assertSessionExists(id);
    await pauseSession(id, req.staff!.sub);
    res.json({ ok: true });
  })
);

sessionsRouter.post(
  '/:id/resume',
  h(async (req, res) => {
    const id = req.params.id as string;
    await assertSessionExists(id);
    await resumeSession(id, req.staff!.sub);
    res.json({ ok: true });
  })
);

sessionsRouter.post(
  '/:id/extend',
  validateBody(extendSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const { addMinutes, method } = req.body as z.infer<typeof extendSchema>;
    await assertSessionExists(id);
    res.json(await extendSession(id, addMinutes, req.staff!.sub, method));
  })
);

sessionsRouter.get(
  '/history',
  h(async (req, res) => {
    const take = coerceInt(req.query.take, 25, 1, 100);
    const skip = coerceInt(req.query.skip, 0, 0, 1_000_000);
    const computerId = optionalId(req.query.computerId);
    const memberId = optionalId(req.query.memberId);

    const where: Prisma.SessionWhereInput = {
      status: { in: ['COMPLETED', 'CANCELLED'] },
      ...(computerId ? { computerId } : {}),
      ...(memberId ? { memberId } : {}),
    };

    const [sessions, total] = await prisma.$transaction([
      prisma.session.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        skip,
        take,
        include: { computer: true, member: true, staff: true },
      }),
      prisma.session.count({ where }),
    ]);

    const rows: SessionHistoryRow[] = sessions.map((s) => ({
      id: s.id,
      computerName: s.computer.name,
      memberName: s.member?.fullName ?? null,
      staffName: s.staff?.displayName ?? null,
      mode: s.mode as SessionMode,
      status: s.status as SessionStatus,
      startedAt: s.startedAt.toISOString(),
      endedAt: s.endedAt ? s.endedAt.toISOString() : null,
      plannedMinutes: s.plannedMinutes,
      amountDue: s.amountDue,
      amountPaid: s.amountPaid,
    }));

    res.json({ rows, total });
  })
);
