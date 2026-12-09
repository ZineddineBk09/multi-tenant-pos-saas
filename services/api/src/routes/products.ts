import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../lib/auth.js";
import { runWithTenant } from "../middleware/tenant-context.js";
import { ProductService } from "../services/product.service.js";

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
  locationId: z.string().uuid().optional(),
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
  locationId: z.string().uuid().optional(),
  delta: z.number().int().refine((d) => d !== 0, "Delta cannot be zero"),
  reason: z.string().trim().min(1).max(200),
});

const importProductsSchema = z.object({
  rows: z
    .array(
      z.object({
        sku: z.string().trim().min(1).max(100),
        name: z.string().trim().min(1).max(200),
        price: z.string().regex(/^\d+(\.\d{1,2})?$/),
        stockQty: z.number().int().min(0).default(0),
        lowStockThreshold: z.number().int().min(0).default(5),
        categoryName: z.string().trim().max(100).nullable().optional(),
      }),
    )
    .min(1)
    .max(500),
});

export async function productRoutes(app: FastifyInstance) {
  app.get(
    "/products",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const query = listProductsQuerySchema.parse(request.query);
      const result = await runWithTenant(request, reply, (tx) =>
        ProductService.listProducts(tx, query),
      );
      return {
        data: result?.data ?? [],
        total: result?.total ?? 0,
        limit: query.limit,
        offset: query.offset,
      };
    },
  );

  app.get(
    "/products/search",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const { q } = searchProductsQuerySchema.parse(request.query);
      if (!q) return { data: [] };

      const result = await runWithTenant(request, reply, (tx) =>
        ProductService.searchProducts(tx, q),
      );
      return { data: result ?? [] };
    },
  );

  app.get(
    "/products/export.csv",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const csv = await runWithTenant(request, reply, (tx) =>
        ProductService.exportProductsCsv(tx),
      );
      if (csv === undefined) return;
      return reply
        .header("Content-Type", "text/csv; charset=utf-8")
        .header("Content-Disposition", 'attachment; filename="products.csv"')
        .send(csv);
    },
  );

  app.post(
    "/products/import",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { rows } = importProductsSchema.parse(request.body);
      return runWithTenant(request, reply, (tx) =>
        ProductService.importProducts(
          tx,
          request.user!.tenantId,
          request.user!.userId,
          rows,
        ),
      );
    },
  );

  app.get(
    "/products/:id",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const { id } = productIdParamsSchema.parse(request.params);
      const result = await runWithTenant(request, reply, (tx) =>
        ProductService.getProductById(tx, id),
      );

      if (!result) {
        if (reply.sent) return;
        return reply.status(404).send({ error: "Product not found" });
      }
      return result;
    },
  );

  app.post(
    "/products",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const data = createProductSchema.parse(request.body);
      const tenantId = request.user!.tenantId;
      const actorId = request.user!.userId;

      const result = await runWithTenant(request, reply, (tx) =>
        ProductService.createProduct(tx, tenantId, actorId, data),
      );
      return reply.status(201).send(result);
    },
  );

  app.patch(
    "/products/:id",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { id } = productIdParamsSchema.parse(request.params);
      const data = updateProductSchema.parse(request.body);

      const result = await runWithTenant(request, reply, (tx) =>
        ProductService.updateProduct(tx, id, data),
      );
      return result;
    },
  );

  app.delete(
    "/products/:id",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { id } = productIdParamsSchema.parse(request.params);
      await runWithTenant(request, reply, (tx) =>
        ProductService.deleteProduct(tx, id),
      );
      return { success: true };
    },
  );

  app.get(
    "/categories",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const result = await runWithTenant(request, reply, (tx) =>
        ProductService.listCategories(tx),
      );
      return { data: result ?? [] };
    },
  );

  app.post(
    "/categories",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { name } = createCategorySchema.parse(request.body);
      const tenantId = request.user!.tenantId;

      const result = await runWithTenant(request, reply, (tx) =>
        ProductService.createCategory(tx, tenantId, name),
      );
      return reply.status(201).send(result);
    },
  );

  app.post(
    "/inventory/adjust",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const data = adjustStockSchema.parse(request.body);
      const tenantId = request.user!.tenantId;
      const actorId = request.user!.userId;

      const result = await runWithTenant(request, reply, (tx) =>
        ProductService.adjustStock(tx, tenantId, actorId, data),
      );
      return result;
    },
  );
}
