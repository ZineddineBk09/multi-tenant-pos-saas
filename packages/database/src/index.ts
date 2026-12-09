export { db, client, checkDbHealth } from "./client.js";
export * from "./schema/index.js";
export {
  assertRlsEnforced,
  withTenantContext,
  withoutTenantContext,
  closeDb,
  type DbTransaction,
} from "./tenant-context.js";
export {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
