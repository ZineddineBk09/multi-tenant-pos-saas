import {
  and,
  asc,
  categories,
  db,
  type DbTransaction,
  eq,
  gte,
  ilike,
  inventoryLevels,
  inventoryMovements,
  isNull,
  or,
  products,
  sql,
  tenants,
} from "@pos/database";
import type { Category, Product } from "@pos/types";
import {
  BadRequestError,
  ConflictError,
  escapeLike,
  ForbiddenError,
  InsufficientStockError,
  NotFoundError,
} from "../lib/errors.js";
import { mapCategory, mapProduct } from "../lib/mappers.js";
import { getPlanLimits, TenantService } from "./tenant.service.js";

export class ProductService {
  static async listProducts(
    tx: DbTransaction,
    params: { q?: string; categoryId?: string; limit: number; offset: number },
  ): Promise<{ data: Product[]; total: number }> {
    const conditions = [isNull(products.archivedAt)];

    if (params.q) {
      const escaped = escapeLike(params.q);
      conditions.push(
        or(ilike(products.name, `%${escaped}%`), ilike(products.sku, `%${escaped}%`))!,
      );
    }
    if (params.categoryId) {
      conditions.push(eq(products.categoryId, params.categoryId));
    }

    const whereClause = and(...conditions);

    const [rows, countRows] = await Promise.all([
      tx
        .select({ product: products, category: categories })
        .from(products)
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .where(whereClause)
        .orderBy(asc(products.name))
        .limit(params.limit)
        .offset(params.offset),
      tx
        .select({ total: sql<number>`count(*)::int` })
        .from(products)
        .where(whereClause),
    ]);

    return {
      data: rows.map(({ product, category }) => mapProduct(product, category)),
      total: countRows[0]?.total ?? 0,
    };
  }

  static async searchProducts(tx: DbTransaction, q: string): Promise<Product[]> {
    const escaped = escapeLike(q);
    const rows = await tx
      .select({ product: products, category: categories })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(
        and(
          isNull(products.archivedAt),
          or(ilike(products.name, `%${escaped}%`), ilike(products.sku, `%${escaped}%`)),
        ),
      )
      .limit(20);

    return rows.map(({ product, category }) => mapProduct(product, category));
  }

  static async getProductById(tx: DbTransaction, id: string): Promise<Product | null> {
    const [row] = await tx
      .select({ product: products, category: categories })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(and(eq(products.id, id), isNull(products.archivedAt)))
      .limit(1);

    return row ? mapProduct(row.product, row.category) : null;
  }

  static async createProduct(
    tx: DbTransaction,
    tenantId: string,
    actorId: string,
    data: {
      name: string;
      sku: string;
      price: string;
      stockQty: number;
      lowStockThreshold: number;
      categoryId?: string | null;
      locationId?: string;
    },
  ): Promise<Product> {
    const [tenant] = await db
      .select({ plan: tenants.plan })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw new NotFoundError("Tenant not found");

    const limits = getPlanLimits(tenant.plan);
    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(products)
      .where(isNull(products.archivedAt));

    if ((countRow?.count ?? 0) >= limits.maxProducts) {
      throw new ForbiddenError(
        `Plan "${tenant.plan}" allows at most ${limits.maxProducts} active products.`,
      );
    }

    if (data.categoryId) {
      const [cat] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, data.categoryId))
        .limit(1);
      if (!cat) throw new BadRequestError("Invalid categoryId");
    }

    const [product] = await tx
      .insert(products)
      .values({
        tenantId,
        name: data.name,
        sku: data.sku,
        price: data.price,
        stockQty: data.stockQty,
        lowStockThreshold: data.lowStockThreshold,
        categoryId: data.categoryId ?? null,
      })
      .returning();

    if (!product) throw new Error("Failed to create product");

    const locationId =
      data.locationId ?? (await TenantService.getDefaultLocation(tx, tenantId)).id;

    await tx.insert(inventoryLevels).values({
      tenantId,
      locationId,
      productId: product.id,
      stockQty: data.stockQty,
    });

    if (data.stockQty > 0) {
      await tx.insert(inventoryMovements).values({
        tenantId,
        locationId,
        productId: product.id,
        actorId,
        delta: data.stockQty,
        reason: "Initial stock",
      });
    }

    return mapProduct(product);
  }

  static async updateProduct(
    tx: DbTransaction,
    id: string,
    data: {
      name?: string;
      sku?: string;
      price?: string;
      lowStockThreshold?: number;
      categoryId?: string | null;
    },
  ): Promise<Product> {
    if (data.categoryId) {
      const [cat] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, data.categoryId))
        .limit(1);
      if (!cat) throw new BadRequestError("Invalid categoryId");
    }

    const [product] = await tx
      .update(products)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(products.id, id), isNull(products.archivedAt)))
      .returning();

    if (!product) throw new NotFoundError("Product not found");
    return mapProduct(product);
  }

  static async deleteProduct(tx: DbTransaction, id: string): Promise<void> {
    const now = new Date();
    const [archived] = await tx
      .update(products)
      .set({ archivedAt: now, updatedAt: now })
      .where(and(eq(products.id, id), isNull(products.archivedAt)))
      .returning({ id: products.id });

    if (!archived) throw new NotFoundError("Product not found");
  }

  static async listCategories(tx: DbTransaction): Promise<Category[]> {
    const rows = await tx.select().from(categories).orderBy(asc(categories.name));
    return rows.map(mapCategory);
  }

  static async createCategory(
    tx: DbTransaction,
    tenantId: string,
    name: string,
  ): Promise<Category> {
    const [category] = await tx
      .insert(categories)
      .values({ tenantId, name })
      .returning();

    if (!category) throw new ConflictError("Failed to create category");
    return mapCategory(category);
  }

  static async adjustStock(
    tx: DbTransaction,
    tenantId: string,
    actorId: string,
    input: { productId: string; delta: number; reason: string; locationId?: string },
  ): Promise<Product> {
    const locationId =
      input.locationId ?? (await TenantService.getDefaultLocation(tx, tenantId)).id;

    const [updated] = await tx
      .update(products)
      .set({
        stockQty: sql`${products.stockQty} + ${input.delta}`,
        updatedAt: new Date(),
      })
      .where(
        input.delta < 0
          ? and(
              eq(products.id, input.productId),
              isNull(products.archivedAt),
              gte(products.stockQty, -input.delta),
            )
          : and(eq(products.id, input.productId), isNull(products.archivedAt)),
      )
      .returning();

    if (!updated) {
      const [existing] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.id, input.productId), isNull(products.archivedAt)))
        .limit(1);
      if (!existing) throw new NotFoundError("Product not found");
      throw new InsufficientStockError("Insufficient stock");
    }

    await tx
      .insert(inventoryLevels)
      .values({
        tenantId,
        locationId,
        productId: input.productId,
        stockQty: Math.max(0, updated.stockQty),
      })
      .onConflictDoUpdate({
        target: [
          inventoryLevels.tenantId,
          inventoryLevels.locationId,
          inventoryLevels.productId,
        ],
        set: {
          stockQty: sql`GREATEST(0, ${inventoryLevels.stockQty} + ${input.delta})`,
          updatedAt: new Date(),
        },
      });

    await tx.insert(inventoryMovements).values({
      tenantId,
      locationId,
      productId: input.productId,
      actorId,
      delta: input.delta,
      reason: input.reason,
    });

    return mapProduct(updated);
  }

  static async exportProductsCsv(tx: DbTransaction): Promise<string> {
    const rows = await tx
      .select({ product: products, category: categories })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(isNull(products.archivedAt))
      .orderBy(asc(products.sku));

    const escapeCsv = (val: string | number | null | undefined) => {
      const str = String(val ?? "");
      const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };

    const header = "sku,name,price,stockQty,lowStockThreshold,category";
    const lines = rows.map(({ product, category }) =>
      [
        escapeCsv(product.sku),
        escapeCsv(product.name),
        escapeCsv(product.price),
        escapeCsv(product.stockQty),
        escapeCsv(product.lowStockThreshold),
        escapeCsv(category?.name ?? ""),
      ].join(","),
    );

    return [header, ...lines].join("\n");
  }

  static async importProducts(
    tx: DbTransaction,
    tenantId: string,
    actorId: string,
    rows: Array<{
      sku: string;
      name: string;
      price: string;
      stockQty: number;
      lowStockThreshold: number;
      categoryName?: string | null;
    }>,
  ): Promise<{ created: number; updated: number }> {
    const [tenant] = await db
      .select({ plan: tenants.plan })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw new NotFoundError("Tenant not found");

    const limits = getPlanLimits(tenant.plan);
    const defaultLoc = await TenantService.getDefaultLocation(tx, tenantId);

    const existingCategories = await tx.select().from(categories);
    const catMap = new Map(existingCategories.map((c) => [c.name.toLowerCase(), c.id]));

    const existingProducts = await tx
      .select()
      .from(products)
      .where(isNull(products.archivedAt));
    const skuMap = new Map(existingProducts.map((p) => [p.sku.toLowerCase(), p]));

    let activeCount = existingProducts.length;
    let created = 0;
    let updated = 0;

    for (const row of rows) {
      let categoryId: string | null = null;
      if (row.categoryName && row.categoryName.trim()) {
        const catKey = row.categoryName.trim().toLowerCase();
        const existingCatId = catMap.get(catKey);
        if (existingCatId) {
          categoryId = existingCatId;
        } else {
          const [newCat] = await tx
            .insert(categories)
            .values({ tenantId, name: row.categoryName.trim() })
            .returning();
          if (newCat) {
            catMap.set(catKey, newCat.id);
            categoryId = newCat.id;
          }
        }
      }

      const existing = skuMap.get(row.sku.toLowerCase());
      if (existing) {
        const delta = row.stockQty - existing.stockQty;
        await tx
          .update(products)
          .set({
            name: row.name,
            price: row.price,
            stockQty: row.stockQty,
            lowStockThreshold: row.lowStockThreshold,
            categoryId,
            updatedAt: new Date(),
          })
          .where(eq(products.id, existing.id));

        if (delta !== 0) {
          await tx
            .insert(inventoryLevels)
            .values({
              tenantId,
              locationId: defaultLoc.id,
              productId: existing.id,
              stockQty: row.stockQty,
            })
            .onConflictDoUpdate({
              target: [
                inventoryLevels.tenantId,
                inventoryLevels.locationId,
                inventoryLevels.productId,
              ],
              set: { stockQty: row.stockQty, updatedAt: new Date() },
            });

          await tx.insert(inventoryMovements).values({
            tenantId,
            locationId: defaultLoc.id,
            productId: existing.id,
            actorId,
            delta,
            reason: "CSV import sync",
          });
        }
        updated += 1;
      } else {
        if (activeCount >= limits.maxProducts) {
          throw new ForbiddenError(
            `Plan "${tenant.plan}" allows at most ${limits.maxProducts} active products.`,
          );
        }
        const [prod] = await tx
          .insert(products)
          .values({
            tenantId,
            name: row.name,
            sku: row.sku,
            price: row.price,
            stockQty: row.stockQty,
            lowStockThreshold: row.lowStockThreshold,
            categoryId,
          })
          .returning();

        if (prod) {
          skuMap.set(row.sku.toLowerCase(), prod);
          activeCount += 1;
          await tx.insert(inventoryLevels).values({
            tenantId,
            locationId: defaultLoc.id,
            productId: prod.id,
            stockQty: row.stockQty,
          });
          if (row.stockQty > 0) {
            await tx.insert(inventoryMovements).values({
              tenantId,
              locationId: defaultLoc.id,
              productId: prod.id,
              actorId,
              delta: row.stockQty,
              reason: "CSV import",
            });
          }
          created += 1;
        }
      }
    }

    return { created, updated };
  }
}
