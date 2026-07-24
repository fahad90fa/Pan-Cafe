import { Router } from 'express';
import { z } from 'zod';
import { h } from '../errors';
import { clientIp, requireAdmin, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { logAudit } from '../services/audit';
import { getSettings, updateSettings } from '../services/settings';

const patchSchema = z
  .object({
    cafeName: z.string().trim().min(1).max(60).optional(),
    currency: z.string().trim().min(2).max(8).optional(),
    currencySymbol: z.string().trim().min(1).max(5).optional(),
    language: z.string().trim().min(2).max(8).optional(),
    theme: z.string().trim().min(1).max(30).optional(),
    sessionWarningMinutes: z.number().int().min(1).max(60).optional(),
  })
  .strict();

export const settingsRouter = Router();
settingsRouter.use(requireAuth);

settingsRouter.get(
  '/',
  h(async (_req, res) => {
    res.json(await getSettings());
  })
);

settingsRouter.patch(
  '/',
  requireAdmin,
  validateBody(patchSchema),
  h(async (req, res) => {
    const patch = req.body as z.infer<typeof patchSchema>;
    const settings = await updateSettings(patch);
    logAudit({
      staffId: req.staff!.sub,
      action: 'settings.update',
      entity: 'Setting',
      detail: patch,
      ip: clientIp(req),
    });
    res.json(settings);
  })
);
