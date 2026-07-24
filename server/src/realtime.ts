import type { Server as HttpServer } from 'node:http';
import { Server, type Namespace, type Socket } from 'socket.io';
import {
  AGENT_NAMESPACE,
  DASHBOARD_NAMESPACE,
  EV_AGENT_HEARTBEAT,
  EV_AGENT_LOCK,
  EV_AGENT_OFFLINE,
  EV_AGENT_ONLINE,
  EV_AGENT_SCREENSHOT_DATA,
  EV_AGENT_UNLOCK,
  EV_COMPUTERS_CHANGED,
  EV_SCREENSHOT_READY,
  type AgentSessionView,
  type ScreenshotFrame,
} from '@pancafe/shared';
import { config } from './config';
import { prisma } from './db';
import { sha256, safeEqual, verifyAccessToken } from './security/tokens';

let dashboardNs: Namespace | null = null;
let agentNs: Namespace | null = null;

/** computerId -> socket.id of the connected agent */
const onlineAgents = new Map<string, string>();

/**
 * Set by the session engine so the realtime layer can hand a reconnecting
 * agent its current session view without a circular import.
 */
let sessionViewProvider: (computerId: string) => Promise<AgentSessionView | null> = async () =>
  null;

export function registerSessionViewProvider(
  fn: (computerId: string) => Promise<AgentSessionView | null>
): void {
  sessionViewProvider = fn;
}

export function initRealtime(httpServer: HttpServer): void {
  const io = new Server(httpServer, {
    cors: { origin: config.corsOrigin, credentials: true },
    // agents on flaky cafe LANs: allow a generous ping window
    pingTimeout: 20000,
    pingInterval: 10000,
  });

  dashboardNs = io.of(DASHBOARD_NAMESPACE);
  agentNs = io.of(AGENT_NAMESPACE);

  // ---- dashboard: staff JWT required ----
  dashboardNs.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string') return next(new Error('unauthorized'));
      const payload = verifyAccessToken(token);
      socket.data.staff = payload;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  // ---- agents: deviceId + deviceKey (issued at enrollment) required ----
  agentNs.use((socket, next) => {
    void (async () => {
      try {
        const { deviceId, deviceKey } = socket.handshake.auth ?? {};
        if (typeof deviceId !== 'string' || typeof deviceKey !== 'string') {
          return next(new Error('unauthorized'));
        }
        const computer = await prisma.computer.findUnique({ where: { id: deviceId } });
        if (!computer || !computer.active || !computer.deviceKeyHash) {
          return next(new Error('unauthorized'));
        }
        if (!safeEqual(sha256(deviceKey), computer.deviceKeyHash)) {
          return next(new Error('unauthorized'));
        }
        socket.data.computerId = computer.id;
        next();
      } catch (err) {
        next(err as Error);
      }
    })();
  });

  agentNs.on('connection', (socket) => void handleAgentConnection(socket));
}

async function handleAgentConnection(socket: Socket): Promise<void> {
  const computerId = socket.data.computerId as string;
  const ip = socket.handshake.address;
  const agentVersion =
    typeof socket.handshake.auth?.agentVersion === 'string'
      ? socket.handshake.auth.agentVersion
      : null;

  // one live socket per computer: kick any stale one
  const staleId = onlineAgents.get(computerId);
  if (staleId) agentNs?.sockets.get(staleId)?.disconnect(true);

  onlineAgents.set(computerId, socket.id);
  socket.join(computerId);

  const session = await prisma.session.findFirst({
    where: { computerId, status: 'ACTIVE' },
  });
  await prisma.computer.update({
    where: { id: computerId },
    data: {
      lastSeenAt: new Date(),
      ipAddress: ip,
      agentVersion,
      status: session ? 'IN_SESSION' : 'LOCKED',
    },
  });

  emitDashboard(EV_AGENT_ONLINE, { computerId });
  emitDashboard(EV_COMPUTERS_CHANGED, {});

  // Deliver current state so a rebooted PC ends up in the right mode.
  const view = await sessionViewProvider(computerId);
  if (view) socket.emit(EV_AGENT_UNLOCK, view);
  else socket.emit(EV_AGENT_LOCK, {});

  socket.on(EV_AGENT_HEARTBEAT, () => {
    prisma.computer
      .update({ where: { id: computerId }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);
  });

  // Relay screenshot frames from this agent to all dashboards.
  // Frames are only ever requested by staff (~1 per 6s per PC); throttle to a
  // safe ceiling so a compromised agent can't flood every open dashboard.
  let lastFrameAt = 0;
  const MIN_FRAME_INTERVAL_MS = 1000;
  socket.on(EV_AGENT_SCREENSHOT_DATA, (p: { requestId?: string; dataUrl?: string }) => {
    if (typeof p?.dataUrl !== 'string' || p.dataUrl.length === 0) return;
    // Cap payload defensively (~1.5MB base64) so a rogue agent can't flood dashboards.
    if (p.dataUrl.length > 1_500_000) return;
    const now = Date.now();
    if (now - lastFrameAt < MIN_FRAME_INTERVAL_MS) return; // drop excess frames
    lastFrameAt = now;
    emitDashboard(EV_SCREENSHOT_READY, {
      computerId,
      dataUrl: p.dataUrl,
      capturedAt: new Date().toISOString(),
    } satisfies ScreenshotFrame);
  });

  socket.on('disconnect', () => {
    void (async () => {
      if (onlineAgents.get(computerId) !== socket.id) return; // replaced, not gone
      onlineAgents.delete(computerId);
      const computer = await prisma.computer.findUnique({ where: { id: computerId } });
      if (computer && computer.status !== 'MAINTENANCE') {
        await prisma.computer.update({
          where: { id: computerId },
          data: { status: 'OFFLINE' },
        });
      }
      emitDashboard(EV_AGENT_OFFLINE, { computerId });
      emitDashboard(EV_COMPUTERS_CHANGED, {});
    })().catch((err) => console.error('agent disconnect handler failed:', err));
  });
}

export function emitDashboard(event: string, payload: unknown): void {
  dashboardNs?.emit(event, payload);
}

export function sendToAgent(computerId: string, event: string, payload: unknown): void {
  agentNs?.to(computerId).emit(event, payload);
}

export function isAgentOnline(computerId: string): boolean {
  return onlineAgents.has(computerId);
}
