import { Router } from 'express';
import { z } from 'zod';
import { Prisma, type Computer } from '@prisma/client';
import {
  EV_AGENT_LOCK,
  EV_COMPUTERS_CHANGED,
  type ActiveSessionInfo,
  type ComputerDTO,
  type ComputerStatus,
} from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { clientIp, requireAdmin, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { logAudit } from '../services/audit';
import { getSettings } from '../services/settings';
import { getActiveSessions } from '../services/sessionEngine';
import { emitDashboard, isAgentOnline, sendToAgent } from '../realtime';
import { newOpaqueToken, sha256 } from '../security/tokens';

function toComputerDTO(c: Computer, activeSession?: ActiveSessionInfo | null): ComputerDTO {
  return {
    id: c.id,
    name: c.name,
    zone: c.zone,
    status: c.status as ComputerStatus,
    enrolled: !!c.deviceKeyHash,
    lastSeenAt: c.lastSeenAt ? c.lastSeenAt.toISOString() : null,
    agentVersion: c.agentVersion,
    ipAddress: c.ipAddress,
    specs: c.specs,
    active: c.active,
    ...(activeSession !== undefined ? { activeSession } : {}),
  };
}

async function findComputerOr404(id: string): Promise<Computer> {
  const computer = await prisma.computer.findUnique({ where: { id } });
  if (!computer) throw new ApiError(404, 'Computer not found');
  return computer;
}

async function assertNoActiveSession(computerId: string): Promise<void> {
  const active = await prisma.session.findFirst({
    where: { computerId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (active) throw new ApiError(409, 'Computer has an active session');
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

const nameSchema = z.string().trim().min(1).max(40);
const zoneSchema = z.string().trim().min(1).max(40);

const createSchema = z
  .object({
    name: nameSchema,
    zone: zoneSchema.default('Main'),
  })
  .strict();

const patchSchema = z
  .object({
    name: nameSchema.optional(),
    zone: zoneSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict();

const maintenanceSchema = z.object({ on: z.boolean() }).strict();

export const computersRouter = Router();
computersRouter.use(requireAuth);

computersRouter.get(
  '/',
  h(async (req, res) => {
    const includeInactive = req.query.includeInactive === '1';
    const [computers, activeSessions] = await Promise.all([
      prisma.computer.findMany({
        where: includeInactive ? {} : { active: true },
        orderBy: { name: 'asc' },
      }),
      getActiveSessions(),
    ]);
    const byComputer = new Map(activeSessions.map((s) => [s.computerId, s]));
    res.json(computers.map((c) => toComputerDTO(c, byComputer.get(c.id) ?? null)));
  })
);

computersRouter.post(
  '/',
  requireAdmin,
  validateBody(createSchema),
  h(async (req, res) => {
    const { name, zone } = req.body as z.infer<typeof createSchema>;
    let computer: Computer;
    try {
      computer = await prisma.computer.create({ data: { name, zone } });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ApiError(409, 'A computer with that name already exists');
      throw err;
    }
    logAudit({
      staffId: req.staff!.sub,
      action: 'computer.create',
      entity: 'Computer',
      entityId: computer.id,
      detail: { name, zone },
      ip: clientIp(req),
    });
    emitDashboard(EV_COMPUTERS_CHANGED, {});
    res.status(201).json(toComputerDTO(computer));
  })
);

computersRouter.patch(
  '/:id',
  requireAdmin,
  validateBody(patchSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const patch = req.body as z.infer<typeof patchSchema>;
    const computer = await findComputerOr404(id);
    if (patch.active === false && computer.active) await assertNoActiveSession(id);

    let updated: Computer;
    try {
      updated = await prisma.computer.update({
        where: { id },
        data: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.zone !== undefined ? { zone: patch.zone } : {}),
          ...(patch.active !== undefined ? { active: patch.active } : {}),
        },
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ApiError(409, 'A computer with that name already exists');
      throw err;
    }
    logAudit({
      staffId: req.staff!.sub,
      action: 'computer.update',
      entity: 'Computer',
      entityId: id,
      detail: patch,
      ip: clientIp(req),
    });
    emitDashboard(EV_COMPUTERS_CHANGED, {});
    res.json(toComputerDTO(updated));
  })
);

computersRouter.delete(
  '/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string;
    await findComputerOr404(id);
    await assertNoActiveSession(id);
    await prisma.computer.update({ where: { id }, data: { active: false } });
    logAudit({
      staffId: req.staff!.sub,
      action: 'computer.delete',
      entity: 'Computer',
      entityId: id,
      ip: clientIp(req),
    });
    emitDashboard(EV_COMPUTERS_CHANGED, {});
    res.json({ ok: true });
  })
);

computersRouter.post(
  '/:id/enroll-token',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string;
    await findComputerOr404(id);
    const enrollToken = newOpaqueToken();
    await prisma.computer.update({
      where: { id },
      data: { enrollTokenHash: sha256(enrollToken) },
    });
    logAudit({
      staffId: req.staff!.sub,
      action: 'computer.enroll_token',
      entity: 'Computer',
      entityId: id,
      ip: clientIp(req),
    });
    // The plain token is shown exactly once; only its hash is stored.
    res.json({ enrollToken });
  })
);

computersRouter.post(
  '/:id/maintenance',
  requireAdmin,
  validateBody(maintenanceSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const { on } = req.body as z.infer<typeof maintenanceSchema>;
    await findComputerOr404(id);
    await assertNoActiveSession(id);

    const status = on ? 'MAINTENANCE' : isAgentOnline(id) ? 'LOCKED' : 'OFFLINE';
    const updated = await prisma.computer.update({ where: { id }, data: { status } });
    if (on) sendToAgent(id, EV_AGENT_LOCK, { maintenance: true });

    logAudit({
      staffId: req.staff!.sub,
      action: 'computer.maintenance',
      entity: 'Computer',
      entityId: id,
      detail: { on },
      ip: clientIp(req),
    });
    emitDashboard(EV_COMPUTERS_CHANGED, {});
    res.json(toComputerDTO(updated));
  })
);

const enrollSchema = z.object({ enrollToken: z.string().min(10).max(200) }).strict();

/** Unauthenticated LAN endpoint for cafe-floor agents; mounted behind a strict rate limiter. */
export const agentRouter = Router();

agentRouter.post(
  '/enroll',
  validateBody(enrollSchema),
  h(async (req, res) => {
    const { enrollToken } = req.body as z.infer<typeof enrollSchema>;
    const computer = await prisma.computer.findFirst({
      where: { enrollTokenHash: sha256(enrollToken) },
    });
    if (!computer || !computer.active) throw new ApiError(404, 'Invalid enrollment token');

    const deviceKey = newOpaqueToken();
    await prisma.computer.update({
      where: { id: computer.id },
      data: {
        deviceKeyHash: sha256(deviceKey),
        enrollTokenHash: null,
        enrolledAt: new Date(),
      },
    });
    logAudit({
      staffId: null,
      action: 'agent.enroll',
      entity: 'Computer',
      entityId: computer.id,
      detail: { name: computer.name },
      ip: clientIp(req),
    });
    emitDashboard(EV_COMPUTERS_CHANGED, {});
    // The plain deviceKey is returned exactly once; only its hash is stored.
    res.json({
      deviceId: computer.id,
      deviceKey,
      computerName: computer.name,
      cafeName: (await getSettings()).cafeName,
    });
  })
);
