import {
  asc,
  type DbTransaction,
  eq,
  inArray,
  inventoryMovements,
  orderItems,
  orders,
  products,
  sql,
} from "@pos/database";
import {
  calculateTaxCents,
  centsToDecimalString,
  DEFAULT_TAX_RATE_BPS,
  type Order,
  parsePriceToCents,
} from "@pos/types";
import { InsufficientStockError, NotFoundError } from "../lib/errors.js";
import { mapOrder } from "../lib/mappers.js";

export interface CreateOrderInput {
  tenantId: string;
  cashierId: string;
  items: Array<{ productId: string; quantity: number }>;
  taxRateBps?: number;
  taxInclusive?: boolean;
}

export class OrderService {
  static async createOrder(tx: DbTransaction, input: CreateOrderInput): Promise<Order> {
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
      .where(inArray(products.id, sortedProductIds))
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

    const taxRateBps = input.taxRateBps ?? DEFAULT_TAX_RATE_BPS;
    const taxInclusive = input.taxInclusive ?? false;
    const taxCents = calculateTaxCents(subtotalCents, taxRateBps, taxInclusive);
    const netSubtotalCents = taxInclusive ? subtotalCents - taxCents : subtotalCents;
    const totalCents = taxInclusive ? subtotalCents : subtotalCents + taxCents;

    const [order] = await tx
      .insert(orders)
      .values({
        tenantId: input.tenantId,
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

    // Batch stock decrement in a single SQL statement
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
        AND p.stock_qty >= v.qty
      RETURNING p.id
    `);

    if (updatedRows.length !== lineItems.length) {
      throw new InsufficientStockError("Insufficient stock for one or more items");
    }

    await tx.insert(inventoryMovements).values(
      lineItems.map((item) => ({
        tenantId: input.tenantId,
        productId: item.productId,
        delta: -item.quantity,
        reason: `Sale #${order.id.slice(0, 8)}`,
      })),
    );

    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));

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
