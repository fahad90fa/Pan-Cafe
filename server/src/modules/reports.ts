import { Router, type Request } from 'express';
import { z } from 'zod';
import type { PaymentMethod } from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { validateQuery } from '../middleware/validate';

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;

/** Local-time midnight of the given date. */
function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Local-midnight start of the calendar window covering the last `days` days, today included. */
function windowStart(days: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
}

/** 'YYYY-MM-DD' in local server time. */
function dayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Defensive integer query param: clamps into [min, max], falls back to `def`. */
function intQuery(raw: unknown, def: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

type RevenueBuckets = Record<PaymentMethod, number> & { total: number };

/**
 * Payment totals per method within [from, to]. MEMBER_BALANCE is kept as its
 * own bucket since it is prepaid money being spent, not fresh cash.
 */
async function revenueByMethod(from: Date, to?: Date): Promise<RevenueBuckets> {
  const groups = await prisma.payment.groupBy({
    by: ['method'],
    where: { createdAt: { gte: from, ...(to ? { lte: to } : {}) } },
    _sum: { amount: true },
  });
  const rev: Record<PaymentMethod, number> = { CASH: 0, CARD: 0, MEMBER_BALANCE: 0 };
  for (const g of groups) {
    if (g.method === 'CASH' || g.method === 'CARD' || g.method === 'MEMBER_BALANCE') {
      rev[g.method] = g._sum.amount ?? 0;
    }
  }
  return { ...rev, total: rev.CASH + rev.CARD + rev.MEMBER_BALANCE };
}

const summaryQuerySchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .strict();

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

reportsRouter.get(
  '/today',
  h(async (_req, res) => {
    const start = startOfDay(new Date());
    const [revenue, sessionsStarted, activeSessions, ordersCount, printJobs, newMembers, products] =
      await Promise.all([
        revenueByMethod(start),
        prisma.session.count({ where: { startedAt: { gte: start } } }),
        prisma.session.count({ where: { status: 'ACTIVE' } }),
        // Cancelled orders are excluded from all order stats in this module.
        prisma.order.count({ where: { status: { not: 'CANCELLED' }, createdAt: { gte: start } } }),
        prisma.printJob.count({ where: { createdAt: { gte: start } } }),
        prisma.member.count({ where: { createdAt: { gte: start } } }),
        prisma.product.findMany({
          where: { active: true },
          select: { id: true, name: true, stockQty: true, lowStockThreshold: true },
        }),
      ]);
    const lowStockProducts = products
      .filter((p) => p.stockQty <= p.lowStockThreshold)
      .sort((a, b) => a.stockQty - b.stockQty)
      .slice(0, 200);
    res.json({
      revenue,
      sessionsStarted,
      activeSessions,
      ordersCount,
      printJobs,
      newMembers,
      lowStockProducts,
    });
  })
);

reportsRouter.get(
  '/summary',
  requireAdmin,
  validateQuery(summaryQuerySchema),
  h(async (req, res) => {
    const q = (req as Request & { validatedQuery: z.infer<typeof summaryQuerySchema> })
      .validatedQuery;
    const to = q.to ?? new Date();
    const from = q.from ?? new Date(to.getTime() - 7 * DAY_MS);
    if (from.getTime() > to.getTime()) throw new ApiError(400, 'from must not be after to');
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
      throw new ApiError(400, `Date range must not exceed ${MAX_RANGE_DAYS} days`);
    }
    const range = { gte: from, lte: to };

    const [revenue, paymentsCount, endedSessions, orderAgg, topupAgg, printAgg] =
      await Promise.all([
        revenueByMethod(from, to),
        prisma.payment.count({ where: { createdAt: range } }),
        prisma.session.findMany({
          where: { status: 'COMPLETED', endedAt: range },
          select: { startedAt: true, endedAt: true, pausedMsTotal: true, amountPaid: true },
        }),
        prisma.order.aggregate({
          where: { status: { not: 'CANCELLED' }, createdAt: range },
          _count: true,
          _sum: { total: true },
        }),
        prisma.memberTransaction.aggregate({
          where: { type: 'TOPUP', createdAt: range },
          _sum: { amount: true },
        }),
        prisma.printJob.aggregate({
          where: { createdAt: range },
          _count: true,
          _sum: { pages: true, amount: true },
        }),
      ]);

    let sessionMs = 0;
    let sessionRevenue = 0;
    for (const s of endedSessions) {
      if (s.endedAt) {
        sessionMs += Math.max(0, s.endedAt.getTime() - s.startedAt.getTime() - s.pausedMsTotal);
      }
      sessionRevenue += s.amountPaid;
    }

    res.json({
      from: from.toISOString(),
      to: to.toISOString(),
      revenue,
      paymentsCount,
      sessions: {
        count: endedSessions.length,
        minutes: Math.floor(sessionMs / 60_000),
        revenue: sessionRevenue,
      },
      orders: { count: orderAgg._count, total: orderAgg._sum.total ?? 0 },
      topups: topupAgg._sum.amount ?? 0,
      printing: {
        jobs: printAgg._count,
        pages: printAgg._sum.pages ?? 0,
        amount: printAgg._sum.amount ?? 0,
      },
    });
  })
);

reportsRouter.get(
  '/daily',
  requireAdmin,
  h(async (req, res) => {
    const days = intQuery(req.query.days, 14, 7, 90);
    const from = windowStart(days);

    const [payments, sessions] = await Promise.all([
      prisma.payment.findMany({
        where: { createdAt: { gte: from } },
        select: { amount: true, method: true, createdAt: true },
      }),
      prisma.session.findMany({
        where: { startedAt: { gte: from } },
        select: { startedAt: true },
      }),
    ]);

    interface DailyEntry {
      date: string;
      cash: number;
      card: number;
      memberBalance: number;
      total: number;
      sessionsStarted: number;
    }
    const entries: DailyEntry[] = [];
    const buckets = new Map<string, DailyEntry>();
    for (let i = 0; i < days; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
      const entry: DailyEntry = {
        date: dayKey(d),
        cash: 0,
        card: 0,
        memberBalance: 0,
        total: 0,
        sessionsStarted: 0,
      };
      entries.push(entry);
      buckets.set(entry.date, entry);
    }

    for (const p of payments) {
      const e = buckets.get(dayKey(p.createdAt));
      if (!e) continue;
      if (p.method === 'CASH') e.cash += p.amount;
      else if (p.method === 'CARD') e.card += p.amount;
      else if (p.method === 'MEMBER_BALANCE') e.memberBalance += p.amount;
    }
    for (const s of sessions) {
      const e = buckets.get(dayKey(s.startedAt));
      if (e) e.sessionsStarted += 1;
    }
    for (const e of entries) {
      e.total = e.cash + e.card + e.memberBalance;
    }

    res.json(entries);
  })
);

reportsRouter.get(
  '/top-products',
  requireAdmin,
  h(async (req, res) => {
    const days = intQuery(req.query.days, 30, 1, 365);
    const from = windowStart(days);

    const groups = await prisma.orderItem.groupBy({
      by: ['productId'],
      where: { order: { status: { not: 'CANCELLED' }, createdAt: { gte: from } } },
      _sum: { qty: true, total: true },
      orderBy: { _sum: { total: 'desc' } },
      take: 10,
    });

    const products = await prisma.product.findMany({
      where: { id: { in: groups.map((g) => g.productId) } },
      select: { id: true, name: true },
    });
    const nameById = new Map(products.map((p) => [p.id, p.name]));

    res.json(
      groups.map((g) => ({
        productId: g.productId,
        name: nameById.get(g.productId) ?? 'Unknown product',
        qtySold: g._sum.qty ?? 0,
        revenue: g._sum.total ?? 0,
      }))
    );
  })
);

reportsRouter.get(
  '/usage',
  requireAdmin,
  h(async (req, res) => {
    const days = intQuery(req.query.days, 14, 1, 90);
    const from = windowStart(days);

    const sessions = await prisma.session.findMany({
      where: { startedAt: { gte: from } },
      select: {
        computerId: true,
        startedAt: true,
        endedAt: true,
        pausedAt: true,
        pausedMsTotal: true,
        amountPaid: true,
        computer: { select: { name: true } },
      },
    });

    interface UsageEntry {
      computerId: string;
      name: string;
      sessions: number;
      ms: number;
      revenue: number;
    }
    const now = Date.now();
    const byComputer = new Map<string, UsageEntry>();
    for (const s of sessions) {
      let e = byComputer.get(s.computerId);
      if (!e) {
        e = { computerId: s.computerId, name: s.computer.name, sessions: 0, ms: 0, revenue: 0 };
        byComputer.set(s.computerId, e);
      }
      // Still-active sessions count elapsed time up to now, excluding pauses.
      const end = s.endedAt ? s.endedAt.getTime() : now;
      const pausedLive = !s.endedAt && s.pausedAt ? now - s.pausedAt.getTime() : 0;
      e.sessions += 1;
      e.ms += Math.max(0, end - s.startedAt.getTime() - s.pausedMsTotal - pausedLive);
      e.revenue += s.amountPaid;
    }

    res.json(
      [...byComputer.values()]
        .sort((a, b) => b.revenue - a.revenue)
        .map((e) => ({
          computerId: e.computerId,
          name: e.name,
          sessions: e.sessions,
          minutes: Math.floor(e.ms / 60_000),
          revenue: e.revenue,
        }))
    );
  })
);
