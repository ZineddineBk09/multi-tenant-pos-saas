import bcrypt from "bcryptjs";
import {
  asc,
  db,
  type DbTransaction,
  eq,
  sql,
  tenants,
  users,
} from "@pos/database";
import type { User, UserRole } from "@pos/types";
import { ForbiddenError, NotFoundError } from "../lib/errors.js";
import { mapUser } from "../lib/mappers.js";
import { getPlanLimits } from "./tenant.service.js";

export class UserService {
  static async listUsers(tx: DbTransaction): Promise<User[]> {
    const rows = await tx.select().from(users).orderBy(asc(users.createdAt));
    return rows.map(mapUser);
  }

  static async createUser(
    tx: DbTransaction,
    tenantId: string,
    actorRole: UserRole,
    input: {
      name: string;
      email: string;
      password: string;
      role: UserRole;
      pin?: string;
    },
  ): Promise<User> {
    if (input.role === "owner" && actorRole !== "owner") {
      throw new ForbiddenError("Only owners can create another owner account");
    }

    const [tenant] = await db
      .select({ plan: tenants.plan })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw new NotFoundError("Tenant not found");

    const limits = getPlanLimits(tenant.plan);
    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(eq(users.isActive, true));

    if ((countRow?.count ?? 0) >= limits.maxUsers) {
      throw new ForbiddenError(
        `Plan "${tenant.plan}" allows at most ${limits.maxUsers} active staff users.`,
      );
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const pinHash = input.pin ? await bcrypt.hash(input.pin, 10) : null;

    const [created] = await tx
      .insert(users)
      .values({
        tenantId,
        name: input.name,
        email: input.email.toLowerCase(),
        passwordHash,
        pinHash,
        role: input.role,
      })
      .returning();

    if (!created) throw new Error("Failed to create staff user");
    return mapUser(created);
  }

  static async updateUser(
    tx: DbTransaction,
    actorId: string,
    actorRole: UserRole,
    targetUserId: string,
    input: {
      name?: string;
      role?: UserRole;
      isActive?: boolean;
      pin?: string | null;
    },
  ): Promise<User> {
    if (input.role === "owner" && actorRole !== "owner") {
      throw new ForbiddenError("Only owners can assign the owner role");
    }
    if (targetUserId === actorId && input.isActive === false) {
      throw new ForbiddenError("You cannot deactivate your own account");
    }

    const [existing] = await tx
      .select()
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);
    if (!existing) throw new NotFoundError("User not found");
    if (existing.role === "owner" && actorRole !== "owner") {
      throw new ForbiddenError("Only owners can modify an owner account");
    }

    const updates: Partial<typeof users.$inferInsert> = {};
    if (input.name !== undefined) updates.name = input.name;
    if (input.role !== undefined) updates.role = input.role;
    if (input.isActive !== undefined) {
      updates.isActive = input.isActive;
      updates.disabledAt = input.isActive ? null : new Date();
      if (!input.isActive) {
        updates.tokenVersion = existing.tokenVersion + 1;
      }
    }
    if (input.pin !== undefined) {
      updates.pinHash = input.pin ? await bcrypt.hash(input.pin, 10) : null;
    }

    const [updated] = await tx
      .update(users)
      .set(updates)
      .where(eq(users.id, targetUserId))
      .returning();

    if (!updated) throw new NotFoundError("User not found");
    return mapUser(updated);
  }
}
