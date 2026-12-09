import { pathToFileURL } from "node:url";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { assertRlsEnforced } from "@pos/database";
import { authenticate, validateAuthConfig } from "./lib/auth.js";
import { globalErrorHandler } from "./lib/errors.js";
import { authRoutes } from "./routes/auth.js";
import { orderRoutes } from "./routes/orders.js";
import { productRoutes } from "./routes/products.js";

declare module "fastify" {
  interface FastifyInstance {
    authenticate: typeof authenticate;
  }
}

const PORT = Number(process.env.PORT ?? 4000);
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? "http://localhost:3000";

async function buildApp() {
  validateAuthConfig();

  const app = Fastify({ logger: true });

  app.setErrorHandler(globalErrorHandler);
  app.decorate("authenticate", authenticate);

  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  await app.register(cors, {
    origin: [
      CORS_ORIGIN,
      "http://localhost:3000",
      "http://localhost:3001",
      "http://localhost:3002",
    ],
    credentials: true,
  });

  app.get("/health", async () => ({ status: "ok" }));

  await app.register(authRoutes);
  await app.register(productRoutes);
  await app.register(orderRoutes);

  return app;
}

async function main() {
  await assertRlsEnforced();
  const app = await buildApp();
  await app.listen({ port: PORT, host: "0.0.0.0" });
  console.log(`API listening on http://localhost:${PORT}`);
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
