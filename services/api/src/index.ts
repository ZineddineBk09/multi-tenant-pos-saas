import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { assertRlsEnforced, checkDbHealth, closeDb } from "@pos/database";
import { authenticate, validateAuthConfig } from "./lib/auth.js";
import { globalErrorHandler } from "./lib/errors.js";
import { analyticsRoutes } from "./routes/analytics.js";
import { authRoutes } from "./routes/auth.js";
import { customerRoutes } from "./routes/customers.js";
import { orderRoutes } from "./routes/orders.js";
import { productRoutes } from "./routes/products.js";
import { shiftRoutes } from "./routes/shifts.js";
import { tenantRoutes } from "./routes/tenant.js";
import { userRoutes } from "./routes/users.js";

declare module "fastify" {
  interface FastifyInstance {
    authenticate: typeof authenticate;
  }
}

const PORT = Number(process.env.PORT ?? 4000);

function getAllowedCorsOrigins(): string[] | false {
  const configured = (process.env.CORS_ORIGIN ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV === "production") {
    return configured.length > 0 ? configured : false;
  }

  return Array.from(
    new Set([
      ...configured,
      "http://localhost:3000",
      "http://localhost:3001",
      "http://localhost:3002",
    ]),
  );
}

async function buildApp() {
  validateAuthConfig();

  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "res.headers['set-cookie']",
          "*.password",
          "*.passwordHash",
        ],
        censor: "[REDACTED]",
      },
    },
    genReqId: (req) => {
      const headerId = req.headers["x-request-id"];
      return typeof headerId === "string" && headerId.length > 0 && headerId.length <= 128
        ? headerId
        : randomUUID();
    },
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.setErrorHandler(globalErrorHandler);
  app.decorate("authenticate", authenticate);

  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  await app.register(cors, {
    origin: getAllowedCorsOrigins(),
    credentials: true,
  });

  app.get("/health", async () => ({ status: "ok" }));
  app.get("/health/live", async () => ({ status: "ok" }));
  app.get("/health/ready", async (_request, reply) => {
    try {
      await checkDbHealth();
      return { status: "ready", db: "ok" };
    } catch {
      return reply.status(503).send({ status: "degraded", db: "unavailable" });
    }
  });

  await app.register(authRoutes);
  await app.register(tenantRoutes);
  await app.register(userRoutes);
  await app.register(customerRoutes);
  await app.register(productRoutes);
  await app.register(shiftRoutes);
  await app.register(orderRoutes);
  await app.register(analyticsRoutes);

  return app;
}

async function main() {
  await assertRlsEnforced();
  const app = await buildApp();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "Shutting down gracefully...");
    try {
      await app.close();
      await closeDb();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port: PORT, host: "0.0.0.0" });
  app.log.info(`API listening on http://localhost:${PORT}`);
}

const isEntrypoint = process.argv[1]
  ? import.meta.url === pathToFileURL(process.argv[1]).href
  : false;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export { buildApp };
