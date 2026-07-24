import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { StaffUser } from '@prisma/client';
import type { StaffRole, StaffUserDTO } from '@pancafe/shared';
import { config } from '../config';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { clientIp, requireAdmin, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { hashPassword, passwordProblems, verifyPassword } from '../security/passwords';
import { newOpaqueToken, sha256, signAccessToken } from '../security/tokens';
import { logAudit } from '../services/audit';

const RT_COOKIE = 'pancafe_rt';
const RT_COOKIE_PATH = '/api/auth';

function toStaffDTO(s: StaffUser): StaffUserDTO {
  return {
    id: s.id,
    username: s.username,
    displayName: s.displayName,
    role: s.role as StaffRole,
    active: s.active,
    mustChangePassword: s.mustChangePassword,
    createdAt: s.createdAt.toISOString(),
  };
}

function accessTokenFor(s: StaffUser): string {
  return signAccessToken({ sub: s.id, username: s.username, role: s.role as StaffRole });
}

function refreshTokenData(req: Request, staffId: string, rt: string) {
  return {
    tokenHash: sha256(rt),
    staffId,
    expiresAt: new Date(Date.now() + config.refreshTokenTtlSec * 1000),
    ip: clientIp(req),
    userAgent: req.headers['user-agent'] ?? null,
  };
}

function setRefreshCookie(res: Response, rt: string): void {
  res.cookie(RT_COOKIE, rt, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: RT_COOKIE_PATH,
    maxAge: config.refreshTokenTtlSec * 1000,
  });
}

function cookieRefreshToken(req: Request): string | null {
  const rt: unknown = req.cookies?.[RT_COOKIE];
  return typeof rt === 'string' && rt.length > 0 ? rt : null;
}

function revokeAllRefreshTokens(staffId: string) {
  return prisma.refreshToken.updateMany({
    where: { staffId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

function requiredIdParam(req: Request): string {
  const id = req.params.id;
  if (!id) throw new ApiError(400, 'Staff id is required');
  return id;
}

// ---------------------------------------------------------------------------
// /api/auth
// ---------------------------------------------------------------------------

export const authRouter = Router();

const loginSchema = z
  .object({
    username: z.string().min(1).max(64),
    password: z.string().min(1).max(128),
  })
  .strict();

authRouter.post(
  '/login',
  validateBody(loginSchema),
  h(async (req, res) => {
    const { username, password } = req.body as z.infer<typeof loginSchema>;
    const staff = await prisma.staffUser.findUnique({ where: { username } });
    // Identical error for unknown user, inactive user and bad password.
    const ok =
      staff !== null && staff.active && (await verifyPassword(password, staff.passwordHash));
    if (!ok || !staff) throw new ApiError(401, 'Invalid username or password');

    const rt = newOpaqueToken();
    await prisma.refreshToken.create({ data: refreshTokenData(req, staff.id, rt) });
    setRefreshCookie(res, rt);

    logAudit({
      staffId: staff.id,
      action: 'auth.login',
      entity: 'StaffUser',
      entityId: staff.id,
      ip: clientIp(req),
    });
    res.json({ accessToken: accessTokenFor(staff), staff: toStaffDTO(staff) });
  })
);

authRouter.post(
  '/refresh',
  h(async (req, res) => {
    const rt = cookieRefreshToken(req);
    if (!rt) throw new ApiError(401, 'Invalid refresh token');

    const token = await prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rt) },
      include: { staff: true },
    });
    if (!token) throw new ApiError(401, 'Invalid refresh token');

    if (token.revokedAt) {
      // Reuse of a rotated token: assume theft and cut every session.
      await revokeAllRefreshTokens(token.staffId);
      logAudit({
        staffId: token.staffId,
        action: 'auth.refresh_reuse',
        entity: 'RefreshToken',
        entityId: token.id,
        ip: clientIp(req),
      });
      throw new ApiError(401, 'Invalid refresh token');
    }
    if (token.expiresAt.getTime() <= Date.now() || !token.staff.active) {
      throw new ApiError(401, 'Invalid refresh token');
    }

    const nextRt = newOpaqueToken();
    await prisma.$transaction(async (tx) => {
      const next = await tx.refreshToken.create({
        data: refreshTokenData(req, token.staffId, nextRt),
      });
      await tx.refreshToken.update({
        where: { id: token.id },
        data: { revokedAt: new Date(), replacedById: next.id },
      });
    });
    setRefreshCookie(res, nextRt);
    res.json({ accessToken: accessTokenFor(token.staff), staff: toStaffDTO(token.staff) });
  })
);

authRouter.post(
  '/logout',
  h(async (req, res) => {
    const rt = cookieRefreshToken(req);
    if (rt) {
      const token = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(rt) } });
      if (token && !token.revokedAt) {
        await prisma.refreshToken.update({
          where: { id: token.id },
          data: { revokedAt: new Date() },
        });
        logAudit({
          staffId: token.staffId,
          action: 'auth.logout',
          entity: 'RefreshToken',
          entityId: token.id,
          ip: clientIp(req),
        });
      }
    }
    res.clearCookie(RT_COOKIE, { path: RT_COOKIE_PATH });
    res.json({ ok: true });
  })
);

authRouter.get(
  '/me',
  requireAuth,
  h(async (req, res) => {
    const staff = await prisma.staffUser.findUnique({ where: { id: req.staff!.sub } });
    if (!staff || !staff.active) throw new ApiError(404, 'Staff user not found');
    res.json(toStaffDTO(staff));
  })
);

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: z.string().min(1).max(128),
  })
  .strict();

authRouter.post(
  '/change-password',
  requireAuth,
  validateBody(changePasswordSchema),
  h(async (req, res) => {
    const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;
    const staff = await prisma.staffUser.findUnique({ where: { id: req.staff!.sub } });
    if (!staff || !staff.active || !(await verifyPassword(currentPassword, staff.passwordHash))) {
      throw new ApiError(401, 'Current password is incorrect');
    }
    const problem = passwordProblems(newPassword);
    if (problem) throw new ApiError(400, problem);

    await prisma.staffUser.update({
      where: { id: staff.id },
      data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false },
    });
    await revokeAllRefreshTokens(staff.id);

    logAudit({
      staffId: staff.id,
      action: 'auth.change_password',
      entity: 'StaffUser',
      entityId: staff.id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------------------
// /api/staff (admin only)
// ---------------------------------------------------------------------------

export const staffRouter = Router();

staffRouter.use(requireAuth, requireAdmin);

staffRouter.get(
  '/',
  h(async (_req, res) => {
    const staff = await prisma.staffUser.findMany({ orderBy: { createdAt: 'asc' } });
    res.json(staff.map(toStaffDTO));
  })
);

const staffCreateSchema = z
  .object({
    username: z
      .string()
      .regex(/^[a-zA-Z0-9_.-]{3,32}$/, 'Username must be 3-32 chars: letters, digits, _ . -'),
    displayName: z.string().min(1).max(64),
    role: z.enum(['ADMIN', 'CASHIER']),
    password: z.string().min(1).max(128),
  })
  .strict();

staffRouter.post(
  '/',
  validateBody(staffCreateSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof staffCreateSchema>;
    const problem = passwordProblems(body.password);
    if (problem) throw new ApiError(400, problem);

    const existing = await prisma.staffUser.findUnique({ where: { username: body.username } });
    if (existing) throw new ApiError(409, 'Username is already taken');

    const created = await prisma.staffUser.create({
      data: {
        username: body.username,
        displayName: body.displayName,
        role: body.role,
        passwordHash: await hashPassword(body.password),
        mustChangePassword: true,
      },
    });

    logAudit({
      staffId: req.staff!.sub,
      action: 'staff.create',
      entity: 'StaffUser',
      entityId: created.id,
      detail: { username: created.username, role: created.role },
      ip: clientIp(req),
    });
    res.status(201).json(toStaffDTO(created));
  })
);

const staffUpdateSchema = z
  .object({
    displayName: z.string().min(1).max(64).optional(),
    role: z.enum(['ADMIN', 'CASHIER']).optional(),
    active: z.boolean().optional(),
  })
  .strict();

staffRouter.patch(
  '/:id',
  validateBody(staffUpdateSchema),
  h(async (req, res) => {
    const id = requiredIdParam(req);
    const body = req.body as z.infer<typeof staffUpdateSchema>;

    if (req.staff!.sub === id && (body.role === 'CASHIER' || body.active === false)) {
      throw new ApiError(400, 'You cannot demote or deactivate your own account');
    }

    const target = await prisma.staffUser.findUnique({ where: { id } });
    if (!target) throw new ApiError(404, 'Staff user not found');

    const updated = await prisma.staffUser.update({
      where: { id },
      data: {
        ...(body.displayName !== undefined && { displayName: body.displayName }),
        ...(body.role !== undefined && { role: body.role }),
        ...(body.active !== undefined && { active: body.active }),
      },
    });
    if (body.active === false) await revokeAllRefreshTokens(id);

    logAudit({
      staffId: req.staff!.sub,
      action: 'staff.update',
      entity: 'StaffUser',
      entityId: id,
      detail: body,
      ip: clientIp(req),
    });
    res.json(toStaffDTO(updated));
  })
);

const resetPasswordSchema = z
  .object({
    newPassword: z.string().min(1).max(128),
  })
  .strict();

staffRouter.post(
  '/:id/reset-password',
  validateBody(resetPasswordSchema),
  h(async (req, res) => {
    const id = requiredIdParam(req);
    const { newPassword } = req.body as z.infer<typeof resetPasswordSchema>;

    const problem = passwordProblems(newPassword);
    if (problem) throw new ApiError(400, problem);

    const target = await prisma.staffUser.findUnique({ where: { id } });
    if (!target) throw new ApiError(404, 'Staff user not found');

    await prisma.staffUser.update({
      where: { id },
      data: { passwordHash: await hashPassword(newPassword), mustChangePassword: true },
    });
    await revokeAllRefreshTokens(id);

    logAudit({
      staffId: req.staff!.sub,
      action: 'staff.reset_password',
      entity: 'StaffUser',
      entityId: id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  })
);
