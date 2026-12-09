import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../lib/auth.js";
import { runWithTenant } from "../middleware/tenant-context.js";
import { TenantService } from "../services/tenant.service.js";

const updateSettingsSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    currency: z.string().trim().length(3).toUpperCase().optional(),
    locale: z.string().trim().min(2).max(20).optional(),
    timezone: z.string().trim().min(1).max(60).optional(),
    taxRateBps: z.number().int().min(0).max(5000).optional(),
    taxInclusive: z.boolean().optional(),
    receiptHeader: z.string().trim().max(500).nullable().optional(),
    receiptFooter: z.string().trim().max(500).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

const createLocationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9_-]+$/),
  address: z.string().trim().max(300).nullable().optional(),
});

const locationIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const transferStockSchema = z.object({
  fromLocationId: z.string().uuid(),
  toLocationId: z.string().uuid(),
  productId: z.string().uuid(),
  quantity: z.number().int().min(1),
  reason: z.string().trim().min(1).max(200).optional(),
});

export async function tenantRoutes(app: FastifyInstance) {
  app.get(
    "/settings",
    { preHandler: [app.authenticate] },
    async (request) => {
      return TenantService.getSettings(request.user!.tenantId);
    },
  );

  app.patch(
    "/settings",
    { preHandler: [app.authenticate, requireRole("owner")] },
    async (request) => {
      const data = updateSettingsSchema.parse(request.body);
      const tenant = await TenantService.updateSettings(request.user!.tenantId, data);
      return { tenant };
    },
  );

  app.get(
    "/locations",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const data = await runWithTenant(request, reply, (tx) =>
        TenantService.listLocations(tx),
      );
      return { data: data ?? [] };
    },
  );

  app.post(
    "/locations",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const data = createLocationSchema.parse(request.body);
      const tenantId = request.user!.tenantId;
      const location = await runWithTenant(request, reply, (tx) =>
        TenantService.createLocation(tx, tenantId, data),
      );
      return reply.status(201).send(location);
    },
  );

  app.get(
    "/locations/:id/inventory",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const { id } = locationIdParamsSchema.parse(request.params);
      return runWithTenant(request, reply, (tx) =>
        TenantService.getLocationInventory(tx, id),
      );
    },
  );

  app.post(
    "/inventory/transfer",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const data = transferStockSchema.parse(request.body);
      const tenantId = request.user!.tenantId;
      const actorId = request.user!.userId;
      return runWithTenant(request, reply, (tx) =>
        TenantService.transferStock(tx, tenantId, actorId, data),
      );
    },
  );
}
