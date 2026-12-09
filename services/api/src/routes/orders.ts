import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../lib/auth.js";
import { runWithTenant } from "../middleware/tenant-context.js";
import { OrderService } from "../services/order.service.js";

const paymentInputSchema = z.object({
  method: z.enum(["cash", "card", "other"]),
  amountCents: z.number().int().min(1),
  tenderedCents: z.number().int().min(0).optional(),
  externalRef: z.string().trim().max(120).optional(),
});

const createOrderSchema = z.object({
  locationId: z.string().uuid().optional(),
  shiftId: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
  discountCents: z.number().int().min(0).default(0),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1),
        discountCents: z.number().int().min(0).default(0),
      }),
    )
    .min(1),
  payments: z.array(paymentInputSchema).min(1).max(10).optional(),
});

const listOrdersQuerySchema = z.object({
  status: z
    .enum(["pending", "completed", "cancelled", "refunded", "partially_refunded"])
    .optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

const orderIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const voidOrderSchema = z.object({
  reason: z.string().trim().min(1).max(300),
});

const refundOrderSchema = z.object({
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid(),
        quantity: z.number().int().min(1),
      }),
    )
    .min(1),
  method: z.enum(["cash", "card", "other"]).default("cash"),
  reason: z.string().trim().min(1).max(300),
});

export async function orderRoutes(app: FastifyInstance) {
  app.get(
    "/orders",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const query = listOrdersQuerySchema.parse(request.query);
      const result = await runWithTenant(request, reply, (tx) =>
        OrderService.listOrders(tx, request.user!.userId, request.user!.role, query),
      );
      return {
        data: result?.data ?? [],
        total: result?.total ?? 0,
        limit: query.limit,
        offset: query.offset,
      };
    },
  );

  app.post(
    "/orders",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const body = createOrderSchema.parse(request.body);
      const tenantId = request.user!.tenantId;
      const cashierId = request.user!.userId;
      const rawKey = request.headers["idempotency-key"];
      const idempotencyKey =
        typeof rawKey === "string" && rawKey.trim().length > 0 && rawKey.trim().length <= 128
          ? rawKey.trim()
          : undefined;

      const result = await runWithTenant(request, reply, (tx) =>
        OrderService.createOrder(tx, {
          tenantId,
          cashierId,
          locationId: body.locationId,
          shiftId: body.shiftId,
          customerId: body.customerId,
          discountCents: body.discountCents,
          items: body.items,
          payments: body.payments,
          idempotencyKey,
        }),
      );

      if (!result) return;
      return reply.status(201).send(result);
    },
  );

  app.get(
    "/orders/:id",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const { id } = orderIdParamsSchema.parse(request.params);

      const result = await runWithTenant(request, reply, (tx) =>
        OrderService.getOrderById(tx, id),
      );

      if (!result) {
        if (reply.sent) return;
        return reply.status(404).send({ error: "Order not found" });
      }
      return result;
    },
  );

  app.post(
    "/orders/:id/void",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { id } = orderIdParamsSchema.parse(request.params);
      const { reason } = voidOrderSchema.parse(request.body);

      return runWithTenant(request, reply, (tx) =>
        OrderService.voidOrder(tx, request.user!.tenantId, request.user!.userId, id, reason),
      );
    },
  );

  app.post(
    "/orders/:id/refund",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { id } = orderIdParamsSchema.parse(request.params);
      const body = refundOrderSchema.parse(request.body);

      return runWithTenant(request, reply, (tx) =>
        OrderService.refundOrder(tx, request.user!.tenantId, request.user!.userId, id, body),
      );
    },
  );
}
