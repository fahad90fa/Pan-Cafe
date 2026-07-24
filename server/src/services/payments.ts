import type { PaymentMethod } from '@pancafe/shared';
import { prisma } from '../db';

/**
 * Records a payment and attaches it to the staff member's currently-open
 * shift (if any) so shift Z-reports reconcile.
 */
export async function recordPayment(opts: {
  amount: number;
  method: PaymentMethod;
  staffId: string;
  sessionId?: string | null;
  orderId?: string | null;
  memberId?: string | null;
  note?: string | null;
}) {
  const openShift = await prisma.shift.findFirst({
    where: { staffId: opts.staffId, closedAt: null },
    orderBy: { openedAt: 'desc' },
  });
  return prisma.payment.create({
    data: {
      amount: opts.amount,
      method: opts.method,
      staffId: opts.staffId,
      sessionId: opts.sessionId ?? null,
      orderId: opts.orderId ?? null,
      memberId: opts.memberId ?? null,
      shiftId: openShift?.id ?? null,
      note: opts.note ?? null,
    },
  });
}
