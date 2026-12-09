import {
  and,
  cashShifts,
  desc,
  type DbTransaction,
  eq,
  payments,
  sql,
} from "@pos/database";
import type { CashShift, UserRole } from "@pos/types";
import { ConflictError, ForbiddenError, NotFoundError } from "../lib/errors.js";
import { mapCashShift } from "../lib/mappers.js";
import { TenantService } from "./tenant.service.js";

export class ShiftService {
  static async openShift(
    tx: DbTransaction,
    tenantId: string,
    cashierId: string,
    input: { locationId?: string; openingFloatCents: number },
  ): Promise<CashShift> {
    const locationId =
      input.locationId ?? (await TenantService.getDefaultLocation(tx, tenantId)).id;

    const [existing] = await tx
      .select()
      .from(cashShifts)
      .where(
        and(
          eq(cashShifts.locationId, locationId),
          eq(cashShifts.cashierId, cashierId),
          eq(cashShifts.status, "open"),
        ),
      )
      .limit(1);

    if (existing) {
      throw new ConflictError("An open shift already exists for this cashier at this location");
    }

    const [shift] = await tx
      .insert(cashShifts)
      .values({
        tenantId,
        locationId,
        cashierId,
        status: "open",
        openingFloatCents: input.openingFloatCents,
      })
      .returning();

    if (!shift) throw new Error("Failed to open cash shift");
    return mapCashShift(shift);
  }

  static async getCurrentShift(
    tx: DbTransaction,
    tenantId: string,
    cashierId: string,
    locationId?: string,
  ): Promise<CashShift | null> {
    const locId =
      locationId ?? (await TenantService.getDefaultLocation(tx, tenantId)).id;

    const [shift] = await tx
      .select()
      .from(cashShifts)
      .where(
        and(
          eq(cashShifts.locationId, locId),
          eq(cashShifts.cashierId, cashierId),
          eq(cashShifts.status, "open"),
        ),
      )
      .limit(1);

    return shift ? mapCashShift(shift) : null;
  }

  static async listShifts(
    tx: DbTransaction,
    actorId: string,
    actorRole: UserRole,
    params: { limit: number; offset: number },
  ): Promise<{ data: CashShift[]; total: number }> {
    const whereClause =
      actorRole === "cashier" ? eq(cashShifts.cashierId, actorId) : undefined;

    const [rows, countRows] = await Promise.all([
      tx
        .select()
        .from(cashShifts)
        .where(whereClause)
        .orderBy(desc(cashShifts.openedAt))
        .limit(params.limit)
        .offset(params.offset),
      tx
        .select({ total: sql<number>`count(*)::int` })
        .from(cashShifts)
        .where(whereClause),
    ]);

    return {
      data: rows.map(mapCashShift),
      total: countRows[0]?.total ?? 0,
    };
  }

  static async closeShift(
    tx: DbTransaction,
    shiftId: string,
    actorId: string,
    actorRole: UserRole,
    input: { countedCashCents: number; notes?: string | null },
  ): Promise<CashShift> {
    const [shift] = await tx
      .select()
      .from(cashShifts)
      .where(eq(cashShifts.id, shiftId))
      .for("update")
      .limit(1);

    if (!shift) throw new NotFoundError("Shift not found");
    if (actorRole === "cashier" && shift.cashierId !== actorId) {
      throw new ForbiddenError("Cannot close another cashier's shift");
    }
    if (shift.status === "closed") {
      throw new ConflictError("Shift is already closed");
    }

    const [cashRow] = await tx
      .select({
        netCashCents: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int`,
      })
      .from(payments)
      .where(and(eq(payments.shiftId, shiftId), eq(payments.method, "cash")));

    const expectedCashCents = shift.openingFloatCents + (cashRow?.netCashCents ?? 0);
    const varianceCents = input.countedCashCents - expectedCashCents;

    const [closed] = await tx
      .update(cashShifts)
      .set({
        status: "closed",
        expectedCashCents,
        countedCashCents: input.countedCashCents,
        varianceCents,
        notes: input.notes ?? null,
        closedAt: new Date(),
      })
      .where(eq(cashShifts.id, shiftId))
      .returning();

    if (!closed) throw new Error("Failed to close shift");
    return mapCashShift(closed);
  }
}
