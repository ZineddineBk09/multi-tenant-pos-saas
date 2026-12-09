import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { runWithTenant } from "../middleware/tenant-context.js";
import { ShiftService } from "../services/shift.service.js";

const openShiftSchema = z.object({
  locationId: z.string().uuid().optional(),
  openingFloatCents: z.number().int().min(0).default(0),
});

const currentShiftQuerySchema = z.object({
  locationId: z.string().uuid().optional(),
});

const listShiftsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const shiftIdParamsSchema = z.object({
  id: z.string().uuid(),
});

const closeShiftSchema = z.object({
  countedCashCents: z.number().int().min(0),
  notes: z.string().trim().max(500).nullable().optional(),
});

export async function shiftRoutes(app: FastifyInstance) {
  app.post(
    "/shifts/open",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const body = openShiftSchema.parse(request.body ?? {});
      const shift = await runWithTenant(request, reply, (tx) =>
        ShiftService.openShift(tx, request.user!.tenantId, request.user!.userId, body),
      );
      return reply.status(201).send(shift);
    },
  );

  app.get(
    "/shifts/current",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const { locationId } = currentShiftQuerySchema.parse(request.query);
      const shift = await runWithTenant(request, reply, (tx) =>
        ShiftService.getCurrentShift(
          tx,
          request.user!.tenantId,
          request.user!.userId,
          locationId,
        ),
      );
      return { shift: shift ?? null };
    },
  );

  app.get(
    "/shifts",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const query = listShiftsQuerySchema.parse(request.query);
      const result = await runWithTenant(request, reply, (tx) =>
        ShiftService.listShifts(tx, request.user!.userId, request.user!.role, query),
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
    "/shifts/:id/close",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const { id } = shiftIdParamsSchema.parse(request.params);
      const body = closeShiftSchema.parse(request.body);
      return runWithTenant(request, reply, (tx) =>
        ShiftService.closeShift(
          tx,
          id,
          request.user!.userId,
          request.user!.role,
          body,
        ),
      );
    },
  );
}
