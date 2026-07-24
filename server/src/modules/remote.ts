import { Router } from 'express';
import { z } from 'zod';
import {
  EV_AGENT_COMMAND,
  EV_COMPUTERS_CHANGED,
  type RemoteCommandPayload,
} from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { clientIp, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { logAudit } from '../services/audit';
import { emitDashboard, isAgentOnline, sendToAgent } from '../realtime';

const ADMIN_ONLY_COMMANDS = new Set(['UNLOCK', 'RESTART', 'SHUTDOWN']);

const commandSchema = z
  .object({
    type: z.enum(['LOCK', 'UNLOCK', 'MESSAGE', 'RESTART', 'SHUTDOWN']),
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

remoteRouter.post(
  '/:computerId/command',
  validateBody(commandSchema),
  h(async (req, res) => {
    const computerId = req.params.computerId as string;
    const { type, message } = req.body as z.infer<typeof commandSchema>;

    const computer = await prisma.computer.findUnique({ where: { id: computerId } });
    if (!computer || !computer.active) throw new ApiError(404, 'Computer not found');
    if (!isAgentOnline(computerId)) throw new ApiError(409, 'Computer agent is offline');

    if (ADMIN_ONLY_COMMANDS.has(type) && req.staff!.role !== 'ADMIN') {
      throw new ApiError(403, 'Admin privileges required');
    }

    if (type === 'LOCK' || type === 'UNLOCK') {
      const activeSession = await prisma.session.findFirst({
        where: { computerId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (activeSession) {
        // The session engine owns lock state while a session is running.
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
      staffId: req.staff!.sub,
      action: `remote.${type.toLowerCase()}`,
      entity: 'Computer',
      entityId: computerId,
      detail: { computerName: computer.name },
      ip: clientIp(req),
    });
    res.json({ ok: true });
  })
);
