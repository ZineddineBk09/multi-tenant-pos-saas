import { createHash } from "node:crypto";
import {
  and,
  asc,
  db,
  type DbTransaction,
  eq,
  idempotencyKeys,
  inArray,
  inventoryMovements,
  isNull,
  orderItems,
  orders,
  products,
  sql,
  tenants,
} from "@pos/database";
import {
  calculateTaxCents,
  centsToDecimalString,
  DEFAULT_TAX_RATE_BPS,
  type Order,
  parsePriceToCents,
} from "@pos/types";
import { ConflictError, InsufficientStockError, NotFoundError } from "../lib/errors.js";
import { mapOrder } from "../lib/mappers.js";
import { TenantService } from "./tenant.service.js";

export interface CreateOrderInput {
  tenantId: string;
  cashierId: string;
  locationId?: string;
  items: Array<{ productId: string; quantity: number }>;
  taxRateBps?: number;
  taxInclusive?: boolean;
  idempotencyKey?: string;
}

export class OrderService {
  static async createOrder(tx: DbTransaction, input: CreateOrderInput): Promise<Order> {
    const requestHash = input.idempotencyKey
      ? createHash("sha256")
          .update(
            JSON.stringify({
              locationId: input.locationId ?? null,
              items: [...input.items].sort((a, b) => a.productId.localeCompare(b.productId)),
            }),
          )
          .digest("hex")
      : null;

    if (input.idempotencyKey && requestHash) {
      const [existingKey] = await tx
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.key, input.idempotencyKey))
        .for("update")
        .limit(1);

      if (existingKey) {
        if (existingKey.requestHash !== requestHash) {
          throw new ConflictError("Idempotency-Key reused with different request payload");
        }
        return existingKey.responseBody as Order;
      }
    }

    const [tenantCfg] = await db
      .select({
        taxRateBps: tenants.taxRateBps,
        taxInclusive: tenants.taxInclusive,
      })
      .from(tenants)
      .where(eq(tenants.id, input.tenantId))
      .limit(1);

    const locationId =
      input.locationId ?? (await TenantService.getDefaultLocation(tx, input.tenantId)).id;

    const aggregatedQty = new Map<string, number>();
    for (const item of input.items) {
      aggregatedQty.set(
        item.productId,
        (aggregatedQty.get(item.productId) ?? 0) + item.quantity,
      );
    }

    const sortedProductIds = [...aggregatedQty.keys()].sort();
    const lockedProducts = await tx
      .select()
      .from(products)
      .where(and(inArray(products.id, sortedProductIds), isNull(products.archivedAt)))
      .orderBy(asc(products.id))
      .for("update");

    const productById = new Map(lockedProducts.map((p) => [p.id, p]));

    let subtotalCents = 0;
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
        throw new NotFoundError(`Product ${productId} not found`);
      }

      if (product.stockQty < quantity) {
        throw new InsufficientStockError(`Insufficient stock for ${product.name}`);
      }

      const unitPriceCents = parsePriceToCents(product.price);
      subtotalCents += unitPriceCents * quantity;

      lineItems.push({
        productId: product.id,
        quantity,
        unitPrice: product.price,
        productName: product.name,
      });
    }

    const taxRateBps = input.taxRateBps ?? tenantCfg?.taxRateBps ?? DEFAULT_TAX_RATE_BPS;
    const taxInclusive = input.taxInclusive ?? tenantCfg?.taxInclusive ?? false;
    const taxCents = calculateTaxCents(subtotalCents, taxRateBps, taxInclusive);
    const netSubtotalCents = taxInclusive ? subtotalCents - taxCents : subtotalCents;
    const totalCents = taxInclusive ? subtotalCents : subtotalCents + taxCents;

    const [order] = await tx
      .insert(orders)
      .values({
        tenantId: input.tenantId,
        locationId,
        cashierId: input.cashierId,
        status: "completed",
        subtotal: centsToDecimalString(netSubtotalCents),
        tax: centsToDecimalString(taxCents),
        total: centsToDecimalString(totalCents),
      })
      .returning();

    if (!order) throw new Error("Failed to create order");

    await tx.insert(orderItems).values(
      lineItems.map((item) => ({
        orderId: order.id,
        tenantId: input.tenantId,
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        productName: item.productName,
      })),
    );

    const valueTuples = sql.join(
      lineItems.map((item) => sql`(${item.productId}::uuid, ${item.quantity}::int)`),
      sql`, `,
    );
    const updatedRows = await tx.execute<{ id: string }>(sql`
      UPDATE products AS p
      SET stock_qty = p.stock_qty - v.qty,
          updated_at = NOW()
      FROM (VALUES ${valueTuples}) AS v(id, qty)
      WHERE p.id = v.id
        AND p.archived_at IS NULL
        AND p.stock_qty >= v.qty
      RETURNING p.id
    `);

    if (updatedRows.length !== lineItems.length) {
      throw new InsufficientStockError("Insufficient stock for one or more items");
    }

    await tx.execute(sql`
      UPDATE inventory_levels AS il
      SET stock_qty = GREATEST(0, il.stock_qty - v.qty),
          updated_at = NOW()
      FROM (VALUES ${valueTuples}) AS v(id, qty)
      WHERE il.product_id = v.id
        AND il.location_id = ${locationId}::uuid
    `);

    await tx.insert(inventoryMovements).values(
      lineItems.map((item) => ({
        tenantId: input.tenantId,
        locationId,
        productId: item.productId,
        actorId: input.cashierId,
        orderId: order.id,
        delta: -item.quantity,
        reason: `Sale #${order.id.slice(0, 8)}`,
      })),
    );

    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));

    const orderDto: Order = {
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

    if (input.idempotencyKey && requestHash) {
      await tx.insert(idempotencyKeys).values({
        tenantId: input.tenantId,
        key: input.idempotencyKey,
        requestHash,
        statusCode: 201,
        responseBody: orderDto,
      });
    }

    return orderDto;
  }

  static async getOrderById(tx: DbTransaction, id: string): Promise<Order | null> {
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
  }
}
