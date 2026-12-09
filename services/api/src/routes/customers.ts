import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../lib/auth.js";
import { runWithTenant } from "../middleware/tenant-context.js";
import { CustomerService } from "../services/customer.service.js";

const listCustomersQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const customerIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const createCustomerSchema = z.object({
  name: z.string().trim().min(1).max(150),
  email: z.string().trim().email().nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  taxExempt: z.boolean().default(false),
});

const updateCustomerSchema = z
  .object({
    name: z.string().trim().min(1).max(150).optional(),
    email: z.string().trim().email().nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    taxExempt: z.boolean().optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, "At least one field must be provided");

export async function customerRoutes(app: FastifyInstance) {
  app.get(
    "/customers",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const query = listCustomersQuerySchema.parse(request.query);
      const result = await runWithTenant(request, reply, (tx) =>
        CustomerService.listCustomers(tx, query),
      );
      return {
        data: result?.data ?? [],
        total: result?.total ?? 0,
        limit: query.limit,
        offset: query.offset,
      };
    },
  );

  app.post(
    "/customers",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const data = createCustomerSchema.parse(request.body);
      const customer = await runWithTenant(request, reply, (tx) =>
        CustomerService.createCustomer(tx, request.user!.tenantId, data),
      );
      return reply.status(201).send(customer);
    },
  );

  app.patch(
    "/customers/:id",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { id } = customerIdParamsSchema.parse(request.params);
      const data = updateCustomerSchema.parse(request.body);
      return runWithTenant(request, reply, (tx) =>
        CustomerService.updateCustomer(tx, id, data),
      );
    },
  );

  app.delete(
    "/customers/:id",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { id } = customerIdParamsSchema.parse(request.params);
      await runWithTenant(request, reply, (tx) =>
        CustomerService.deleteCustomer(tx, id),
      );
      return { success: true };
    },
  );
}
