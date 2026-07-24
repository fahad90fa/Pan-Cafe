import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import type { AuditLogDTO } from '@pancafe/shared';
import { prisma } from '../db';
import { h } from '../errors';
import { requireAdmin, requireAuth } from '../middleware/auth';

const DEFAULT_TAKE = 50;
const MAX_TAKE = 200;

function intParam(raw: unknown, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(0, Math.floor(n)));
}

function strParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim().slice(0, 100);
  return value === '' ? undefined : value;
}

export const auditRouter = Router();
auditRouter.use(requireAuth, requireAdmin);

auditRouter.get(
  '/',
  h(async (req, res) => {
    const take = Math.max(1, intParam(req.query.take, DEFAULT_TAKE, MAX_TAKE));
    const skip = intParam(req.query.skip, 0, Number.MAX_SAFE_INTEGER);
    const action = strParam(req.query.action);
    const entity = strParam(req.query.entity);
    const staffId = strParam(req.query.staffId);

    const where: Prisma.AuditLogWhereInput = {
      ...(action !== undefined ? { action } : {}),
      ...(entity !== undefined ? { entity } : {}),
      ...(staffId !== undefined ? { staffId } : {}),
    };

    const [logs, total] = await prisma.$transaction([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
        include: { staff: { select: { displayName: true } } },
      }),
      prisma.auditLog.count({ where }),
    ]);

    const rows: AuditLogDTO[] = logs.map((log) => ({
      id: log.id,
      staffId: log.staffId,
      staffName: log.staff?.displayName ?? null,
      action: log.action,
      entity: log.entity,
      entityId: log.entityId,
      detail: log.detail,
      ip: log.ip,
      createdAt: log.createdAt.toISOString(),
    }));

    res.json({ rows, total });
  })
);
