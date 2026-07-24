import { Router } from 'express';
import { z } from 'zod';
import { Prisma, type Product } from '@prisma/client';
import {
  EV_STOCK_LOW,
  type OrderDTO,
  type OrderStatus,
  type ProductDTO,
} from '@pancafe/shared';
import { prisma } from '../db';
import { ApiError, h } from '../errors';
import { clientIp, requireAdmin, requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { logAudit } from '../services/audit';
import { recordPayment } from '../services/payments';
import { emitDashboard } from '../realtime';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function clampTake(raw: unknown, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(n)));
}

function clampSkip(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

function toProductDTO(p: Product): ProductDTO {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    category: p.category,
    purchasePrice: p.purchasePrice,
    salePrice: p.salePrice,
    stockQty: p.stockQty,
    lowStockThreshold: p.lowStockThreshold,
    active: p.active,
  };
}

async function findProductOr404(id: string): Promise<Product> {
  const product = await prisma.product.findUnique({ where: { id } });
  if (!product) throw new ApiError(404, 'Product not found');
  return product;
}

function emitLowStockIfNeeded(p: {
  id: string;
  name: string;
  stockQty: number;
  lowStockThreshold: number;
}): void {
  if (p.stockQty <= p.lowStockThreshold) {
    emitDashboard(EV_STOCK_LOW, { productId: p.id, name: p.name, stockQty: p.stockQty });
  }
}

type OrderWithItems = Prisma.OrderGetPayload<{
  include: { items: { include: { product: true } } };
}>;

function toOrderDTO(o: OrderWithItems): OrderDTO {
  return {
    id: o.id,
    sessionId: o.sessionId,
    memberId: o.memberId,
    staffId: o.staffId ?? '',
    status: o.status as OrderStatus,
    total: o.total,
    createdAt: o.createdAt.toISOString(),
    items: o.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productName: i.product.name,
      qty: i.qty,
      unitPrice: i.unitPrice,
      total: i.total,
    })),
  };
}

// ---------------------------------------------------------------------------
// products
// ---------------------------------------------------------------------------

const productNameSchema = z.string().trim().min(1).max(80);
const skuSchema = z.string().trim().min(1).max(40);
const categorySchema = z.string().trim().min(1).max(40);

const createProductSchema = z
  .object({
    name: productNameSchema,
    sku: skuSchema.optional(),
    category: categorySchema,
    purchasePrice: z.number().int().min(0),
    salePrice: z.number().int().min(0),
    stockQty: z.number().int().min(0).default(0),
    lowStockThreshold: z.number().int().min(0).default(5),
  })
  .strict();

const patchProductSchema = z
  .object({
    name: productNameSchema.optional(),
    sku: skuSchema.nullable().optional(),
    category: categorySchema.optional(),
    purchasePrice: z.number().int().min(0).optional(),
    salePrice: z.number().int().min(0).optional(),
    stockQty: z.number().int().min(0).optional(),
    lowStockThreshold: z.number().int().min(0).optional(),
  })
  .strict();

const stockSchema = z
  .object({
    type: z.enum(['PURCHASE', 'ADJUST', 'WASTE']),
    qty: z
      .number()
      .int()
      .refine((v) => v !== 0, { message: 'qty must not be zero' }),
    unitCost: z.number().int().min(0).optional(),
    note: z.string().trim().max(200).optional(),
  })
  .strict();

export const productsRouter = Router();
productsRouter.use(requireAuth);

productsRouter.get(
  '/',
  h(async (req, res) => {
    const includeInactive = req.query.includeInactive === '1';
    const products = await prisma.product.findMany({
      where: includeInactive ? {} : { active: true },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      take: 200,
    });
    res.json(products.map(toProductDTO));
  })
);

productsRouter.post(
  '/',
  requireAdmin,
  validateBody(createProductSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof createProductSchema>;
    let product: Product;
    try {
      product = await prisma.product.create({
        data: {
          name: body.name,
          sku: body.sku ?? null,
          category: body.category,
          purchasePrice: body.purchasePrice,
          salePrice: body.salePrice,
          stockQty: body.stockQty,
          lowStockThreshold: body.lowStockThreshold,
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError(409, 'A product with that name or SKU already exists');
      }
      throw err;
    }
    logAudit({
      staffId: req.staff!.sub,
      action: 'product.create',
      entity: 'Product',
      entityId: product.id,
      detail: body,
      ip: clientIp(req),
    });
    res.status(201).json(toProductDTO(product));
  })
);

productsRouter.patch(
  '/:id',
  requireAdmin,
  validateBody(patchProductSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const patch = req.body as z.infer<typeof patchProductSchema>;
    await findProductOr404(id);

    const data: Prisma.ProductUpdateInput = {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.sku !== undefined ? { sku: patch.sku } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.purchasePrice !== undefined ? { purchasePrice: patch.purchasePrice } : {}),
      ...(patch.salePrice !== undefined ? { salePrice: patch.salePrice } : {}),
      ...(patch.stockQty !== undefined ? { stockQty: patch.stockQty } : {}),
      ...(patch.lowStockThreshold !== undefined
        ? { lowStockThreshold: patch.lowStockThreshold }
        : {}),
    };

    let updated: Product;
    try {
      updated = await prisma.product.update({ where: { id }, data });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ApiError(409, 'A product with that name or SKU already exists');
      }
      throw err;
    }
    logAudit({
      staffId: req.staff!.sub,
      action: 'product.update',
      entity: 'Product',
      entityId: id,
      detail: patch,
      ip: clientIp(req),
    });
    res.json(toProductDTO(updated));
  })
);

productsRouter.delete(
  '/:id',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string;
    await findProductOr404(id);
    await prisma.product.update({ where: { id }, data: { active: false } });
    logAudit({
      staffId: req.staff!.sub,
      action: 'product.delete',
      entity: 'Product',
      entityId: id,
      ip: clientIp(req),
    });
    res.json({ ok: true });
  })
);

productsRouter.post(
  '/:id/stock',
  requireAdmin,
  validateBody(stockSchema),
  h(async (req, res) => {
    const id = req.params.id as string;
    const body = req.body as z.infer<typeof stockSchema>;
    const product = await findProductOr404(id);

    // Normalise to the signed delta that is actually applied to stockQty.
    let delta: number;
    if (body.type === 'PURCHASE') {
      if (body.qty <= 0) throw new ApiError(400, 'PURCHASE qty must be positive');
      delta = body.qty;
    } else if (body.type === 'WASTE') {
      if (body.qty <= 0) throw new ApiError(400, 'WASTE qty must be positive');
      delta = -body.qty;
    } else {
      delta = body.qty;
    }
    if (product.stockQty + delta < 0) throw new ApiError(409, 'Insufficient stock');

    const staffId = req.staff!.sub;
    const updated = await prisma.$transaction(async (tx) => {
      if (delta < 0) {
        // Conditional update guards against concurrent stock changes.
        const guarded = await tx.product.updateMany({
          where: { id, stockQty: { gte: -delta } },
          data: { stockQty: { increment: delta } },
        });
        if (guarded.count === 0) throw new ApiError(409, 'Insufficient stock');
      } else {
        await tx.product.update({ where: { id }, data: { stockQty: { increment: delta } } });
      }
      await tx.stockMovement.create({
        data: {
          productId: id,
          type: body.type,
          qty: delta,
          unitCost: body.unitCost ?? null,
          note: body.note ?? null,
          staffId,
        },
      });
      return tx.product.findUniqueOrThrow({ where: { id } });
    });

    emitLowStockIfNeeded(updated);
    logAudit({
      staffId,
      action: 'product.stock',
      entity: 'Product',
      entityId: id,
      detail: { type: body.type, delta, unitCost: body.unitCost ?? null, note: body.note ?? null },
      ip: clientIp(req),
    });
    res.json(toProductDTO(updated));
  })
);

// ---------------------------------------------------------------------------
// orders
// ---------------------------------------------------------------------------

const createOrderSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            productId: z.string().min(1),
            qty: z.number().int().min(1).max(999),
          })
          .strict()
      )
      .min(1)
      .max(50),
    sessionId: z.string().min(1).optional(),
    memberId: z.string().min(1).optional(),
    onSession: z.boolean().optional(),
    method: z.enum(['CASH', 'CARD', 'MEMBER_BALANCE']).optional(),
  })
  .strict();

export const ordersRouter = Router();
ordersRouter.use(requireAuth);

ordersRouter.post(
  '/',
  validateBody(createOrderSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof createOrderSchema>;
    const staffId = req.staff!.sub;

    // Merge duplicate product lines so the stock check sees the combined qty.
    const qtyByProduct = new Map<string, number>();
    for (const item of body.items) {
      qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) ?? 0) + item.qty);
    }
    const productIds = [...qtyByProduct.keys()];

    const products = await prisma.product.findMany({
      where: { id: { in: productIds }, active: true },
    });
    if (products.length !== productIds.length) {
      throw new ApiError(404, 'One or more products not found');
    }

    // Prices always come from the DB, never from the client.
    let total = 0;
    const lines = products.map((p) => {
      const qty = qtyByProduct.get(p.id) ?? 0;
      if (p.stockQty < qty) throw new ApiError(409, `Insufficient stock for ${p.name}`);
      const lineTotal = p.salePrice * qty;
      total += lineTotal;
      return { product: p, qty, unitPrice: p.salePrice, lineTotal };
    });

    const member = body.memberId
      ? await prisma.member.findUnique({ where: { id: body.memberId } })
      : null;
    if (body.memberId && !member) throw new ApiError(404, 'Member not found');

    let sessionId: string | null = null;
    if (body.sessionId) {
      const session = await prisma.session.findUnique({ where: { id: body.sessionId } });
      if (!session) throw new ApiError(404, 'Session not found');
      if (body.onSession === true && session.status !== 'ACTIVE') {
        throw new ApiError(409, 'Session is not active');
      }
      sessionId = session.id;
    }

    let status: OrderStatus;
    if (body.onSession === true) {
      if (!sessionId) throw new ApiError(400, 'sessionId is required for on-session orders');
      status = 'ON_SESSION'; // collected at session checkout
    } else {
      if (!body.method) throw new ApiError(400, 'method is required');
      if (body.method === 'MEMBER_BALANCE') {
        if (!member) throw new ApiError(400, 'memberId is required for member-balance payment');
        if (!member.active) throw new ApiError(409, 'Member is inactive');
        if (member.balance < total) throw new ApiError(409, 'Member balance is insufficient');
      }
      status = 'PAID';
    }

    const payWithBalance = status === 'PAID' && body.method === 'MEMBER_BALANCE';

    const order = await prisma.$transaction(async (tx) => {
      for (const line of lines) {
        // Conditional decrement guards against concurrent sales.
        const guarded = await tx.product.updateMany({
          where: { id: line.product.id, stockQty: { gte: line.qty } },
          data: { stockQty: { decrement: line.qty } },
        });
        if (guarded.count === 0) {
          throw new ApiError(409, `Insufficient stock for ${line.product.name}`);
        }
      }

      const created = await tx.order.create({
        data: {
          sessionId,
          memberId: member?.id ?? null,
          staffId,
          status,
          total,
          items: {
            create: lines.map((l) => ({
              productId: l.product.id,
              qty: l.qty,
              unitPrice: l.unitPrice,
              total: l.lineTotal,
            })),
          },
        },
        include: { items: { include: { product: true } } },
      });

      await tx.stockMovement.createMany({
        data: lines.map((l) => ({
          productId: l.product.id,
          type: 'SALE',
          qty: -l.qty,
          staffId,
        })),
      });

      if (payWithBalance && member) {
        const guarded = await tx.member.updateMany({
          where: { id: member.id, active: true, balance: { gte: total } },
          data: { balance: { decrement: total } },
        });
        if (guarded.count === 0) throw new ApiError(409, 'Member balance is insufficient');
        await tx.memberTransaction.create({
          data: {
            memberId: member.id,
            type: 'SPEND',
            amount: -total,
            note: 'POS order',
            staffId,
            orderId: created.id,
          },
        });
      }

      return created;
    });

    if (status === 'PAID' && body.method) {
      await recordPayment({
        amount: total,
        method: body.method,
        staffId,
        orderId: order.id,
        memberId: member?.id ?? null,
      });
    }

    const afterSale = await prisma.product.findMany({ where: { id: { in: productIds } } });
    for (const p of afterSale) emitLowStockIfNeeded(p);

    logAudit({
      staffId,
      action: 'order.create',
      entity: 'Order',
      entityId: order.id,
      detail: {
        total,
        status,
        method: body.method ?? null,
        items: lines.map((l) => ({ productId: l.product.id, qty: l.qty })),
      },
      ip: clientIp(req),
    });
    res.status(201).json(toOrderDTO(order));
  })
);

ordersRouter.get(
  '/',
  h(async (req, res) => {
    const take = clampTake(req.query.take, 50, 100);
    const skip = clampSkip(req.query.skip);
    const sessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId.length > 0
        ? req.query.sessionId
        : undefined;
    const where = sessionId ? { sessionId } : {};
    const [rows, total] = await Promise.all([
      prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
        include: { items: { include: { product: true } } },
      }),
      prisma.order.count({ where }),
    ]);
    res.json({ rows: rows.map(toOrderDTO), total });
  })
);

ordersRouter.post(
  '/:id/cancel',
  requireAdmin,
  h(async (req, res) => {
    const id = req.params.id as string;
    const order = await prisma.order.findUnique({ where: { id }, include: { items: true } });
    if (!order) throw new ApiError(404, 'Order not found');
    if (order.status !== 'PAID' && order.status !== 'ON_SESSION') {
      throw new ApiError(409, 'Only paid or on-session orders can be cancelled');
    }

    const staffId = req.staff!.sub;
    const updated = await prisma.$transaction(async (tx) => {
      for (const item of order.items) {
        await tx.product.update({
          where: { id: item.productId },
          data: { stockQty: { increment: item.qty } },
        });
      }
      await tx.stockMovement.createMany({
        data: order.items.map((item) => ({
          productId: item.productId,
          type: 'ADJUST',
          qty: item.qty,
          note: 'order cancelled',
          staffId,
        })),
      });
      return tx.order.update({
        where: { id },
        data: { status: 'CANCELLED' },
        include: { items: { include: { product: true } } },
      });
    });

    logAudit({
      staffId,
      action: 'order.cancel',
      entity: 'Order',
      entityId: id,
      detail: { total: order.total, previousStatus: order.status },
      ip: clientIp(req),
    });
    res.json(toOrderDTO(updated));
  })
);

// ---------------------------------------------------------------------------
// print jobs
// ---------------------------------------------------------------------------

const createPrintJobSchema = z
  .object({
    computerId: z.string().min(1).optional(),
    memberId: z.string().min(1).optional(),
    pages: z.number().int().min(1).max(10000),
    amount: z.number().int().min(0),
    method: z.enum(['CASH', 'CARD']).default('CASH'),
    note: z.string().trim().max(200).optional(),
  })
  .strict();

type PrintJobWithNames = Prisma.PrintJobGetPayload<{
  include: { computer: true; member: true };
}>;

function toPrintJobDTO(pj: PrintJobWithNames) {
  return {
    id: pj.id,
    computerId: pj.computerId,
    computerName: pj.computer?.name ?? null,
    memberId: pj.memberId,
    memberName: pj.member?.fullName ?? null,
    pages: pj.pages,
    amount: pj.amount,
    note: pj.note,
    createdAt: pj.createdAt.toISOString(),
  };
}

export const printJobsRouter = Router();
printJobsRouter.use(requireAuth);

printJobsRouter.post(
  '/',
  validateBody(createPrintJobSchema),
  h(async (req, res) => {
    const body = req.body as z.infer<typeof createPrintJobSchema>;
    const staffId = req.staff!.sub;

    if (body.computerId) {
      const computer = await prisma.computer.findUnique({ where: { id: body.computerId } });
      if (!computer) throw new ApiError(404, 'Computer not found');
    }
    if (body.memberId) {
      const member = await prisma.member.findUnique({ where: { id: body.memberId } });
      if (!member) throw new ApiError(404, 'Member not found');
    }

    const job = await prisma.printJob.create({
      data: {
        computerId: body.computerId ?? null,
        memberId: body.memberId ?? null,
        pages: body.pages,
        amount: body.amount,
        note: body.note ?? null,
      },
      include: { computer: true, member: true },
    });

    if (body.amount > 0) {
      await recordPayment({
        amount: body.amount,
        method: body.method,
        staffId,
        memberId: body.memberId ?? null,
        note: `Printing ${body.pages} pages`,
      });
    }

    logAudit({
      staffId,
      action: 'print.create',
      entity: 'PrintJob',
      entityId: job.id,
      detail: { pages: body.pages, amount: body.amount, method: body.method },
      ip: clientIp(req),
    });
    res.status(201).json(toPrintJobDTO(job));
  })
);

printJobsRouter.get(
  '/',
  h(async (req, res) => {
    const take = clampTake(req.query.take, 50, 100);
    const jobs = await prisma.printJob.findMany({
      orderBy: { createdAt: 'desc' },
      take,
      include: { computer: true, member: true },
    });
    res.json(jobs.map(toPrintJobDTO));
  })
);
