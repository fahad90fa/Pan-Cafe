import {
  costForSeconds,
  secondsAffordable,
  EV_AGENT_LOCK,
  EV_AGENT_UNLOCK,
  EV_AGENT_UPDATE,
  EV_AGENT_WARNING,
  EV_COMPUTERS_CHANGED,
  EV_SESSION_ENDED,
  EV_SESSION_STARTED,
  EV_SESSION_TICK,
  EV_SESSION_WARNING,
  type ActiveSessionInfo,
  type AgentSessionView,
  type PaymentMethod,
  type SessionMode,
} from '@pancafe/shared';
import { config } from '../config';
import { prisma } from '../db';
import { ApiError } from '../errors';
import {
  emitDashboard,
  isAgentOnline,
  registerSessionViewProvider,
  sendToAgent,
} from '../realtime';
import { logAudit } from './audit';
import { recordPayment } from './payments';
import { getSettings } from './settings';

type SessionWithRelations = Awaited<ReturnType<typeof loadActiveSession>>;

function loadActiveSession(id: string) {
  return prisma.session.findUniqueOrThrow({
    where: { id },
    include: { computer: true, member: true, tariff: true },
  });
}

function elapsedSeconds(s: {
  startedAt: Date;
  pausedAt: Date | null;
  pausedMsTotal: number;
}): number {
  const now = Date.now();
  const pausedLive = s.pausedAt ? now - s.pausedAt.getTime() : 0;
  const ms = now - s.startedAt.getTime() - s.pausedMsTotal - pausedLive;
  return Math.max(0, Math.floor(ms / 1000));
}

function remainingSecondsFor(
  s: SessionWithRelations,
  elapsed: number
): number | null {
  if (s.mode === 'PREPAID_TIME') {
    return (s.plannedMinutes ?? 0) * 60 - elapsed;
  }
  if (s.mode === 'MEMBER_BALANCE') {
    const balance = s.member?.balance ?? 0;
    return secondsAffordable(balance, s.pricePerHour) - elapsed;
  }
  return null; // OPEN_TIME
}

export function toActiveInfo(s: SessionWithRelations): ActiveSessionInfo {
  const elapsed = elapsedSeconds(s);
  const remaining = remainingSecondsFor(s, elapsed);
  const currentCost =
    s.mode === 'PREPAID_TIME' ? s.amountDue : costForSeconds(elapsed, s.pricePerHour);
  return {
    id: s.id,
    computerId: s.computerId,
    computerName: s.computer.name,
    memberId: s.memberId,
    memberName: s.member?.fullName ?? null,
    mode: s.mode as SessionMode,
    tariffId: s.tariffId,
    tariffName: s.tariff?.name ?? null,
    pricePerHour: s.pricePerHour,
    startedAt: s.startedAt.toISOString(),
    plannedMinutes: s.plannedMinutes,
    remainingSeconds: remaining,
    elapsedSeconds: elapsed,
    currentCost,
    pausedAt: s.pausedAt ? s.pausedAt.toISOString() : null,
  };
}

async function toAgentView(s: SessionWithRelations): Promise<AgentSessionView> {
  const settings = await getSettings();
  const elapsed = elapsedSeconds(s);
  return {
    sessionId: s.id,
    mode: s.mode as SessionMode,
    startedAt: s.startedAt.toISOString(),
    plannedMinutes: s.plannedMinutes,
    remainingSeconds: remainingSecondsFor(s, elapsed),
    memberName: s.member?.fullName ?? null,
    cafeName: settings.cafeName,
  };
}

export async function getActiveSessions(): Promise<ActiveSessionInfo[]> {
  const sessions = await prisma.session.findMany({
    where: { status: 'ACTIVE' },
    include: { computer: true, member: true, tariff: true },
  });
  return sessions.map(toActiveInfo);
}

export interface StartSessionOpts {
  computerId: string;
  mode: SessionMode;
  staffId: string;
  tariffId?: string;
  plannedMinutes?: number;
  memberId?: string;
  /** how the up-front prepaid amount is collected */
  method?: PaymentMethod;
}

export async function startSession(opts: StartSessionOpts): Promise<ActiveSessionInfo> {
  const computer = await prisma.computer.findUnique({ where: { id: opts.computerId } });
  if (!computer || !computer.active) throw new ApiError(404, 'Computer not found');
  if (computer.status === 'MAINTENANCE')
    throw new ApiError(409, 'Computer is in maintenance mode');
  const existing = await prisma.session.findFirst({
    where: { computerId: opts.computerId, status: 'ACTIVE' },
  });
  if (existing) throw new ApiError(409, 'Computer already has an active session');

  const tariff = opts.tariffId
    ? await prisma.tariff.findUnique({ where: { id: opts.tariffId } })
    : await prisma.tariff.findFirst({ where: { isDefault: true, active: true } });
  if (!tariff || !tariff.active) throw new ApiError(400, 'A valid tariff is required');

  // Freeze an effective hourly rate on the session so later tariff edits
  // never change the price of a running session.
  let pricePerHour = tariff.pricePerHour;
  let plannedMinutes: number | null = null;
  let amountDue = 0;

  if (opts.mode === 'PREPAID_TIME') {
    if (tariff.kind === 'PACKAGE') {
      if (!tariff.fixedMinutes || tariff.fixedPrice == null)
        throw new ApiError(400, 'Package tariff is misconfigured');
      plannedMinutes = tariff.fixedMinutes;
      amountDue = tariff.fixedPrice;
      pricePerHour = Math.round((tariff.fixedPrice * 60) / tariff.fixedMinutes);
    } else {
      if (!opts.plannedMinutes || opts.plannedMinutes <= 0)
        throw new ApiError(400, 'plannedMinutes is required for prepaid sessions');
      plannedMinutes = opts.plannedMinutes;
      amountDue = costForSeconds(plannedMinutes * 60, pricePerHour);
    }
  }

  let memberId: string | null = null;
  if (opts.mode === 'MEMBER_BALANCE') {
    if (!opts.memberId) throw new ApiError(400, 'memberId is required for member sessions');
    const member = await prisma.member.findUnique({ where: { id: opts.memberId } });
    if (!member || !member.active) throw new ApiError(404, 'Member not found');
    if (member.balance <= 0) throw new ApiError(409, 'Member has no balance');
    if (pricePerHour <= 0) throw new ApiError(400, 'Member sessions need an hourly tariff');
    memberId = member.id;
  } else if (opts.memberId) {
    memberId = opts.memberId; // informational link (e.g. member paying cash)
  }

  const session = await prisma.session.create({
    data: {
      computerId: opts.computerId,
      memberId,
      staffId: opts.staffId,
      tariffId: tariff.id,
      mode: opts.mode,
      pricePerHour,
      plannedMinutes,
      amountDue,
      amountPaid: opts.mode === 'PREPAID_TIME' ? amountDue : 0,
    },
    include: { computer: true, member: true, tariff: true },
  });

  if (opts.mode === 'PREPAID_TIME' && amountDue > 0) {
    await recordPayment({
      amount: amountDue,
      method: opts.method ?? 'CASH',
      staffId: opts.staffId,
      sessionId: session.id,
      memberId,
      note: `Prepaid ${plannedMinutes} min on ${session.computer.name}`,
    });
  }

  await prisma.computer.update({
    where: { id: opts.computerId },
    data: { status: 'IN_SESSION' },
  });

  sendToAgent(opts.computerId, EV_AGENT_UNLOCK, await toAgentView(session));
  const info = toActiveInfo(session);
  emitDashboard(EV_SESSION_STARTED, info);
  emitDashboard(EV_COMPUTERS_CHANGED, {});
  logAudit({
    staffId: opts.staffId,
    action: 'session.start',
    entity: 'Session',
    entityId: session.id,
    detail: { computer: session.computer.name, mode: opts.mode, amountDue },
  });
  return info;
}

export interface EndSessionOpts {
  staffId?: string;
  cancelled?: boolean;
  /** collect outstanding money (open time + attached orders) with this method */
  method?: PaymentMethod;
}

export interface EndSessionResult {
  sessionId: string;
  status: 'COMPLETED' | 'CANCELLED';
  elapsedSeconds: number;
  timeCost: number;
  ordersTotal: number;
  totalDue: number;
  collected: boolean;
}

export async function endSession(
  sessionId: string,
  opts: EndSessionOpts = {}
): Promise<EndSessionResult> {
  const s = await loadActiveSession(sessionId);
  if (s.status !== 'ACTIVE') throw new ApiError(409, 'Session is not active');

  let elapsed = elapsedSeconds(s);
  if (s.mode === 'PREPAID_TIME' && s.plannedMinutes) {
    elapsed = Math.min(elapsed, s.plannedMinutes * 60);
  }

  const cancelled = opts.cancelled === true;
  let timeCost = 0;
  if (!cancelled) {
    if (s.mode === 'PREPAID_TIME') timeCost = s.amountDue;
    else timeCost = costForSeconds(elapsed, s.pricePerHour);
  }

  // Attached unpaid orders become due at checkout.
  const openOrders = await prisma.order.findMany({
    where: { sessionId: s.id, status: 'ON_SESSION' },
  });
  const ordersTotal = cancelled ? 0 : openOrders.reduce((sum, o) => sum + o.total, 0);

  let amountPaid = s.amountPaid;
  let collected = false;

  if (!cancelled && s.mode === 'MEMBER_BALANCE' && s.memberId) {
    // Time is drawn from the member balance, never below zero.
    const member = await prisma.member.findUniqueOrThrow({ where: { id: s.memberId } });
    const charge = Math.min(timeCost, member.balance);
    timeCost = charge;
    await prisma.$transaction([
      prisma.member.update({
        where: { id: member.id },
        data: { balance: { decrement: charge } },
      }),
      prisma.memberTransaction.create({
        data: {
          memberId: member.id,
          type: 'SPEND',
          amount: -charge,
          note: `Session time on ${s.computer.name}`,
          staffId: opts.staffId ?? null,
          sessionId: s.id,
        },
      }),
    ]);
    amountPaid += charge;
  }

  const dueNow =
    (s.mode === 'OPEN_TIME' && !cancelled ? timeCost : 0) + ordersTotal;

  if (dueNow > 0 && opts.method) {
    if (opts.method === 'MEMBER_BALANCE') {
      if (!s.memberId) throw new ApiError(400, 'No member attached to this session');
      const member = await prisma.member.findUniqueOrThrow({ where: { id: s.memberId } });
      if (member.balance < dueNow) throw new ApiError(409, 'Member balance is insufficient');
      await prisma.$transaction([
        prisma.member.update({
          where: { id: member.id },
          data: { balance: { decrement: dueNow } },
        }),
        prisma.memberTransaction.create({
          data: {
            memberId: member.id,
            type: 'SPEND',
            amount: -dueNow,
            note: `Checkout on ${s.computer.name}`,
            staffId: opts.staffId ?? null,
            sessionId: s.id,
          },
        }),
      ]);
    }
    if (opts.staffId) {
      await recordPayment({
        amount: dueNow,
        method: opts.method,
        staffId: opts.staffId,
        sessionId: s.id,
        memberId: s.memberId,
        note: `Checkout ${s.computer.name}`,
      });
    }
    amountPaid += dueNow;
    collected = true;
    if (openOrders.length > 0) {
      await prisma.order.updateMany({
        where: { id: { in: openOrders.map((o) => o.id) } },
        data: { status: 'PAID' },
      });
    }
  }

  const finalStatus = cancelled ? 'CANCELLED' : 'COMPLETED';
  await prisma.session.update({
    where: { id: s.id },
    data: {
      status: finalStatus,
      endedAt: new Date(),
      pausedAt: null,
      amountDue: cancelled ? 0 : timeCost + ordersTotal,
      amountPaid,
    },
  });
  await prisma.computer.update({
    where: { id: s.computerId },
    data: { status: isAgentOnline(s.computerId) ? 'LOCKED' : 'OFFLINE' },
  });

  sendToAgent(s.computerId, EV_AGENT_LOCK, {});
  emitDashboard(EV_SESSION_ENDED, { sessionId: s.id, computerId: s.computerId });
  emitDashboard(EV_COMPUTERS_CHANGED, {});
  logAudit({
    staffId: opts.staffId ?? null,
    action: cancelled ? 'session.cancel' : 'session.end',
    entity: 'Session',
    entityId: s.id,
    detail: { computer: s.computer.name, elapsed, timeCost, ordersTotal },
  });

  return {
    sessionId: s.id,
    status: finalStatus,
    elapsedSeconds: elapsed,
    timeCost,
    ordersTotal,
    totalDue: dueNow,
    collected,
  };
}

export async function pauseSession(sessionId: string, staffId: string): Promise<void> {
  const s = await loadActiveSession(sessionId);
  if (s.status !== 'ACTIVE') throw new ApiError(409, 'Session is not active');
  if (s.pausedAt) throw new ApiError(409, 'Session is already paused');
  await prisma.session.update({ where: { id: s.id }, data: { pausedAt: new Date() } });
  sendToAgent(s.computerId, EV_AGENT_LOCK, { paused: true });
  emitDashboard(EV_COMPUTERS_CHANGED, {});
  logAudit({ staffId, action: 'session.pause', entity: 'Session', entityId: s.id });
}

export async function resumeSession(sessionId: string, staffId: string): Promise<void> {
  const s = await loadActiveSession(sessionId);
  if (s.status !== 'ACTIVE' || !s.pausedAt) throw new ApiError(409, 'Session is not paused');
  const pausedMs = Date.now() - s.pausedAt.getTime();
  const updated = await prisma.session.update({
    where: { id: s.id },
    data: { pausedAt: null, pausedMsTotal: { increment: pausedMs } },
    include: { computer: true, member: true, tariff: true },
  });
  sendToAgent(s.computerId, EV_AGENT_UNLOCK, await toAgentView(updated));
  emitDashboard(EV_COMPUTERS_CHANGED, {});
  logAudit({ staffId, action: 'session.resume', entity: 'Session', entityId: s.id });
}

export async function extendSession(
  sessionId: string,
  addMinutes: number,
  staffId: string,
  method: PaymentMethod
): Promise<ActiveSessionInfo> {
  if (addMinutes <= 0) throw new ApiError(400, 'addMinutes must be positive');
  const s = await loadActiveSession(sessionId);
  if (s.status !== 'ACTIVE') throw new ApiError(409, 'Session is not active');
  if (s.mode !== 'PREPAID_TIME') throw new ApiError(400, 'Only prepaid sessions can be extended');
  if (s.pricePerHour <= 0) throw new ApiError(400, 'Session has no hourly rate to extend with');

  const cost = costForSeconds(addMinutes * 60, s.pricePerHour);
  const updated = await prisma.session.update({
    where: { id: s.id },
    data: {
      plannedMinutes: { increment: addMinutes },
      amountDue: { increment: cost },
      amountPaid: { increment: cost },
      warningSentAt: null, // re-arm the warning
    },
    include: { computer: true, member: true, tariff: true },
  });
  await recordPayment({
    amount: cost,
    method,
    staffId,
    sessionId: s.id,
    memberId: s.memberId,
    note: `Extended ${addMinutes} min on ${s.computer.name}`,
  });
  sendToAgent(s.computerId, EV_AGENT_UPDATE, await toAgentView(updated));
  const info = toActiveInfo(updated);
  emitDashboard(EV_SESSION_TICK, [info]);
  emitDashboard(EV_COMPUTERS_CHANGED, {});
  logAudit({
    staffId,
    action: 'session.extend',
    entity: 'Session',
    entityId: s.id,
    detail: { addMinutes, cost },
  });
  return info;
}

// ---------------- engine loop ----------------

let timer: NodeJS.Timeout | null = null;

async function tick(): Promise<void> {
  const sessions = await prisma.session.findMany({
    where: { status: 'ACTIVE' },
    include: { computer: true, member: true, tariff: true },
  });
  if (sessions.length === 0) return;

  const settings = await getSettings();
  const warnAtSec = settings.sessionWarningMinutes * 60;
  const infos: ActiveSessionInfo[] = [];

  for (const s of sessions) {
    const info = toActiveInfo(s);
    infos.push(info);
    if (s.pausedAt) continue;

    if (info.remainingSeconds != null && info.remainingSeconds <= 0) {
      // time exhausted -> automatic checkout, no cashier involved
      await endSession(s.id, {}).catch((err) =>
        console.error(`auto-end failed for session ${s.id}:`, err)
      );
      continue;
    }

    if (
      info.remainingSeconds != null &&
      info.remainingSeconds <= warnAtSec &&
      !s.warningSentAt
    ) {
      await prisma.session.update({
        where: { id: s.id },
        data: { warningSentAt: new Date() },
      });
      emitDashboard(EV_SESSION_WARNING, {
        sessionId: s.id,
        computerId: s.computerId,
        computerName: s.computer.name,
        remainingSeconds: info.remainingSeconds,
      });
      sendToAgent(s.computerId, EV_AGENT_WARNING, {
        remainingSeconds: info.remainingSeconds,
      });
    }

    sendToAgent(s.computerId, EV_AGENT_UPDATE, {
      remainingSeconds: info.remainingSeconds,
      elapsedSeconds: info.elapsedSeconds,
      currentCost: info.currentCost,
    });
  }

  emitDashboard(EV_SESSION_TICK, infos);
}

export function startEngine(): void {
  registerSessionViewProvider(async (computerId) => {
    const s = await prisma.session.findFirst({
      where: { computerId, status: 'ACTIVE' },
      include: { computer: true, member: true, tariff: true },
    });
    if (!s || s.pausedAt) return null;
    return toAgentView(s);
  });
  timer = setInterval(() => {
    tick().catch((err) => console.error('engine tick failed:', err));
  }, config.engineTickMs);
}

export function stopEngine(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
