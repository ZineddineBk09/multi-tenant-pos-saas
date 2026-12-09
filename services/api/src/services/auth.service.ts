import bcrypt from "bcryptjs";
import {
  and,
  db,
  eq,
  gt,
  isNotNull,
  isNull,
  locations,
  refreshTokens,
  sql,
  tenants,
  users,
  withTenantContext,
} from "@pos/database";
import type { AuthResponse } from "@pos/types";
import {
  generateRefreshToken,
  parseRefreshToken,
  signToken,
} from "../lib/auth.js";
import { ConflictError } from "../lib/errors.js";
import { mapTenant, mapUser } from "../lib/mappers.js";

export class AuthService {
  static async register(input: {
    storeName: string;
    tenantSlug: string;
    ownerName: string;
    email: string;
    password: string;
    currency?: string;
    timezone?: string;
    taxRateBps?: number;
  }): Promise<{ auth: AuthResponse; accessToken: string; refreshToken: string }> {
    const slug = input.tenantSlug.toLowerCase();
    const [existingTenant] = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, slug))
      .limit(1);

    if (existingTenant) {
      throw new ConflictError("Store slug is already taken");
    }

    const passwordHash = await bcrypt.hash(input.password, 10);

    const [tenant] = await db
      .insert(tenants)
      .values({
        slug,
        name: input.storeName,
        plan: "starter",
        currency: input.currency ?? "USD",
        timezone: input.timezone ?? "UTC",
        taxRateBps: input.taxRateBps ?? 800,
      })
      .returning();

    if (!tenant) throw new Error("Failed to create store");

    const owner = await withTenantContext(tenant.id, async (tx) => {
      await tx.insert(locations).values({
        tenantId: tenant.id,
        name: "Main Store",
        code: "MAIN",
        isDefault: true,
      });

      const [createdUser] = await tx
        .insert(users)
        .values({
          tenantId: tenant.id,
          email: input.email.toLowerCase(),
          passwordHash,
          name: input.ownerName,
          role: "owner",
        })
        .returning();

      if (!createdUser) throw new Error("Failed to create owner user");
      return createdUser;
    });

    const accessToken = signToken({
      userId: owner.id,
      tenantId: tenant.id,
      role: owner.role,
      email: owner.email,
      tokenVersion: owner.tokenVersion,
    });

    const refresh = generateRefreshToken(tenant.id);
    await withTenantContext(tenant.id, async (tx) => {
      await tx.insert(refreshTokens).values({
        tenantId: tenant.id,
        userId: owner.id,
        tokenHash: refresh.tokenHash,
        expiresAt: refresh.expiresAt,
      });
    });

    return {
      auth: { user: mapUser(owner), tenant: mapTenant(tenant) },
      accessToken,
      refreshToken: refresh.rawToken,
    };
  }

  static async switchByPin(
    tenantId: string,
    pin: string,
  ): Promise<{ auth: AuthResponse; accessToken: string; refreshToken: string } | null> {
    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    if (!tenant || tenant.status !== "active") return null;

    const candidates = await withTenantContext(tenant.id, async (tx) =>
      tx
        .select()
        .from(users)
        .where(
          and(
            eq(users.isActive, true),
            isNull(users.disabledAt),
            isNotNull(users.pinHash),
          ),
        ),
    );

    let matched: (typeof candidates)[number] | null = null;
    for (const candidate of candidates) {
      if (candidate.pinHash && (await bcrypt.compare(pin, candidate.pinHash))) {
        matched = candidate;
        break;
      }
    }

    if (!matched) return null;

    const accessToken = signToken({
      userId: matched.id,
      tenantId: tenant.id,
      role: matched.role,
      email: matched.email,
      tokenVersion: matched.tokenVersion,
    });

    const refresh = generateRefreshToken(tenant.id);
    await withTenantContext(tenant.id, async (tx) => {
      await tx.insert(refreshTokens).values({
        tenantId: tenant.id,
        userId: matched.id,
        tokenHash: refresh.tokenHash,
        expiresAt: refresh.expiresAt,
      });
    });

    return {
      auth: { user: mapUser(matched), tenant: mapTenant(tenant) },
      accessToken,
      refreshToken: refresh.rawToken,
    };
  }

  static async login(input: {
    email: string;
    password: string;
    tenantSlug: string;
  }): Promise<{ auth: AuthResponse; accessToken: string; refreshToken: string } | null> {
    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.slug, input.tenantSlug))
      .limit(1);

    if (!tenant || tenant.status !== "active") return null;

    const user = await withTenantContext(tenant.id, async (tx) => {
      const [found] = await tx
        .select()
        .from(users)
        .where(and(eq(users.email, input.email), eq(users.tenantId, tenant.id)))
        .limit(1);
      return found ?? null;
    });

    if (!user || !user.isActive || user.disabledAt) return null;

    const valid = await bcrypt.compare(input.password, user.passwordHash);
    if (!valid) return null;

    const accessToken = signToken({
      userId: user.id,
      tenantId: tenant.id,
      role: user.role,
      email: user.email,
      tokenVersion: user.tokenVersion,
    });

    const refresh = generateRefreshToken(tenant.id);
    await withTenantContext(tenant.id, async (tx) => {
      await tx.insert(refreshTokens).values({
        tenantId: tenant.id,
        userId: user.id,
        tokenHash: refresh.tokenHash,
        expiresAt: refresh.expiresAt,
      });
    });

    return {
      auth: { user: mapUser(user), tenant: mapTenant(tenant) },
      accessToken,
      refreshToken: refresh.rawToken,
    };
  }

  static async refresh(
    rawRefresh: string,
  ): Promise<{ auth: AuthResponse; accessToken: string; refreshToken: string } | null> {
    const parsedRefresh = parseRefreshToken(rawRefresh);
    if (!parsedRefresh) return null;

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, parsedRefresh.tenantId))
      .limit(1);

    if (!tenant || tenant.status !== "active") return null;

    const rotated = await withTenantContext(tenant.id, async (tx) => {
      const now = new Date();
      const [existing] = await tx
        .select()
        .from(refreshTokens)
        .where(
          and(
            eq(refreshTokens.tokenHash, parsedRefresh.tokenHash),
            isNull(refreshTokens.revokedAt),
            gt(refreshTokens.expiresAt, now),
          ),
        )
        .limit(1);

      if (!existing) return null;

      const [user] = await tx
        .select()
        .from(users)
        .where(
          and(
            eq(users.id, existing.userId),
            eq(users.isActive, true),
            isNull(users.disabledAt),
          ),
        )
        .limit(1);

      if (!user) return null;

      await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(eq(refreshTokens.id, existing.id));

      const nextRefresh = generateRefreshToken(tenant.id);
      await tx.insert(refreshTokens).values({
        tenantId: tenant.id,
        userId: user.id,
        tokenHash: nextRefresh.tokenHash,
        expiresAt: nextRefresh.expiresAt,
      });

      return { user, nextRefresh };
    });

    if (!rotated) return null;

    const accessToken = signToken({
      userId: rotated.user.id,
      tenantId: tenant.id,
      role: rotated.user.role,
      email: rotated.user.email,
      tokenVersion: rotated.user.tokenVersion,
    });

    return {
      auth: { user: mapUser(rotated.user), tenant: mapTenant(tenant) },
      accessToken,
      refreshToken: rotated.nextRefresh.rawToken,
    };
  }

  static async logout(rawRefresh: string | undefined, allSessions: boolean): Promise<void> {
    if (!rawRefresh) return;
    const parsedRefresh = parseRefreshToken(rawRefresh);
    if (!parsedRefresh) return;

    await withTenantContext(parsedRefresh.tenantId, async (tx) => {
      const [revoked] = await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(refreshTokens.tokenHash, parsedRefresh.tokenHash),
            isNull(refreshTokens.revokedAt),
          ),
        )
        .returning({ userId: refreshTokens.userId });

      if (allSessions && revoked) {
        await tx
          .update(users)
          .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
          .where(eq(users.id, revoked.userId));
      }
    });
  }

  static async getMe(tenantId: string, userId: string): Promise<AuthResponse | null> {
    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    const user = await withTenantContext(tenantId, async (tx) => {
      const [found] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
      return found ?? null;
    });

    if (!user || !tenant) return null;
    return { user: mapUser(user), tenant: mapTenant(tenant) };
  }
}
