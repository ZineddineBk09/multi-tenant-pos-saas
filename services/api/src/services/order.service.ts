import { createHash } from "node:crypto";
import {
  and,
  asc,
  cashShifts,
  db,
  type DbTransaction,
  eq,
  idempotencyKeys,
  inArray,
  inventoryMovements,
  isNull,
  orderItems,
  orders,
  payments,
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
  type PaymentMethod,
} from "@pos/types";
import {
  BadRequestError,
  ConflictError,
  InsufficientStockError,
  NotFoundError,
} from "../lib/errors.js";
import { mapOrder, mapPayment } from "../lib/mappers.js";
import { TenantService } from "./tenant.service.js";

export interface PaymentInput {
  method: PaymentMethod;
  amountCents: number;
  tenderedCents?: number;
  externalRef?: string;
}

export interface CreateOrderInput {
  tenantId: string;
  cashierId: string;
  locationId?: string;
  shiftId?: string;
  items: Array<{ productId: string; quantity: number }>;
  payments?: PaymentInput[];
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
              shiftId: input.shiftId ?? null,
              items: [...input.items].sort((a, b) => a.productId.localeCompare(b.productId)),
              payments: input.payments ?? null,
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

    let resolvedShiftId: string | null = input.shiftId ?? null;
    if (resolvedShiftId) {
      const [shift] = await tx
        .select({ id: cashShifts.id, status: cashShifts.status })
        .from(cashShifts)
        .where(eq(cashShifts.id, resolvedShiftId))
        .limit(1);
      if (!shift || shift.status !== "open") {
        throw new BadRequestError("Provided shiftId is not an open shift");
      }
    } else {
      const [openShift] = await tx
        .select({ id: cashShifts.id })
        .from(cashShifts)
        .where(
          and(
            eq(cashShifts.locationId, locationId),
            eq(cashShifts.cashierId, input.cashierId),
            eq(cashShifts.status, "open"),
          ),
        )
        .limit(1);
      resolvedShiftId = openShift?.id ?? null;
    }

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

    const requestedPayments: PaymentInput[] = input.payments?.length
      ? input.payments
      : [{ method: "cash", amountCents: totalCents, tenderedCents: totalCents }];

    const paymentSum = requestedPayments.reduce((sum, p) => sum + p.amountCents, 0);
    if (paymentSum !== totalCents) {
      throw new BadRequestError(
        `Payment total (${paymentSum} cents) does not match order total (${totalCents} cents)`,
      );
    }

    const normalizedPayments = requestedPayments.map((p) => {
      if (p.method === "cash") {
        const tendered = p.tenderedCents ?? p.amountCents;
        if (tendered < p.amountCents) {
          throw new BadRequestError("Cash tendered must be >= payment amount");
        }
        return {
          method: p.method,
          amountCents: p.amountCents,
          tenderedCents: tendered,
          changeCents: tendered - p.amountCents,
          externalRef: p.externalRef ?? null,
        };
      }
      return {
        method: p.method,
        amountCents: p.amountCents,
        tenderedCents: null,
        changeCents: 0,
        externalRef: p.externalRef ?? null,
      };
    });

    const [order] = await tx
      .insert(orders)
      .values({
        tenantId: input.tenantId,
        locationId,
        shiftId: resolvedShiftId,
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

    const insertedPayments = await tx
      .insert(payments)
      .values(
        normalizedPayments.map((p) => ({
          tenantId: input.tenantId,
          orderId: order.id,
          shiftId: resolvedShiftId,
          method: p.method,
          amountCents: p.amountCents,
          tenderedCents: p.tenderedCents,
          changeCents: p.changeCents,
          externalRef: p.externalRef,
        })),
      )
      .returning();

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
      payments: insertedPayments.map(mapPayment),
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

    const [items, orderPayments] = await Promise.all([
      tx.select().from(orderItems).where(eq(orderItems.orderId, id)),
      tx.select().from(payments).where(eq(payments.orderId, id)),
    ]);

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
      payments: orderPayments.map(mapPayment),
    };
  }
}
