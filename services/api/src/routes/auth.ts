import bcrypt from "bcryptjs";
import type { FastifyInstance } from "fastify";
import {
  and,
  db,
  eq,
  gt,
  isNull,
  refreshTokens,
  sql,
  tenants,
  users,
  withTenantContext,
} from "@pos/database";
import { z } from "zod";
import {
  clearAuthCookies,
  generateRefreshToken,
  parseRefreshToken,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  signToken,
} from "../lib/auth.js";
import { mapTenant, mapUser } from "../lib/mappers.js";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  tenantSlug: z.string().min(1),
});

const logoutSchema = z
  .object({
    allSessions: z.boolean().optional(),
  })
  .optional();

export async function authRoutes(app: FastifyInstance) {
  app.post(
    "/auth/login",
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
          keyGenerator: (req) => {
            const body = req.body as { email?: string; tenantSlug?: string } | undefined;
            return `${req.ip}:${body?.tenantSlug ?? ""}:${body?.email ?? ""}`;
          },
        },
      },
    },
    async (request, reply) => {
      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: "Invalid request", details: parsed.error.flatten() });
      }

      const { email, password, tenantSlug } = parsed.data;

      const [tenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.slug, tenantSlug))
        .limit(1);

      if (!tenant) {
        return reply.status(401).send({ error: "Invalid credentials" });
      }

      const user = await withTenantContext(tenant.id, async (tx) => {
        const [found] = await tx
          .select()
          .from(users)
          .where(and(eq(users.email, email), eq(users.tenantId, tenant.id)))
          .limit(1);
        return found ?? null;
      });

      if (!user || !user.isActive || user.disabledAt) {
        return reply.status(401).send({ error: "Invalid credentials" });
      }

      const valid = await bcrypt.compare(password, user.passwordHash);
      if (!valid) {
        return reply.status(401).send({ error: "Invalid credentials" });
      }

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

      setAuthCookies(reply, accessToken, refresh.rawToken);

      return {
        user: mapUser(user),
        tenant: mapTenant(tenant),
      };
    },
  );

  app.post(
    "/auth/refresh",
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const rawRefresh = request.cookies?.[REFRESH_COOKIE_NAME];
      if (!rawRefresh) {
        clearAuthCookies(reply);
        return reply.status(401).send({ error: "Missing refresh token" });
      }

      const parsedRefresh = parseRefreshToken(rawRefresh);
      if (!parsedRefresh) {
        clearAuthCookies(reply);
        return reply.status(401).send({ error: "Invalid refresh token" });
      }

      const [tenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.id, parsedRefresh.tenantId))
        .limit(1);

      if (!tenant) {
        clearAuthCookies(reply);
        return reply.status(401).send({ error: "Invalid refresh token" });
      }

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

      if (!rotated) {
        clearAuthCookies(reply);
        return reply.status(401).send({ error: "Invalid or expired refresh token" });
      }

      const accessToken = signToken({
        userId: rotated.user.id,
        tenantId: tenant.id,
        role: rotated.user.role,
        email: rotated.user.email,
        tokenVersion: rotated.user.tokenVersion,
      });

      setAuthCookies(reply, accessToken, rotated.nextRefresh.rawToken);

      return {
        user: mapUser(rotated.user),
        tenant: mapTenant(tenant),
      };
    },
  );

  app.post("/auth/logout", async (request, reply) => {
    const parsedBody = logoutSchema.safeParse(request.body);
    const allSessions = parsedBody.success ? Boolean(parsedBody.data?.allSessions) : false;

    const rawRefresh = request.cookies?.[REFRESH_COOKIE_NAME];
    if (rawRefresh) {
      const parsedRefresh = parseRefreshToken(rawRefresh);
      if (parsedRefresh) {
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
    }

    clearAuthCookies(reply);
    return reply.status(204).send();
  });

  app.get("/auth/me", { preHandler: [app.authenticate] }, async (request, reply) => {
    const payload = request.user;
    if (!payload) return reply.status(401).send({ error: "Unauthorized" });

    const [tenant] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, payload.tenantId))
      .limit(1);

    const user = await withTenantContext(payload.tenantId, async (tx) => {
      const [found] = await tx.select().from(users).where(eq(users.id, payload.userId)).limit(1);
      return found ?? null;
    });

    if (!user || !tenant) {
      return reply.status(404).send({ error: "User not found" });
    }

    return { user: mapUser(user), tenant: mapTenant(tenant) };
  });
}
