# API Reference

**Base URL:** `http://localhost:4000` (direct) or `/api` (proxied via `apps/web` same-origin rewrites)

**Authentication:** Protected routes accept either the HttpOnly `pos_access_token` cookie (used by browsers via `@pos/api-client`) or `Authorization: Bearer <jwt>`. Role-restricted endpoints enforce `owner` / `manager` via `requireRole(...)`.

---

## Overview

```mermaid
flowchart LR
    subgraph Public
        health["GET /health · /health/live · /health/ready"]
        register["POST /auth/register"]
        login["POST /auth/login"]
        refresh["POST /auth/refresh"]
    end

    subgraph Protected["Auth + RLS required"]
        auth["/auth/me · /auth/pin-switch · /auth/logout"]
        tenant["/settings · /locations · /inventory/transfer"]
        users["/users (owner/manager)"]
        products["/products/* · /categories · /inventory/adjust"]
        orders["/orders/* (void/refund manager+)"]
        shifts["/shifts/*"]
        customers["/customers/*"]
        analytics["GET /analytics/summary"]
    end

    login --> JWT["HttpOnly Cookies + Access JWT"]
    JWT --> Protected
```

---

## Health

### `GET /health` & `GET /health/live`

No authentication. Returns `{ "status": "ok" }`.

### `GET /health/ready`

No authentication. Verifies PostgreSQL connectivity (`SELECT 1`). Returns `200` `{ "status": "ready", "db": "ok" }` or `503` `{ "status": "degraded", "db": "unavailable" }`.

---

## Authentication & Registration

- `POST /auth/register` — Self-serve workspace signup (`tenantName`, `tenantSlug`, `ownerName`, `email`, `password`). Creates tenant, default location, owner user, and sets HttpOnly session cookies (`201`).
- `POST /auth/login` — Rate-limited login (`email`, `password`, `tenantSlug`). Sets `pos_access_token` + `pos_refresh_token` cookies and returns `{ token, user, tenant }`.
- `POST /auth/pin-switch` — Fast register cashier switching (`tenantSlug` or authenticated tenant, `pin`).
- `POST /auth/refresh` — Rotates the revocable refresh token cookie and issues a fresh access token.
- `POST /auth/logout` — Revokes current refresh token (or all tenant/user sessions when `{ "allSessions": true }`) and clears cookies.
- `GET /auth/me` — Returns `{ user, tenant }` for the authenticated session.

---

## Products & Inventory

- `GET /products` — Paginated product list (`q`, `categoryId`, `limit` up to 100, `offset`, `locationId`). Escapes SQL LIKE metacharacters. Returns `{ data, pagination: { total, limit, offset } }`.
- `GET /products/search?q={query}` — Checkout search (up to 20 matches).
- `GET /products/export.csv` — Formula-safe CSV export of active catalog.
- `POST /products/import` (`owner | manager`) — Bulk upsert CSV rows (`name`, `sku`, `price`, `stockQty`, `lowStockThreshold`, `categoryName`).
- `GET /products/:id` — Single active product (`404` if missing/archived or hidden by RLS).
- `POST /products` (`owner | manager`) — Create product (`price`, `stockQty`, optional `categoryId`, `lowStockThreshold`). Enforces SaaS plan quota (`PLAN_LIMITS`).
- `PATCH /products/:id` (`owner | manager`) — Partial metadata update (`stockQty` excluded; modify stock via `/inventory/adjust`).
- `DELETE /products/:id` (`owner | manager`) — Soft-archives product (`archivedAt`) so historical `order_items` and `inventory_movements` remain intact.
- `GET /categories` & `POST /categories` (`owner | manager`) — List/create categories.
- `POST /inventory/adjust` (`owner | manager`) — Atomic stock delta (`productId`, `delta`, `reason`, optional `locationId`) with `inventory_movements` audit row.

---

## Orders, Payments, Refunds & Shifts

- `GET /orders` — Paginated order history (`status`, `cashierId`, `from`, `to`, `limit`, `offset`).
- `POST /orders` — Atomic sale creation (`items[]`, optional `payments[]` supporting split tender, `discountCents`, `customerId`, `locationId`, `shiftId`, and `Idempotency-Key` header). Calculates integer-cent totals/tax from tenant settings (`taxRateBps`, `taxInclusive`), locks rows `FOR UPDATE`, decrements stock atomically, and writes `payments` + negative `inventory_movements`.
- `GET /orders/:id` — Detailed receipt (`items[]`, `payments[]`, `refunds[]`).
- `POST /orders/:id/void` (`owner | manager`) — Voids an order, marks status `cancelled`, records `voidReason`, and restores inventory.
- `POST /orders/:id/refund` (`owner | manager`) — Issues partial or full refund (`items[]` or custom `amountCents`, `reason`, `restock`) and logs a row in `refunds`.
- `POST /shifts/open`, `GET /shifts/current`, `GET /shifts`, `POST /shifts/:id/close` — Open and reconcile register cash shifts (opening float, expected cash, counted cash, variance).

---

## Tenant Settings, Locations, Staff & Customers

- `GET /settings` & `PATCH /settings` (`owner`) — Tenant currency, locale, timezone, tax rate/inclusivity, and receipt header/footer.
- `GET /locations`, `POST /locations` (`owner | manager`), `GET /locations/:id/inventory`, `POST /inventory/transfer` (`owner | manager`) — Multi-location management and inter-branch stock transfers.
- `GET /users`, `POST /users`, `PATCH /users/:id` (`owner | manager`) — Staff roster CRUD, role updates, activation/deactivation, and 4–6 digit register PINs.
- `GET /customers`, `POST /customers`, `PATCH /customers/:id` (`owner | manager`), `DELETE /customers/:id` (`owner | manager`) — Customer profiles, tax-exempt status, and loyalty points.
- `GET /analytics/summary` — Today's sales, 7-day breakdown, low-stock alerts, and top products.

---

## Error envelope

All errors follow this shape:

```typescript
interface ApiError {
  error: string;
  details?: unknown;   // Zod flatten object on validation errors
}
```

**Example `400`**

```json
{
  "error": "Invalid request",
  "details": {
    "fieldErrors": { "email": ["Invalid email"] },
    "formErrors": []
  }
}
```

---

## Type definitions

Shared TypeScript types live in [`packages/types/src/index.ts`](../packages/types/src/index.ts) and are consumed by both frontend and backend.
