import type { SettingsDTO } from '@pancafe/shared';
import { prisma } from '../db';

export const SETTING_DEFAULTS: SettingsDTO = {
  cafeName: 'PanCafe Pro',
  currency: 'PKR',
  currencySymbol: 'Rs',
  language: 'en',
  theme: 'neon-dark',
  sessionWarningMinutes: 5,
};

export async function getSettings(): Promise<SettingsDTO> {
  const rows = await prisma.setting.findMany();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    cafeName: map.cafeName ?? SETTING_DEFAULTS.cafeName,
    currency: map.currency ?? SETTING_DEFAULTS.currency,
    currencySymbol: map.currencySymbol ?? SETTING_DEFAULTS.currencySymbol,
    language: map.language ?? SETTING_DEFAULTS.language,
    theme: map.theme ?? SETTING_DEFAULTS.theme,
    sessionWarningMinutes: Number(
      map.sessionWarningMinutes ?? SETTING_DEFAULTS.sessionWarningMinutes
    ),
  };
}

export async function updateSettings(patch: Partial<SettingsDTO>): Promise<SettingsDTO> {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  for (const [key, value] of entries) {
    await prisma.setting.upsert({
      where: { key },
      update: { value: String(value) },
      create: { key, value: String(value) },
    });
  }
  return getSettings();
}
