import { prisma } from '../db';

/** Fire-and-forget audit trail; failures are logged, never thrown. */
export function logAudit(opts: {
  staffId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  detail?: unknown;
  ip?: string | null;
}): void {
  prisma.auditLog
    .create({
      data: {
        staffId: opts.staffId ?? null,
        action: opts.action,
        entity: opts.entity,
        entityId: opts.entityId ?? null,
        detail: opts.detail === undefined ? null : JSON.stringify(opts.detail),
        ip: opts.ip ?? null,
      },
    })
    .catch((err) => console.error('audit write failed:', err));
}
