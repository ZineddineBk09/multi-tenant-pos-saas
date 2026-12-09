import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const migrationUrl =
    process.env.MIGRATION_DATABASE_URL ??
    process.env.DATABASE_URL ??
    "postgresql://pos_app:pos_secret@localhost:5432/pos_saas";

  const migrationClient = postgres(migrationUrl, { max: 1 });
  const migrationDb = drizzle(migrationClient);

  console.log("Running unified Drizzle migrations (schema + RLS)...");
  await migrate(migrationDb, { migrationsFolder: join(__dirname, "../drizzle") });

  console.log("Migrations complete.");
  await migrationClient.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
