import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgresql://pos_app:pos_secret@localhost:5432/pos_saas";

const useSsl =
  process.env.DATABASE_SSL === "require" || process.env.DATABASE_SSL === "true";

const client = postgres(connectionString, {
  max: Number(process.env.DB_POOL_MAX ?? 10),
  idle_timeout: 20,
  connect_timeout: 10,
  ...(useSsl ? { ssl: "require" } : {}),
  connection: {
    statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS ?? 10000),
  },
});

export async function checkDbHealth(): Promise<void> {
  await client`SELECT 1`;
}

export const db = drizzle(client, { schema });
export { client };
export * from "./schema/index.js";
