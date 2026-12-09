import {
  and,
  asc,
  db,
  type DbTransaction,
  eq,
  gte,
  inventoryLevels,
  inventoryMovements,
  locations,
  products,
  sql,
  tenants,
} from "@pos/database";
import { type Location, PLAN_LIMITS, type PlanLimits, type Tenant } from "@pos/types";
import { BadRequestError, ForbiddenError, InsufficientStockError, NotFoundError } from "../lib/errors.js";
import { mapLocation, mapTenant } from "../lib/mappers.js";

export function getPlanLimits(plan: string): PlanLimits {
  return PLAN_LIMITS[plan] ?? PLAN_LIMITS.starter!;
}

export class TenantService {
  static async getSettings(tenantId: string): Promise<{ tenant: Tenant; limits: PlanLimits }> {
    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw new NotFoundError("Tenant not found");
    return { tenant: mapTenant(tenant), limits: getPlanLimits(tenant.plan) };
  }

  static async updateSettings(
    tenantId: string,
    data: {
      name?: string;
      currency?: string;
      locale?: string;
      timezone?: string;
      taxRateBps?: number;
      taxInclusive?: boolean;
      receiptHeader?: string | null;
      receiptFooter?: string | null;
    },
  ): Promise<Tenant> {
    const [updated] = await db
      .update(tenants)
      .set(data)
      .where(eq(tenants.id, tenantId))
      .returning();
    if (!updated) throw new NotFoundError("Tenant not found");
    return mapTenant(updated);
  }

  static async getDefaultLocation(tx: DbTransaction, tenantId: string): Promise<Location> {
    const [existing] = await tx
      .select()
      .from(locations)
      .where(and(eq(locations.tenantId, tenantId), eq(locations.isDefault, true)))
      .limit(1);

    if (existing) return mapLocation(existing);

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`);

    const [afterLock] = await tx
      .select()
      .from(locations)
      .where(and(eq(locations.tenantId, tenantId), eq(locations.isDefault, true)))
      .limit(1);

    if (afterLock) return mapLocation(afterLock);

    const [created] = await tx
      .insert(locations)
      .values({
        tenantId,
        name: "Main Store",
        code: "MAIN",
        isDefault: true,
      })
      .returning();

    if (!created) throw new Error("Failed to initialize default location");
    return mapLocation(created);
  }

  static async listLocations(tx: DbTransaction): Promise<Location[]> {
    const rows = await tx.select().from(locations).orderBy(asc(locations.createdAt));
    return rows.map(mapLocation);
  }

  static async createLocation(
    tx: DbTransaction,
    tenantId: string,
    data: { name: string; code: string; address?: string | null },
  ): Promise<Location> {
    const [tenant] = await db
      .select({ plan: tenants.plan })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw new NotFoundError("Tenant not found");

    const limits = getPlanLimits(tenant.plan);
    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(locations);

    if ((countRow?.count ?? 0) >= limits.maxLocations) {
      throw new ForbiddenError(
        `Plan "${tenant.plan}" allows at most ${limits.maxLocations} location(s). Upgrade to add more.`,
      );
    }

    const [loc] = await tx
      .insert(locations)
      .values({
        tenantId,
        name: data.name,
        code: data.code.toUpperCase(),
        address: data.address ?? null,
        isDefault: false,
      })
      .returning();

    if (!loc) throw new Error("Failed to create location");
    return mapLocation(loc);
  }

  static async getLocationInventory(tx: DbTransaction, locationId: string) {
    const [loc] = await tx
      .select()
      .from(locations)
      .where(eq(locations.id, locationId))
      .limit(1);
    if (!loc) throw new NotFoundError("Location not found");

    const rows = await tx
      .select({
        productId: products.id,
        name: products.name,
        sku: products.sku,
        stockQty: sql<number>`coalesce(${inventoryLevels.stockQty}, 0)::int`,
        lowStockThreshold: products.lowStockThreshold,
      })
      .from(products)
      .leftJoin(
        inventoryLevels,
        and(
          eq(inventoryLevels.productId, products.id),
          eq(inventoryLevels.locationId, locationId),
        ),
      )
      .orderBy(asc(products.name));

    return { location: mapLocation(loc), items: rows };
  }

  static async transferStock(
    tx: DbTransaction,
    tenantId: string,
    actorId: string,
    input: {
      fromLocationId: string;
      toLocationId: string;
      productId: string;
      quantity: number;
      reason?: string;
    },
  ): Promise<{ fromStockQty: number; toStockQty: number }> {
    if (input.fromLocationId === input.toLocationId) {
      throw new BadRequestError("Source and destination locations must differ");
    }

    const [fromLoc] = await tx
      .select({ id: locations.id, code: locations.code })
      .from(locations)
      .where(eq(locations.id, input.fromLocationId))
      .limit(1);
    const [toLoc] = await tx
      .select({ id: locations.id, code: locations.code })
      .from(locations)
      .where(eq(locations.id, input.toLocationId))
      .limit(1);

    if (!fromLoc || !toLoc) {
      throw new NotFoundError("Location not found");
    }

    const [debited] = await tx
      .update(inventoryLevels)
      .set({
        stockQty: sql`${inventoryLevels.stockQty} - ${input.quantity}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryLevels.locationId, input.fromLocationId),
          eq(inventoryLevels.productId, input.productId),
          gte(inventoryLevels.stockQty, input.quantity),
        ),
      )
      .returning();

    if (!debited) {
      throw new InsufficientStockError("Insufficient stock at source location");
    }

    const [credited] = await tx
      .insert(inventoryLevels)
      .values({
        tenantId,
        locationId: input.toLocationId,
        productId: input.productId,
        stockQty: input.quantity,
      })
      .onConflictDoUpdate({
        target: [
          inventoryLevels.tenantId,
          inventoryLevels.locationId,
          inventoryLevels.productId,
        ],
        set: {
          stockQty: sql`${inventoryLevels.stockQty} + ${input.quantity}`,
          updatedAt: new Date(),
        },
      })
      .returning();

    const reasonText = input.reason ?? `Transfer ${fromLoc.code} -> ${toLoc.code}`;
    await tx.insert(inventoryMovements).values([
      {
        tenantId,
        locationId: input.fromLocationId,
        productId: input.productId,
        actorId,
        delta: -input.quantity,
        reason: reasonText,
      },
      {
        tenantId,
        locationId: input.toLocationId,
        productId: input.productId,
        actorId,
        delta: input.quantity,
        reason: reasonText,
      },
    ]);

    return {
      fromStockQty: debited.stockQty,
      toStockQty: credited?.stockQty ?? input.quantity,
    };
  }
}
