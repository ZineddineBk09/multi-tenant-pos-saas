import type { FastifyInstance } from "fastify";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  inventoryMovements,
  orderItems,
  orders,
  products,
  sql,
} from "@pos/database";
import { z } from "zod";
import { mapOrder } from "../lib/mappers.js";
import { runWithTenant } from "../middleware/tenant-context.js";

const TAX_RATE = 0.08;

const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1),
      }),
    )
    .min(1),
});

export async function orderRoutes(app: FastifyInstance) {
  app.post(
    "/orders",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const parsed = createOrderSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid request", details: parsed.error.flatten() });
      }

      const tenantId = request.user!.tenantId;
      const cashierId = request.user!.userId;

      try {
        const result = await runWithTenant(request, reply, async (tx) => {
          const aggregatedQty = new Map<string, number>();
          for (const item of parsed.data.items) {
            aggregatedQty.set(
              item.productId,
              (aggregatedQty.get(item.productId) ?? 0) + item.quantity,
            );
          }

          const sortedProductIds = [...aggregatedQty.keys()].sort();
          const lockedProducts = await tx
            .select()
            .from(products)
            .where(inArray(products.id, sortedProductIds))
            .orderBy(asc(products.id))
            .for("update");

          const productById = new Map(lockedProducts.map((p) => [p.id, p]));

          let subtotal = 0;
          const lineItems: Array<{
            productId: string;
            quantity: number;
            unitPrice: string;
            productName: string;
          }> = [];

          for (const productId of sortedProductIds) {
            const quantity = aggregatedQty.get(productId)!;
            const product = productById.get(productId);

            if (!product) {
              throw new Error(`Product ${productId} not found`);
            }

            if (product.stockQty < quantity) {
              throw new Error(`Insufficient stock for ${product.name}`);
            }

            const unitPrice = parseFloat(product.price);
            subtotal += unitPrice * quantity;

            lineItems.push({
              productId: product.id,
              quantity,
              unitPrice: product.price,
              productName: product.name,
            });
          }

          const tax = Math.round(subtotal * TAX_RATE * 100) / 100;
          const total = Math.round((subtotal + tax) * 100) / 100;

          const [order] = await tx
            .insert(orders)
            .values({
              tenantId,
              cashierId,
              status: "completed",
              subtotal: subtotal.toFixed(2),
              tax: tax.toFixed(2),
              total: total.toFixed(2),
            })
            .returning();

          if (!order) throw new Error("Failed to create order");

          await tx.insert(orderItems).values(
            lineItems.map((item) => ({
              orderId: order.id,
              tenantId,
              productId: item.productId,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              productName: item.productName,
            })),
          );

          for (const item of lineItems) {
            const [updated] = await tx
              .update(products)
              .set({
                stockQty: sql`${products.stockQty} - ${item.quantity}`,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(products.id, item.productId),
                  gte(products.stockQty, item.quantity),
                ),
              )
              .returning({ id: products.id });

            if (!updated) {
              throw new Error(`Insufficient stock for ${item.productName}`);
            }
          }

          await tx.insert(inventoryMovements).values(
            lineItems.map((item) => ({
              tenantId,
              productId: item.productId,
              delta: -item.quantity,
              reason: `Sale #${order.id.slice(0, 8)}`,
            })),
          );

          const items = await tx
            .select()
            .from(orderItems)
            .where(eq(orderItems.orderId, order.id));

          return { ...mapOrder(order), items };
        });

        return reply.status(201).send(result);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Order failed";
        return reply.status(400).send({ error: message });
      }
    },
  );

  app.get(
    "/orders/:id",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const result = await runWithTenant(request, reply, async (tx) => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, id)).limit(1);
        if (!order) return null;

        const items = await tx
          .select()
          .from(orderItems)
          .where(eq(orderItems.orderId, id));

        return {
          ...mapOrder(order),
          items: items.map((item) => ({
            id: item.id,
            orderId: item.orderId,
            productId: item.productId,
            tenantId: item.tenantId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            productName: item.productName,
          })),
        };
      });

      if (!result) return reply.status(404).send({ error: "Order not found" });
      return result;
    },
  );
}
