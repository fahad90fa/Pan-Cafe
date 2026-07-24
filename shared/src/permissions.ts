import type { StaffRole } from './types';

/** Actions that only ADMIN may perform. Everything else is CASHIER-or-above. */
export const ADMIN_ONLY_ACTIONS = [
  'staff.manage',
  'tariffs.manage',
  'products.manage',
  'settings.manage',
  'members.adjustBalance',
  'reports.viewAll',
  'audit.view',
  'computers.manage',
] as const;

export type AdminAction = (typeof ADMIN_ONLY_ACTIONS)[number];

export function roleAtLeast(role: StaffRole, required: StaffRole): boolean {
  if (required === 'CASHIER') return role === 'CASHIER' || role === 'ADMIN';
  return role === 'ADMIN';
}
