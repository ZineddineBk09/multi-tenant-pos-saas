import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireRole } from "../lib/auth.js";
import { runWithTenant } from "../middleware/tenant-context.js";
import { UserService } from "../services/user.service.js";

const createUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  role: z.enum(["owner", "manager", "cashier"]).default("cashier"),
  pin: z
    .string()
    .regex(/^\d{4,6}$/)
    .optional(),
});

const userIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const updateUserSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    role: z.enum(["owner", "manager", "cashier"]).optional(),
    isActive: z.boolean().optional(),
    pin: z
      .string()
      .regex(/^\d{4,6}$/)
      .nullable()
      .optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, "At least one field must be provided");

export async function userRoutes(app: FastifyInstance) {
  app.get(
    "/users",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const data = await runWithTenant(request, reply, (tx) =>
        UserService.listUsers(tx),
      );
      return { data: data ?? [] };
    },
  );

  app.post(
    "/users",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const body = createUserSchema.parse(request.body);
      const created = await runWithTenant(request, reply, (tx) =>
        UserService.createUser(tx, request.user!.tenantId, request.user!.role, body),
      );
      return reply.status(201).send(created);
    },
  );

  app.patch(
    "/users/:id",
    { preHandler: [app.authenticate, requireRole("owner", "manager")] },
    async (request, reply) => {
      const { id } = userIdParamsSchema.parse(request.params);
      const body = updateUserSchema.parse(request.body);
      return runWithTenant(request, reply, (tx) =>
        UserService.updateUser(tx, request.user!.userId, request.user!.role, id, body),
      );
    },
  );
}
