import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { runWithTenant } from "../middleware/tenant-context.js";
import { OrderService } from "../services/order.service.js";

const createOrderSchema = z.object({
  locationId: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1),
      }),
    )
    .min(1),
});

const orderIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export async function orderRoutes(app: FastifyInstance) {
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
          items: body.items,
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
}
