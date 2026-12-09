import { sql } from "drizzle-orm";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgTransaction } from "drizzle-orm/pg-core";
import type { PostgresJsQueryResultHKT } from "drizzle-orm/postgres-js";
import { db, client } from "./client.js";
import type * as schema from "./schema/index.js";

export type DbTransaction = PgTransaction<
  PostgresJsQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

export async function withTenantContext<T>(
  tenantId: string,
  fn: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`,
    );
    return fn(tx);
  });
}

export async function withoutTenantContext<T>(fn: () => Promise<T>): Promise<T> {
  return fn();
}

export async function assertRlsEnforced(): Promise<void> {
  const rows = await client<
    Array<{ current_user: string; rolsuper: boolean; rolbypassrls: boolean }>
  >`
    SELECT current_user, rolsuper, rolbypassrls
    FROM pg_roles
    WHERE rolname = current_user
  `;
  const role = rows[0];
  if (!role || role.rolsuper || role.rolbypassrls) {
    throw new Error(
      `FATAL: Database role "${role?.current_user ?? "unknown"}" bypasses Row-Level Security (rolsuper=${role?.rolsuper}, rolbypassrls=${role?.rolbypassrls}). Connect as a non-superuser role without BYPASSRLS.`,
    );
  }
}

export async function closeDb(): Promise<void> {
  await client.end();
}
