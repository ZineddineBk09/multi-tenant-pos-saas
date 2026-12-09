import { createHash } from "node:crypto";
import {
  and,
  asc,
  cashShifts,
  customers,
  db,
  type DbTransaction,
  desc,
  eq,
  gte,
  inArray,
  idempotencyKeys,
  inventoryMovements,
  isNull,
  lte,
  orderItems,
  orders,
  payments,
  products,
  refunds,
  sql,
  tenants,
} from "@pos/database";
import {
  calculateTaxCents,
  centsToDecimalString,
  DEFAULT_TAX_RATE_BPS,
  type Order,
  type OrderStatus,
  parsePriceToCents,
  type PaymentMethod,
  type UserRole,
} from "@pos/types";
import {
  BadRequestError,
  ConflictError,
  InsufficientStockError,
  NotFoundError,
} from "../lib/errors.js";
import { mapOrder, mapOrderItem, mapPayment, mapRefund } from "../lib/mappers.js";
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
  customerId?: string;
  items: Array<{ productId: string; quantity: number; discountCents?: number }>;
  discountCents?: number;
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
              discountCents: input.discountCents ?? 0,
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

    const aggregated = new Map<string, { quantity: number; discountCents: number }>();
    for (const item of input.items) {
      const prev = aggregated.get(item.productId) ?? { quantity: 0, discountCents: 0 };
      aggregated.set(item.productId, {
        quantity: prev.quantity + item.quantity,
        discountCents: prev.discountCents + (item.discountCents ?? 0),
      });
    }

    const sortedProductIds = [...aggregated.keys()].sort();
    const lockedProducts = await tx
      .select()
      .from(products)
      .where(and(inArray(products.id, sortedProductIds), isNull(products.archivedAt)))
      .orderBy(asc(products.id))
      .for("update");

    const productById = new Map(lockedProducts.map((p) => [p.id, p]));

    let grossLinesCents = 0;
    const lineItems: Array<{
      productId: string;
      quantity: number;
      unitPrice: string;
      discountCents: number;
      productName: string;
    }> = [];

    for (const productId of sortedProductIds) {
      const { quantity, discountCents: lineDiscount } = aggregated.get(productId)!;
      const product = productById.get(productId);

      if (!product) {
        throw new NotFoundError(`Product ${productId} not found`);
      }

      if (product.stockQty < quantity) {
        throw new InsufficientStockError(`Insufficient stock for ${product.name}`);
      }

      const unitPriceCents = parsePriceToCents(product.price);
      const lineGross = unitPriceCents * quantity;
      if (lineDiscount > lineGross) {
        throw new BadRequestError(`Discount exceeds line total for ${product.name}`);
      }
      grossLinesCents += lineGross - lineDiscount;

      lineItems.push({
        productId: product.id,
        quantity,
        unitPrice: product.price,
        discountCents: lineDiscount,
        productName: product.name,
      });
    }

    const orderDiscountCents = input.discountCents ?? 0;
    if (orderDiscountCents > grossLinesCents) {
      throw new BadRequestError("Order discount cannot exceed subtotal");
    }

    const discountedTotalPreTax = grossLinesCents - orderDiscountCents;

    let customerTaxExempt = false;
    if (input.customerId) {
      const [cust] = await tx
        .select({ id: customers.id, taxExempt: customers.taxExempt })
        .from(customers)
        .where(eq(customers.id, input.customerId))
        .limit(1);
      if (!cust) throw new NotFoundError("Customer not found");
      customerTaxExempt = cust.taxExempt;
    }

    const taxRateBps = customerTaxExempt
      ? 0
      : (input.taxRateBps ?? tenantCfg?.taxRateBps ?? DEFAULT_TAX_RATE_BPS);
    const taxInclusive = customerTaxExempt
      ? false
      : (input.taxInclusive ?? tenantCfg?.taxInclusive ?? false);
    const taxCents = calculateTaxCents(discountedTotalPreTax, taxRateBps, taxInclusive);
    const netSubtotalCents = taxInclusive
      ? discountedTotalPreTax - taxCents
      : discountedTotalPreTax;
    const totalCents = taxInclusive
      ? discountedTotalPreTax
      : discountedTotalPreTax + taxCents;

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

    const totalDiscountCents =
      orderDiscountCents + lineItems.reduce((sum, l) => sum + l.discountCents, 0);

    const [order] = await tx
      .insert(orders)
      .values({
        tenantId: input.tenantId,
        locationId,
        shiftId: resolvedShiftId,
        customerId: input.customerId ?? null,
        cashierId: input.cashierId,
        status: "completed",
        subtotal: centsToDecimalString(netSubtotalCents),
        discountCents: totalDiscountCents,
        tax: centsToDecimalString(taxCents),
        total: centsToDecimalString(totalCents),
      })
      .returning();

    if (!order) throw new Error("Failed to create order");

    const insertedItems = await tx
      .insert(orderItems)
      .values(
        lineItems.map((item) => ({
          orderId: order.id,
          tenantId: input.tenantId,
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discountCents: item.discountCents,
          productName: item.productName,
        })),
      )
      .returning();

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

    if (input.customerId && totalCents > 0) {
      const earnedPoints = Math.floor(totalCents / 100);
      if (earnedPoints > 0) {
        await tx
          .update(customers)
          .set({ loyaltyPoints: sql`${customers.loyaltyPoints} + ${earnedPoints}` })
          .where(eq(customers.id, input.customerId));
      }
    }

    const orderDto: Order = {
      ...mapOrder(order),
      items: insertedItems.map(mapOrderItem),
      payments: insertedPayments.map(mapPayment),
      refunds: [],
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

  static async listOrders(
    tx: DbTransaction,
    actorId: string,
    actorRole: UserRole,
    params: {
      status?: OrderStatus;
      from?: string;
      to?: string;
      limit: number;
      offset: number;
    },
  ): Promise<{ data: Order[]; total: number }> {
    const conditions = [];
    if (actorRole === "cashier") {
      conditions.push(eq(orders.cashierId, actorId));
    }
    if (params.status) {
      conditions.push(eq(orders.status, params.status));
    }
    if (params.from) {
      conditions.push(gte(orders.createdAt, new Date(params.from)));
    }
    if (params.to) {
      conditions.push(lte(orders.createdAt, new Date(params.to)));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, countRows] = await Promise.all([
      tx
        .select()
        .from(orders)
        .where(whereClause)
        .orderBy(desc(orders.createdAt))
        .limit(params.limit)
        .offset(params.offset),
      tx
        .select({ total: sql<number>`count(*)::int` })
        .from(orders)
        .where(whereClause),
    ]);

    return {
      data: rows.map(mapOrder),
      total: countRows[0]?.total ?? 0,
    };
  }

  static async getOrderById(tx: DbTransaction, id: string): Promise<Order | null> {
    const [order] = await tx.select().from(orders).where(eq(orders.id, id)).limit(1);
    if (!order) return null;

    const [items, orderPayments, orderRefunds] = await Promise.all([
      tx.select().from(orderItems).where(eq(orderItems.orderId, id)),
      tx.select().from(payments).where(eq(payments.orderId, id)),
      tx.select().from(refunds).where(eq(refunds.orderId, id)),
    ]);

    return {
      ...mapOrder(order),
      items: items.map(mapOrderItem),
      payments: orderPayments.map(mapPayment),
      refunds: orderRefunds.map(mapRefund),
    };
  }

  static async voidOrder(
    tx: DbTransaction,
    tenantId: string,
    actorId: string,
    orderId: string,
    reason: string,
  ): Promise<Order> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for("update")
      .limit(1);

    if (!order) throw new NotFoundError("Order not found");
    if (order.status === "cancelled" || order.status === "refunded") {
      throw new ConflictError(`Order is already ${order.status}`);
    }
    if (order.refundedAmountCents > 0) {
      throw new ConflictError("Partially refunded orders must be refunded, not voided");
    }

    const [items, origPayments] = await Promise.all([
      tx.select().from(orderItems).where(eq(orderItems.orderId, orderId)),
      tx.select().from(payments).where(eq(payments.orderId, orderId)),
    ]);

    const now = new Date();
    const [updated] = await tx
      .update(orders)
      .set({
        status: "cancelled",
        voidReason: reason,
        cancelledAt: now,
      })
      .where(eq(orders.id, orderId))
      .returning();

    if (items.length > 0) {
      const valueTuples = sql.join(
        items.map((item) => sql`(${item.productId}::uuid, ${item.quantity}::int)`),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE products AS p
        SET stock_qty = p.stock_qty + v.qty,
            updated_at = NOW()
        FROM (VALUES ${valueTuples}) AS v(id, qty)
        WHERE p.id = v.id
      `);

      if (order.locationId) {
        await tx.execute(sql`
          UPDATE inventory_levels AS il
          SET stock_qty = il.stock_qty + v.qty,
              updated_at = NOW()
          FROM (VALUES ${valueTuples}) AS v(id, qty)
          WHERE il.product_id = v.id
            AND il.location_id = ${order.locationId}::uuid
        `);
      }

      await tx.insert(inventoryMovements).values(
        items.map((item) => ({
          tenantId,
          locationId: order.locationId,
          productId: item.productId,
          actorId,
          orderId: order.id,
          delta: item.quantity,
          reason: `Void #${order.id.slice(0, 8)}: ${reason}`,
        })),
      );
    }

    if (origPayments.length > 0) {
      await tx.insert(payments).values(
        origPayments.map((p) => ({
          tenantId,
          orderId: order.id,
          shiftId: p.shiftId,
          method: p.method,
          amountCents: -p.amountCents,
          tenderedCents: null,
          changeCents: 0,
          externalRef: `void:${p.id}`,
        })),
      );
    }

    const full = await OrderService.getOrderById(tx, updated!.id);
    return full!;
  }

  static async refundOrder(
    tx: DbTransaction,
    tenantId: string,
    actorId: string,
    orderId: string,
    input: {
      items: Array<{ orderItemId: string; quantity: number }>;
      method: PaymentMethod;
      reason: string;
    },
  ): Promise<Order> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for("update")
      .limit(1);

    if (!order) throw new NotFoundError("Order not found");
    if (order.status === "cancelled" || order.status === "refunded") {
      throw new ConflictError(`Cannot refund an order that is ${order.status}`);
    }

    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .for("update");

    const itemById = new Map(items.map((i) => [i.id, i]));
    const orderTotalCents = parsePriceToCents(order.total);
    const totalLineNetCents = items.reduce(
      (sum, i) => sum + (parsePriceToCents(i.unitPrice) * i.quantity - i.discountCents),
      0,
    );

    const requestedById = new Map<string, number>();
    for (const reqItem of input.items) {
      requestedById.set(
        reqItem.orderItemId,
        (requestedById.get(reqItem.orderItemId) ?? 0) + reqItem.quantity,
      );
    }

    let refundLineShareCents = 0;
    const restockItems: Array<{ orderItemId: string; productId: string; qty: number }> = [];

    for (const [orderItemId, qty] of requestedById.entries()) {
      const item = itemById.get(orderItemId);
      if (!item) throw new NotFoundError(`Order item ${orderItemId} not found`);
      const remainingQty = item.quantity - item.refundedQty;
      if (qty > remainingQty) {
        throw new BadRequestError(
          `Refund quantity (${qty}) exceeds remaining quantity (${remainingQty}) for ${item.productName}`,
        );
      }

      const lineNet = parsePriceToCents(item.unitPrice) * item.quantity - item.discountCents;
      refundLineShareCents += Math.round((lineNet * qty) / item.quantity);
      restockItems.push({ orderItemId: item.id, productId: item.productId, qty });
    }

    // Check if this completes refunding every remaining unit on the order
    const allUnitsAfter = items.every((item) => {
      const addQty = requestedById.get(item.id) ?? 0;
      return item.refundedQty + addQty === item.quantity;
    });

    const remainingRefundable = orderTotalCents - order.refundedAmountCents;
    let refundAmountCents = allUnitsAfter
      ? remainingRefundable
      : totalLineNetCents > 0
        ? Math.round((orderTotalCents * refundLineShareCents) / totalLineNetCents)
        : 0;

    refundAmountCents = Math.min(remainingRefundable, Math.max(0, refundAmountCents));
    const newRefundedTotal = order.refundedAmountCents + refundAmountCents;
    const nextStatus: OrderStatus =
      newRefundedTotal >= orderTotalCents ? "refunded" : "partially_refunded";

    for (const r of restockItems) {
      await tx
        .update(orderItems)
        .set({ refundedQty: sql`${orderItems.refundedQty} + ${r.qty}` })
        .where(eq(orderItems.id, r.orderItemId));
    }

    await tx
      .update(orders)
      .set({
        refundedAmountCents: newRefundedTotal,
        status: nextStatus,
      })
      .where(eq(orders.id, orderId));

    const valueTuples = sql.join(
      restockItems.map((r) => sql`(${r.productId}::uuid, ${r.qty}::int)`),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE products AS p
      SET stock_qty = p.stock_qty + v.qty,
          updated_at = NOW()
      FROM (VALUES ${valueTuples}) AS v(id, qty)
      WHERE p.id = v.id
    `);

    if (order.locationId) {
      await tx.execute(sql`
        UPDATE inventory_levels AS il
        SET stock_qty = il.stock_qty + v.qty,
            updated_at = NOW()
        FROM (VALUES ${valueTuples}) AS v(id, qty)
        WHERE il.product_id = v.id
          AND il.location_id = ${order.locationId}::uuid
      `);
    }

    await tx.insert(inventoryMovements).values(
      restockItems.map((r) => ({
        tenantId,
        locationId: order.locationId,
        productId: r.productId,
        actorId,
        orderId: order.id,
        delta: r.qty,
        reason: `Refund #${order.id.slice(0, 8)}: ${input.reason}`,
      })),
    );

    if (refundAmountCents > 0) {
      await tx.insert(refunds).values({
        tenantId,
        orderId: order.id,
        actorId,
        amountCents: refundAmountCents,
        method: input.method,
        reason: input.reason,
      });

      await tx.insert(payments).values({
        tenantId,
        orderId: order.id,
        shiftId: order.shiftId,
        method: input.method,
        amountCents: -refundAmountCents,
        tenderedCents: null,
        changeCents: 0,
        externalRef: `refund:${order.id}`,
      });
    }

    const full = await OrderService.getOrderById(tx, order.id);
    return full!;
  }
}
