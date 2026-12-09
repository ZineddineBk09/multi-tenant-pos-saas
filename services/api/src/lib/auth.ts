import { createHash, randomBytes } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import jwt from "jsonwebtoken";
import { and, db, eq, isNull, tenants, users, withTenantContext } from "@pos/database";
import type { UserRole } from "@pos/types";

export interface JwtPayload {
  userId: string;
  tenantId: string;
  role: UserRole;
  email: string;
  tokenVersion: number;
}

declare module "fastify" {
  interface FastifyRequest {
    user?: JwtPayload;
  }
}

export const ACCESS_COOKIE_NAME = "pos_access_token";
export const REFRESH_COOKIE_NAME = "pos_refresh_token";
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_DAYS = 7;

const JWT_ISSUER = "pos-api";
const JWT_AUDIENCE = "pos-web";
const INSECURE_PLACEHOLDERS = new Set([
  "dev-secret-change-me",
  "change-me-in-production-use-a-long-random-string",
]);

const DEV_FALLBACK_SECRET = "dev-only-insecure-secret-do-not-use-in-prod-32b";

export function validateAuthConfig(): string {
  const configured = process.env.JWT_SECRET?.trim();
  const isProd = process.env.NODE_ENV === "production";

  if (isProd) {
    if (!configured || configured.length < 32 || INSECURE_PLACEHOLDERS.has(configured)) {
      throw new Error(
        "FATAL: JWT_SECRET must be set to a cryptographically random string of at least 32 characters in production.",
      );
    }
    return configured;
  }

  if (!configured || INSECURE_PLACEHOLDERS.has(configured)) {
    return DEV_FALLBACK_SECRET;
  }

  return configured;
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, validateAuthConfig(), {
    algorithm: "HS256",
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, validateAuthConfig(), {
    algorithms: ["HS256"],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  }) as JwtPayload;
}

export function generateRefreshToken(tenantId: string): {
  rawToken: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const secret = randomBytes(32).toString("hex");
  const rawToken = `${tenantId}.${secret}`;
  const tokenHash = hashRefreshToken(secret);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  return { rawToken, tokenHash, expiresAt };
}

export function parseRefreshToken(rawToken: string): {
  tenantId: string;
  tokenHash: string;
} | null {
  const dotIdx = rawToken.indexOf(".");
  if (dotIdx <= 0 || dotIdx >= rawToken.length - 1) return null;
  const tenantId = rawToken.slice(0, dotIdx);
  const secret = rawToken.slice(dotIdx + 1);
  if (!/^[0-9a-f-]{36}$/i.test(tenantId) || secret.length < 32) return null;
  return { tenantId, tokenHash: hashRefreshToken(secret) };
}

export function hashRefreshToken(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export function setAuthCookies(
  reply: FastifyReply,
  accessToken: string,
  refreshToken: string,
): void {
  reply
    .setCookie(ACCESS_COOKIE_NAME, accessToken, cookieOptions(ACCESS_TOKEN_TTL_SECONDS))
    .setCookie(
      REFRESH_COOKIE_NAME,
      refreshToken,
      cookieOptions(REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60),
    );
}

export function clearAuthCookies(reply: FastifyReply): void {
  reply
    .clearCookie(ACCESS_COOKIE_NAME, { path: "/" })
    .clearCookie(REFRESH_COOKIE_NAME, { path: "/" });
}

export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const cookieToken = request.cookies?.[ACCESS_COOKIE_NAME];
  const header = request.headers.authorization;
  const bearerToken = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  const token = cookieToken || bearerToken;

  if (!token) {
    reply.status(401).send({ error: "Unauthorized" });
    return;
  }

  let payload: JwtPayload;
  try {
    payload = verifyToken(token);
  } catch {
    reply.status(401).send({ error: "Invalid token" });
    return;
  }

  const [tenant] = await db
    .select({ status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, payload.tenantId))
    .limit(1);

  if (!tenant || tenant.status !== "active") {
    reply.status(403).send({ error: "Tenant account is suspended" });
    return;
  }

  const activeUser = await withTenantContext(payload.tenantId, async (tx) => {
    const [found] = await tx
      .select({
        id: users.id,
        role: users.role,
        email: users.email,
        tokenVersion: users.tokenVersion,
      })
      .from(users)
      .where(
        and(
          eq(users.id, payload.userId),
          eq(users.isActive, true),
          isNull(users.disabledAt),
        ),
      )
      .limit(1);
    return found ?? null;
  });

  if (!activeUser || activeUser.tokenVersion !== payload.tokenVersion) {
    reply.status(401).send({ error: "Session revoked" });
    return;
  }

  request.user = {
    userId: activeUser.id,
    tenantId: payload.tenantId,
    role: activeUser.role,
    email: activeUser.email,
    tokenVersion: activeUser.tokenVersion,
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  return async function checkRole(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    if (!request.user) {
      reply.status(401).send({ error: "Unauthorized" });
      return;
    }

    if (!allowedRoles.includes(request.user.role)) {
      reply.status(403).send({
        error: "Forbidden",
        details: `Requires one of roles: ${allowedRoles.join(", ")}`,
      });
    }
  };
}
