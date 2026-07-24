import { Router } from 'express';
import { z } from 'zod';
import { Prisma, type Tariff } from '@prisma/client';
import type { TariffDTO, TariffKind } from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { clientIp, requireAdmin, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { logAudit } from '../services/audit';

function toTariffDTO(t: Tariff): TariffDTO {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind as TariffKind,
    pricePerHour: t.pricePerHour,
    fixedMinutes: t.fixedMinutes,
    fixedPrice: t.fixedPrice,
    description: t.description,
    isDefault: t.isDefault,
    active: t.active,
  };
}

async function findTariffOr404(id: string): Promise<Tariff> {
  const tariff = await prisma.tariff.findUnique({ where: { id } });
  if (!tariff) throw new ApiError(404, 'Tariff not found');
  return tariff;
}

/** Kind-specific pricing rules, applied to the full (merged) tariff shape. */
function assertKindRules(t: {
  kind: TariffKind;
  pricePerHour: number;
  fixedMinutes: number | null;
  fixedPrice: number | null;
}): void {
  if (t.kind === 'HOURLY' && t.pricePerHour <= 0) {
    throw new ApiError(400, 'HOURLY tariffs require pricePerHour > 0');
  }
  if (t.kind === 'PACKAGE' && (!t.fixedMinutes || t.fixedMinutes <= 0 || t.fixedPrice == null)) {
    throw new ApiError(400, 'PACKAGE tariffs require fixedMinutes > 0 and fixedPrice');
  }
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

const nameSchema = z.string().trim().min(1).max(60);
const kindSchema = z.enum(['HOURLY', 'PACKAGE']);
const descriptionSchema = z.string().trim().max(500);

const createSchema = z
  .object({
    name: nameSchema,
    kind: kindSchema,
    pricePerHour: z.number().int().min(0),
    fixedMinutes: z.number().int().positive().optional(),
    fixedPrice: z.number().int().min(0).optional(),
    description: descriptionSchema.optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();

const patchSchema = z
  .object({
    name: nameSchema.optional(),
    kind: kindSchema.optional(),
    pricePerHour: z.number().int().min(0).optional(),
    fixedMinutes: z.number().int().positive().nullable().optional(),
    fixedPrice: z.number().int().min(0).nullable().optional(),
    description: descriptionSchema.nullable().optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();

export const tariffsRouter = Router();
tariffsRouter.use(requireAuth);

tariffsRouter.get(
  '/',
  h(async (req, res) => {
    const includeInactive = req.query.includeInactive === '1';
    const tariffs = await prisma.tariff.findMany({
      where: includeInactive ? {} : { active: true },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      take: 200,
    });
    res.json(tariffs.map(toTariffDTO));
  })
);

tariffsRouter.post(
  '/',
  requireAdmin,
  validateBody(createSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof createSchema>;
    assertKindRules({
      kind: body.kind,
      pricePerHour: body.pricePerHour,
      fixedMinutes: body.fixedMinutes ?? null,
      fixedPrice: body.fixedPrice ?? null,
    });

    let tariff: Tariff;
    try {
      tariff = await prisma.$transaction(async (tx) => {
        if (body.isDefault === true) {
          await tx.tariff.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
        }
        return tx.tariff.create({
          data: {
            name: body.name,
            kind: body.kind,
            pricePerHour: body.pricePerHour,
            fixedMinutes: body.fixedMinutes ?? null,
            fixedPrice: body.fixedPrice ?? null,
            description: body.description ?? null,
            isDefault: body.isDefault === true,
          },
        });
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiError(409, 'A tariff with that name already exists');
      throw err;
    }
    logAudit({
      staffId: req.staff!.sub,
      action: 'tariff.create',
      entity: 'Tariff',
      entityId: tariff.id,
      detail: body,
      ip: clientIp(req),
    });
    res.status(201).json(toTariffDTO(tariff));
  })
);

tariffsRouter.patch(
  '/:id',
  requireAdmin,
  validateBody(patchSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const patch = req.body as z.infer<typeof patchSchema>;
    const existing = await findTariffOr404(id);

    const merged = {
      kind: (patch.kind ?? existing.kind) as TariffKind,
      pricePerHour: patch.pricePerHour ?? existing.pricePerHour,
      fixedMinutes: patch.fixedMinutes !== undefined ? patch.fixedMinutes : existing.fixedMinutes,
      fixedPrice: patch.fixedPrice !== undefined ? patch.fixedPrice : existing.fixedPrice,
    };
    assertKindRules(merged);
    if (patch.isDefault === true && !existing.active) {
      throw new ApiError(400, 'An inactive tariff cannot be the default');
    }

    const data: Prisma.TariffUpdateInput = {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.pricePerHour !== undefined ? { pricePerHour: patch.pricePerHour } : {}),
      ...(patch.fixedMinutes !== undefined ? { fixedMinutes: patch.fixedMinutes } : {}),
      ...(patch.fixedPrice !== undefined ? { fixedPrice: patch.fixedPrice } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.isDefault !== undefined ? { isDefault: patch.isDefault } : {}),
    };

    let updated: Tariff;
    try {
      updated = await prisma.$transaction(async (tx) => {
        if (patch.isDefault === true) {
          await tx.tariff.updateMany({
            where: { id: { not: id }, isDefault: true },
            data: { isDefault: false },
          });
        }
        return tx.tariff.update({ where: { id }, data });
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ApiError(409, 'A tariff with that name already exists');
      throw err;
    }
    logAudit({
      staffId: req.staff!.sub,
      action: 'tariff.update',
      entity: 'Tariff',
      entityId: id,
      detail: patch,
      ip: clientIp(req),
    });
    res.json(toTariffDTO(updated));
  })
);

tariffsRouter.delete(
  '/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string;
    await findTariffOr404(id);
    await prisma.tariff.update({ where: { id }, data: { active: false, isDefault: false } });
    logAudit({
      staffId: req.staff!.sub,
      action: 'tariff.delete',
      entity: 'Tariff',
      entityId: id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  })
);

tariffsRouter.post(
  '/:id/make-default',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string;
    const tariff = await findTariffOr404(id);
    if (!tariff.active) throw new ApiError(400, 'An inactive tariff cannot be the default');

    const [, updated] = await prisma.$transaction([
      prisma.tariff.updateMany({
        where: { id: { not: id }, isDefault: true },
        data: { isDefault: false },
      }),
      prisma.tariff.update({ where: { id }, data: { isDefault: true } }),
    ]);
    logAudit({
      staffId: req.staff!.sub,
      action: 'tariff.make_default',
      entity: 'Tariff',
      entityId: id,
      ip: clientIp(req),
    });
    res.json(toTariffDTO(updated));
  })
);
