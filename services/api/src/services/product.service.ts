import {
  and,
  asc,
  categories,
  type DbTransaction,
  eq,
  gte,
  ilike,
  inventoryMovements,
  or,
  products,
  sql,
} from "@pos/database";
import type { Category, Product } from "@pos/types";
import { BadRequestError, ConflictError, escapeLike, InsufficientStockError, NotFoundError } from "../lib/errors.js";
import { mapCategory, mapProduct } from "../lib/mappers.js";

export class ProductService {
  static async listProducts(
    tx: DbTransaction,
    params: { q?: string; categoryId?: string; limit: number; offset: number },
  ): Promise<{ data: Product[]; total: number }> {
    const conditions = [];

    if (params.q) {
      const escaped = escapeLike(params.q);
      conditions.push(
        or(ilike(products.name, `%${escaped}%`), ilike(products.sku, `%${escaped}%`)),
      );
    }
    if (params.categoryId) {
      conditions.push(eq(products.categoryId, params.categoryId));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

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
        or(ilike(products.name, `%${escaped}%`), ilike(products.sku, `%${escaped}%`)),
      )
      .limit(20);

    return rows.map(({ product, category }) => mapProduct(product, category));
  }

  static async getProductById(tx: DbTransaction, id: string): Promise<Product | null> {
    const [row] = await tx
      .select({ product: products, category: categories })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(eq(products.id, id))
      .limit(1);

    return row ? mapProduct(row.product, row.category) : null;
  }

  static async createProduct(
    tx: DbTransaction,
    tenantId: string,
    data: {
      name: string;
      sku: string;
      price: string;
      stockQty: number;
      lowStockThreshold: number;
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
      .where(eq(products.id, id))
      .returning();

    if (!product) throw new NotFoundError("Product not found");
    return mapProduct(product);
  }

  static async deleteProduct(tx: DbTransaction, id: string): Promise<void> {
    const [deleted] = await tx
      .delete(products)
      .where(eq(products.id, id))
      .returning({ id: products.id });

    if (!deleted) throw new NotFoundError("Product not found");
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
    input: { productId: string; delta: number; reason: string },
  ): Promise<Product> {
    const [updated] = await tx
      .update(products)
      .set({
        stockQty: sql`${products.stockQty} + ${input.delta}`,
        updatedAt: new Date(),
      })
      .where(
        input.delta < 0
          ? and(eq(products.id, input.productId), gte(products.stockQty, -input.delta))
          : eq(products.id, input.productId),
      )
      .returning();

    if (!updated) {
      const [existing] = await tx
        .select({ id: products.id })
        .from(products)
        .where(eq(products.id, input.productId))
        .limit(1);
      if (!existing) throw new NotFoundError("Product not found");
      throw new InsufficientStockError("Insufficient stock");
    }

    await tx.insert(inventoryMovements).values({
      tenantId,
      productId: input.productId,
      delta: input.delta,
      reason: input.reason,
    });

    return mapProduct(updated);
  }
}
