import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
} from "../lib/auth.js";
import { AuthService } from "../services/auth.service.js";

const registerSchema = z.object({
  storeName: z.string().trim().min(1).max(120),
  tenantSlug: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .regex(/^[a-z0-9-]+$/),
  ownerName: z.string().trim().min(1).max(120),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  timezone: z.string().trim().min(1).max(60).optional(),
  taxRateBps: z.number().int().min(0).max(5000).optional(),
});

const pinSwitchSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/, "PIN must be 4-6 digits"),
});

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
    "/auth/register",
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const body = registerSchema.parse(request.body);
      const result = await AuthService.register(body);
      setAuthCookies(reply, result.accessToken, result.refreshToken);
      return reply.status(201).send(result.auth);
    },
  );

  app.post(
    "/auth/pin-switch",
    {
      preHandler: [app.authenticate],
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const { pin } = pinSwitchSchema.parse(request.body);
      const result = await AuthService.switchByPin(request.user!.tenantId, pin);
      if (!result) {
        return reply.status(401).send({ error: "Invalid PIN" });
      }
      setAuthCookies(reply, result.accessToken, result.refreshToken);
      return result.auth;
    },
  );

  app.post(
    "/auth/login",
    {
      config: {
        rateLimit: {
          hook: "preHandler",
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
      const parsed = loginSchema.parse(request.body);
      const result = await AuthService.login(parsed);
      if (!result) {
        return reply.status(401).send({ error: "Invalid credentials" });
      }

      setAuthCookies(reply, result.accessToken, result.refreshToken);
      return result.auth;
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

      const result = await AuthService.refresh(rawRefresh);
      if (!result) {
        clearAuthCookies(reply);
        return reply.status(401).send({ error: "Invalid or expired refresh token" });
      }

      setAuthCookies(reply, result.accessToken, result.refreshToken);
      return result.auth;
    },
  );

  app.post("/auth/logout", async (request, reply) => {
    const parsedBody = logoutSchema.safeParse(request.body);
    const allSessions = parsedBody.success ? Boolean(parsedBody.data?.allSessions) : false;
    await AuthService.logout(request.cookies?.[REFRESH_COOKIE_NAME], allSessions);
    clearAuthCookies(reply);
    return reply.status(204).send();
  });

  app.get("/auth/me", { preHandler: [app.authenticate] }, async (request, reply) => {
    const payload = request.user;
    if (!payload) return reply.status(401).send({ error: "Unauthorized" });

    const me = await AuthService.getMe(payload.tenantId, payload.userId);
    if (!me) {
      return reply.status(404).send({ error: "User not found" });
    }
    return me;
  });
}
