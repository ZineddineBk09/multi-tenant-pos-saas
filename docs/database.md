# Database

PostgreSQL 16 with **Drizzle ORM** for schema/migrations and **Row-Level Security (RLS)** for tenant isolation.

---

## Schema overview

The database consists of 15 tables in `packages/database/src/schema/index.ts`:

- **Public registry (no RLS):** `tenants` (plan, currency, locale, timezone, tax config, receipt settings, status)
- **RLS-enforced tenant tables (14 tables):**
  - `locations` — store branches per tenant
  - `users` — staff accounts (`owner | manager | cashier`), `is_active`, `token_version`, optional `pin_hash`
  - `refresh_tokens` — hashed revocable refresh tokens for session rotation
  - `categories` — product categories
  - `products` — catalog items with `archived_at` soft delete, `CHECK (stock_qty >= 0)`
  - `inventory_levels` — per-location stock quantities (`CHECK (stock_qty >= 0)`)
  - `cash_shifts` — register open/close cash float and variance reconciliation
  - `customers` — customer directory, tax-exempt flag, loyalty points
  - `orders` — completed/voided/refunded sales (`discount_cents`, `refunded_amount_cents`, `location_id`, `shift_id`, `customer_id`)
  - `order_items` — immutable sale line snapshots (`unit_price`, `quantity`, `product_name`)
  - `payments` — single or split-tender payment records (`cash | card | other`, tendered/change cents)
  - `refunds` — partial/full refund records tied to `orders` and authorizing manager
  - `inventory_movements` — append-only stock audit trail (`delta`, `reason`, `actor_id`, `order_id`, `location_id`)
  - `idempotency_keys` — deduplication cache for `POST /orders` retries

```mermaid
erDiagram
    tenants ||--o{ locations : has
    tenants ||--o{ users : has
    tenants ||--o{ categories : has
    tenants ||--o{ products : has
    tenants ||--o{ customers : has
    tenants ||--o{ orders : has
    tenants ||--o{ cash_shifts : has
    tenants ||--o{ inventory_movements : has
    categories ||--o{ products : categorizes
    locations ||--o{ inventory_levels : tracks
    products ||--o{ inventory_levels : stocked_at
    users ||--o{ orders : processes
    users ||--o{ cash_shifts : opens
    customers ||--o{ orders : places
    cash_shifts ||--o{ orders : settles
    orders ||--|{ order_items : contains
    orders ||--o{ payments : settled_by
    orders ||--o{ refunds : refunded_by
    products ||--o{ order_items : referenced_by
    products ||--o{ inventory_movements : audited_in
```

---

## RLS model

```mermaid
flowchart TB
    subgraph NoRLS["No RLS"]
        T["tenants"]
    end

    subgraph RLS["RLS enabled + FORCED (14 tables)"]
        U["users / refresh_tokens"]
        L["locations / inventory_levels"]
        C["categories / products"]
        O["orders / order_items / payments / refunds"]
        S["cash_shifts / customers / idempotency_keys / inventory_movements"]
    end

    Session["app.current_tenant_id<br/>(transaction-local)"] --> RLS

    T -->|"lookup by slug at login/register"| Session
```

### Session variable

Set at the start of every authenticated transaction:

```sql
SELECT set_config('app.current_tenant_id', '<tenant-uuid>', true);
```

The third argument `true` makes the setting **transaction-local** (`SET LOCAL`) — it cannot leak to other pooled connections or requests.

### Hardened policy template

Applied to every tenant-scoped table (`packages/database/drizzle/0004_rls_policies_hardening.sql` and subsequent migrations):

```sql
CREATE POLICY tenant_isolation ON <table>
  FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
```

`NULLIF(..., '')` prevents Postgres cast errors when `app.current_tenant_id` is reset to an empty string (`''`) instead of `NULL`. Furthermore, composite foreign keys `(tenant_id, <fk_id>)` prevent cross-tenant references even if RLS were bypassed, and `assertRlsEnforced()` verifies on API startup that the runtime DB user (`pos_app`) is neither `SUPERUSER` nor `BYPASSRLS`.

---

## Isolation verification

```mermaid
sequenceDiagram
    participant Test as Test / attacker
    participant API
    participant PG as PostgreSQL

    Note over Test,PG: Tenant A JWT
    Test->>API: GET /products (tenant A token)
    API->>PG: set_config(A) + SELECT
    PG-->>API: Only tenant A rows

    Note over Test,PG: Wrong context (simulated bug)
    Test->>PG: set_config(B) but JWT says A
    Note over API: Gateway always sets from JWT — mismatch prevented

    Note over Test,PG: No set_config
    Test->>PG: SELECT without context
    PG-->>Test: 0 rows (RLS blocks all)
```

---

## Indexes

| Index | Columns | Purpose |
|-------|---------|---------|
| `users_tenant_email_idx` | `(tenant_id, email)` | Unique email per tenant |
| `products_tenant_sku_idx` | `(tenant_id, sku)` | Unique SKU per tenant |
| `categories_tenant_name_idx` | `(tenant_id, name)` | Unique category name per tenant |

---

## Enums

```sql
CREATE TYPE user_role AS ENUM ('owner', 'manager', 'cashier');
CREATE TYPE tenant_status AS ENUM ('active', 'suspended');
CREATE TYPE order_status AS ENUM ('pending', 'completed', 'cancelled', 'refunded', 'partially_refunded');
CREATE TYPE payment_method AS ENUM ('cash', 'card', 'other');
CREATE TYPE shift_status AS ENUM ('open', 'closed');
```

---

## Migrations workflow

All schema DDL, constraints, indexes, and RLS policies live together as unified numbered SQL migrations inside `packages/database/drizzle/` (`0000`–`0010`), executed via `drizzle-orm/postgres-js/migrator`.

```mermaid
flowchart LR
    Schema["Drizzle schema<br/>packages/database/src/schema"] --> Gen["pnpm db:generate"]
    Gen --> SQL["drizzle/*.sql<br/>(schema + RLS)"]
    SQL --> Migrate["pnpm db:migrate"]
    Migrate --> Seed["pnpm db:seed"]
```

| Command | Description |
|---------|-------------|
| `pnpm db:generate` | Generate SQL from Drizzle schema changes |
| `pnpm db:migrate` | Run unified Drizzle migrations (schema + RLS) via `MIGRATION_DATABASE_URL` |
| `pnpm db:seed` | Insert demo tenants, default locations, users, products (idempotent) |

---

## Seed data

```mermaid
pie title Products by tenant
    "Acme Retail (20)" : 20
    "Corner Cafe (10)" : 10
```

| Tenant | Slug | Users | Categories | Products | Orders |
|--------|------|-------|------------|----------|--------|
| Acme Retail | `acme-retail` | owner, cashier | 3 | 20 | 1 sample |
| Corner Cafe | `corner-cafe` | owner | 2 | 10 | — |

All demo passwords: **`demo1234`** (bcrypt hashed in seed script).

---

## Docker setup

```yaml
# docker-compose.yml
postgres:
  image: postgres:16-alpine
  ports: ["5432:5432"]
  environment:
    POSTGRES_USER: postgres
    POSTGRES_PASSWORD: postgres_admin_password
    POSTGRES_DB: pos_saas
```

Init scripts in `packages/database/init/` create the non-superuser `pos_app` (`NOSUPERUSER NOBYPASSRLS`) role used by `DATABASE_URL` at runtime so PostgreSQL RLS policies are enforced. Migrations run under `MIGRATION_DATABASE_URL` (`postgres`).

---

## Application helper

```typescript
// packages/database/src/tenant-context.ts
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
```

Used by:

- `services/api` route handlers (via `runWithTenant`)
- `packages/database/src/seed.ts` (tenant-scoped inserts)

---

## Related docs

- [Architecture](./architecture.md)
- [API reference](./api.md)
- [README](../README.md)
