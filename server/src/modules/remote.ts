import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  EV_AGENT_COMMAND,
  EV_AGENT_SCREENSHOT,
  EV_COMPUTERS_CHANGED,
  type RemoteCommandPayload,
  type RemoteCommandType,
} from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { clientIp, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { logAudit } from '../services/audit';
import { emitDashboard, isAgentOnline, sendToAgent } from '../realtime';

// Commands that let a station be operated outside a paid session, or that touch
// power state, are restricted to admins.
const ADMIN_ONLY_COMMANDS = new Set<RemoteCommandType>([
  'UNLOCK',
  'RESTART',
  'SHUTDOWN',
  'FREEZE_INPUT',
  'UNFREEZE_INPUT',
]);

const ALL_COMMANDS = [
  'LOCK',
  'UNLOCK',
  'MESSAGE',
  'RESTART',
  'SHUTDOWN',
  'MUTE',
  'UNMUTE',
  'FREEZE_INPUT',
  'UNFREEZE_INPUT',
] as const;

const commandSchema = z
  .object({
    type: z.enum(ALL_COMMANDS),
    message: z.string().trim().min(1).max(300).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.type === 'MESSAGE' && val.message === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'message is required for MESSAGE commands',
      });
    }
  });

export const remoteRouter = Router();
remoteRouter.use(requireAuth);

/** Shared command dispatch used by both single-target and broadcast routes. */
async function dispatchCommand(
  computerId: string,
  type: RemoteCommandType,
  message: string | undefined,
  staffId: string,
  ip: string
): Promise<void> {
  const computer = await prisma.computer.findUnique({ where: { id: computerId } });
  if (!computer || !computer.active) throw new ApiError(404, 'Computer not found');
  if (!isAgentOnline(computerId)) throw new ApiError(409, 'Computer agent is offline');

  if (type === 'LOCK' || type === 'UNLOCK') {
    const activeSession = await prisma.session.findFirst({
      where: { computerId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (activeSession) {
      throw new ApiError(
        409,
        type === 'LOCK'
          ? 'Computer has an active session; end the session instead'
          : 'Computer has an active session'
      );
    }
  }

  const payload: RemoteCommandPayload = {
    type,
    ...(type === 'MESSAGE' && message !== undefined ? { message } : {}),
  };
  sendToAgent(computerId, EV_AGENT_COMMAND, payload);

  if (type === 'LOCK') {
    await prisma.computer.update({ where: { id: computerId }, data: { status: 'LOCKED' } });
  }
  if (type === 'LOCK' || type === 'UNLOCK') {
    emitDashboard(EV_COMPUTERS_CHANGED, {});
  }

  logAudit({
    staffId,
    action: `remote.${type.toLowerCase()}`,
    entity: 'Computer',
    entityId: computerId,
    detail: { computerName: computer.name },
    ip,
  });
}

remoteRouter.post(
  '/:computerId/command',
  validateBody(commandSchema),
  h(async (req, res) => {
    const computerId = req.params.computerId as string;
    const { type, message } = req.body as z.infer<typeof commandSchema>;

    if (ADMIN_ONLY_COMMANDS.has(type) && req.staff!.role !== 'ADMIN') {
      throw new ApiError(403, 'Admin privileges required');
    }
    await dispatchCommand(computerId, type, message, req.staff!.sub, clientIp(req));
    res.json({ ok: true });
  })
);

/** Request a one-off screenshot; the frame arrives on dashboards via socket. */
const screenshotSchema = z
  .object({ maxWidth: z.number().int().min(160).max(1280).optional() })
  .strict();

remoteRouter.post(
  '/:computerId/screenshot',
  validateBody(screenshotSchema),
  h(async (req, res) => {
    const computerId = req.params.computerId as string;
    const { maxWidth } = req.body as z.infer<typeof screenshotSchema>;
    const computer = await prisma.computer.findUnique({ where: { id: computerId } });
    if (!computer || !computer.active) throw new ApiError(404, 'Computer not found');
    if (!isAgentOnline(computerId)) throw new ApiError(409, 'Computer agent is offline');

    const requestId = randomUUID();
    sendToAgent(computerId, EV_AGENT_SCREENSHOT, { requestId, maxWidth: maxWidth ?? 480 });
    res.json({ ok: true, requestId });
  })
);

/**
 * Broadcast one command to every online agent, optionally filtered to PCs
 * without an active session (so "lock all" never disturbs paying customers).
 * Admin only.
 */
const broadcastSchema = z
  .object({
    type: z.enum(['LOCK', 'UNLOCK', 'MESSAGE', 'MUTE', 'UNMUTE', 'SCREENSHOT']),
    message: z.string().trim().min(1).max(300).optional(),
    onlyIdle: z.boolean().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.type === 'MESSAGE' && val.message === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['message'],
        message: 'message is required for MESSAGE broadcasts',
      });
    }
  });

remoteRouter.post(
  '/broadcast',
  validateBody(broadcastSchema),
  h(async (req, res) => {
    if (req.staff!.role !== 'ADMIN') throw new ApiError(403, 'Admin privileges required');
    const { type, message, onlyIdle } = req.body as z.infer<typeof broadcastSchema>;

    const computers = await prisma.computer.findMany({
      where: { active: true },
      select: { id: true, name: true },
    });
    const activeByComputer = new Set(
      (
        await prisma.session.findMany({
          where: { status: 'ACTIVE' },
          select: { computerId: true },
        })
      ).map((s) => s.computerId)
    );

    let sent = 0;
    for (const c of computers) {
      if (!isAgentOnline(c.id)) continue;
      const busy = activeByComputer.has(c.id);
      if ((type === 'LOCK' || type === 'UNLOCK') && busy) continue; // never touch live sessions
      if (onlyIdle && busy) continue;

      if (type === 'SCREENSHOT') {
        sendToAgent(c.id, EV_AGENT_SCREENSHOT, { requestId: randomUUID(), maxWidth: 480 });
      } else {
        const payload: RemoteCommandPayload = {
          type: type as RemoteCommandType,
          ...(type === 'MESSAGE' && message !== undefined ? { message } : {}),
        };
        sendToAgent(c.id, EV_AGENT_COMMAND, payload);
        if (type === 'LOCK') {
          await prisma.computer.update({ where: { id: c.id }, data: { status: 'LOCKED' } });
        }
      }
      sent += 1;
    }
    if (type === 'LOCK' || type === 'UNLOCK') emitDashboard(EV_COMPUTERS_CHANGED, {});

    logAudit({
      staffId: req.staff!.sub,
      action: `remote.broadcast.${type.toLowerCase()}`,
      entity: 'Computer',
      entityId: null,
      detail: { sent, onlyIdle: onlyIdle ?? false },
      ip: clientIp(req),
    });
    res.json({ ok: true, sent });
  })
);
