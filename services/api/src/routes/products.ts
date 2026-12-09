import type { FastifyInstance } from "fastify";
import { and, asc, categories, eq, gte, ilike, inventoryMovements, or, products, sql } from "@pos/database";
import { z } from "zod";
import { requireRole } from "../lib/auth.js";
import { BadRequestError, escapeLike } from "../lib/errors.js";
import { mapCategory, mapProduct } from "../lib/mappers.js";
import { runWithTenant } from "../middleware/tenant-context.js";

const productIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const listProductsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  categoryId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const searchProductsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
});

const createProductSchema = z.object({
  name: z.string().trim().min(1).max(200),
  sku: z.string().trim().min(1).max(100),
  price: z.string().regex(/^\d+(\.\d{1,2})?$/),
  stockQty: z.number().int().min(0).default(0),
  lowStockThreshold: z.number().int().min(0).default(5),
  categoryId: z.string().uuid().nullable().optional(),
});

const updateProductSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    sku: z.string().trim().min(1).max(100).optional(),
    price: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
    lowStockThreshold: z.number().int().min(0).optional(),
    categoryId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
});

const adjustStockSchema = z.object({
  productId: z.string().uuid(),
  delta: z.number().int().refine((d) => d !== 0, "Delta cannot be zero"),
  reason: z.string().trim().min(1).max(200),
});

export async function productRoutes(app: FastifyInstance) {
  app.get(
    "/products",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const parsedQuery = listProductsQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.status(400).send({ error: "Invalid query", details: parsedQuery.error.flatten() });
      }
      const { q, categoryId, limit, offset } = parsedQuery.data;

      const result = await runWithTenant(request, reply, async (tx) => {
        const conditions = [];

        if (q) {
          const escaped = escapeLike(q);
          conditions.push(
            or(ilike(products.name, `%${escaped}%`), ilike(products.sku, `%${escaped}%`)),
          );
        }
        if (categoryId) {
          conditions.push(eq(products.categoryId, categoryId));
        }

        const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

        const [rows, countRows] = await Promise.all([
          tx
            .select({ product: products, category: categories })
            .from(products)
            .leftJoin(categories, eq(products.categoryId, categories.id))
            .where(whereClause)
            .orderBy(asc(products.name))
            .limit(limit)
            .offset(offset),
          tx
            .select({ total: sql<number>`count(*)::int` })
            .from(products)
            .where(whereClause),
        ]);

        return {
          data: rows.map(({ product, category }) => mapProduct(product, category)),
          total: countRows[0]?.total ?? 0,
        };
      });

      return {
        data: result?.data ?? [],
        total: result?.total ?? 0,
        limit,
        offset,
      };
    },
  );

  app.get(
    "/products/search",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const parsedQuery = searchProductsQuerySchema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.status(400).send({ error: "Invalid query", details: parsedQuery.error.flatten() });
      }
      const { q } = parsedQuery.data;
      if (!q) return { data: [] };

      const escaped = escapeLike(q);
      const result = await runWithTenant(request, reply, async (tx) => {
        const rows = await tx
          .select({ product: products, category: categories })
          .from(products)
          .leftJoin(categories, eq(products.categoryId, categories.id))
          .where(
            or(ilike(products.name, `%${escaped}%`), ilike(products.sku, `%${escaped}%`)),
          )
          .limit(20);

        return rows.map(({ product, category }) => mapProduct(product, category));
      });

      return { data: result ?? [] };
    },
  );

  app.get(
    "/products/:id",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const parsedParams = productIdParamsSchema.safeParse(request.params);
      if (!parsedParams.success) {
        return reply.status(400).send({ error: "Invalid product ID" });
      }
      const { id } = parsedParams.data;

      const result = await runWithTenant(request, reply, async (tx) => {
        const [row] = await tx
          .select({ product: products, category: categories })
          .from(products)
          .leftJoin(categories, eq(products.categoryId, categories.id))
          .where(eq(products.id, id))
          .limit(1);

        return row ? mapProduct(row.product, row.category) : null;
      });

      if (!result) return reply.status(404).send({ error: "Product not found" });
      return result;
    },
  );

  app.post(
    "/products",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const parsed = createProductSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid request", details: parsed.error.flatten() });
      }

      const tenantId = request.user!.tenantId;
      const data = parsed.data;

      const result = await runWithTenant(request, reply, async (tx) => {
        if (data.categoryId) {
          const [cat] = await tx
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.id, data.categoryId))
            .limit(1);
          if (!cat) {
            throw new BadRequestError("Invalid categoryId");
          }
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

        return product ? mapProduct(product) : null;
      });

      return reply.status(201).send(result);
    },
  );

  app.patch(
    "/products/:id",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const parsedParams = productIdParamsSchema.safeParse(request.params);
      if (!parsedParams.success) {
        return reply.status(400).send({ error: "Invalid product ID" });
      }
      const { id } = parsedParams.data;
      const parsed = updateProductSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid request", details: parsed.error.flatten() });
      }

      const result = await runWithTenant(request, reply, async (tx) => {
        if (parsed.data.categoryId) {
          const [cat] = await tx
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.id, parsed.data.categoryId))
            .limit(1);
          if (!cat) {
            throw new BadRequestError("Invalid categoryId");
          }
        }

        const [product] = await tx
          .update(products)
          .set({ ...parsed.data, updatedAt: new Date() })
          .where(eq(products.id, id))
          .returning();

        return product ? mapProduct(product) : null;
      });

      if (!result) return reply.status(404).send({ error: "Product not found" });
      return result;
    },
  );

  app.delete(
    "/products/:id",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const parsedParams = productIdParamsSchema.safeParse(request.params);
      if (!parsedParams.success) {
        return reply.status(400).send({ error: "Invalid product ID" });
      }
      const { id } = parsedParams.data;

      const result = await runWithTenant(request, reply, async (tx) => {
        const [product] = await tx
          .delete(products)
          .where(eq(products.id, id))
          .returning();

        return product;
      });

      if (!result) return reply.status(404).send({ error: "Product not found" });
      return { success: true };
    },
  );

  app.get(
    "/categories",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const result = await runWithTenant(request, reply, async (tx) => {
        const rows = await tx.select().from(categories);
        return rows.map(mapCategory);
      });

      return { data: result ?? [] };
    },
  );

  app.post(
    "/categories",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const parsed = createCategorySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid request", details: parsed.error.flatten() });
      }

      const tenantId = request.user!.tenantId;

      const result = await runWithTenant(request, reply, async (tx) => {
        const [category] = await tx
          .insert(categories)
          .values({ tenantId, name: parsed.data.name })
          .returning();

        return category ? mapCategory(category) : null;
      });

      return reply.status(201).send(result);
    },
  );

  app.post(
    "/inventory/adjust",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const parsed = adjustStockSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid request", details: parsed.error.flatten() });
      }

      const tenantId = request.user!.tenantId;
      const { productId, delta, reason } = parsed.data;

      const result = await runWithTenant(request, reply, async (tx) => {
        const [updated] = await tx
          .update(products)
          .set({
            stockQty: sql`${products.stockQty} + ${delta}`,
            updatedAt: new Date(),
          })
          .where(
            delta < 0
              ? and(eq(products.id, productId), gte(products.stockQty, -delta))
              : eq(products.id, productId),
          )
          .returning();

        if (!updated) {
          const [existing] = await tx
            .select({ id: products.id })
            .from(products)
            .where(eq(products.id, productId))
            .limit(1);
          if (!existing) return { status: "not_found" as const };
          return { status: "insufficient_stock" as const };
        }

        await tx.insert(inventoryMovements).values({
          tenantId,
          productId,
          delta,
          reason,
        });

        return { status: "ok" as const, product: mapProduct(updated) };
      });

      if (!result || result.status === "not_found") {
        if (reply.sent) return;
        return reply.status(404).send({ error: "Product not found" });
      }
      if (result.status === "insufficient_stock") {
        return reply.status(409).send({ error: "Insufficient stock" });
      }

      return result.product;
    },
  );
}
