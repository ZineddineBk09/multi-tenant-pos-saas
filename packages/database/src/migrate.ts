import { readFileSync } from "node:fs";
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

  console.log("Running Drizzle migrations...");
  await migrate(migrationDb, { migrationsFolder: join(__dirname, "../drizzle") });

  console.log("Applying RLS policies...");
  const rlsSql = readFileSync(
    join(__dirname, "../migrations/0001_rls_policies.sql"),
    "utf-8",
  );

  const statements = rlsSql
    .split(";")
    .map((s) =>
      s
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter((s) => s.length > 0);

  for (const statement of statements) {
    try {
      await migrationClient.unsafe(statement);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("already exists")) {
        console.log(`Skipping (already exists): ${statement.slice(0, 60)}...`);
        continue;
      }
      throw error;
    }
  }

  console.log("Migrations complete.");
  await migrationClient.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
