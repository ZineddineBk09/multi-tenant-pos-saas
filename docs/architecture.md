# Architecture

This document expands on the system design decisions behind the Multi-Tenant POS SaaS platform.

## Design goals

| Goal | How it is achieved |
|------|-------------------|
| Showcase frontend architecture | Next.js Multi-Zones with independent deploys |
| Showcase backend architecture | Fastify gateway + PostgreSQL RLS |
| Showcase DevOps | Path-filtered GitHub Actions per service |
| Safe multi-tenancy | Database-enforced isolation, not app-only filtering |

---

## Layered architecture

```mermaid
flowchart TB
    subgraph Presentation["Presentation layer"]
        direction LR
        P1["Host UI"]
        P2["Inventory UI"]
        P3["Checkout UI"]
    end

    subgraph Application["Application layer"]
        API["REST API · Fastify"]
        Auth["JWT verification"]
        Validate["Zod schemas"]
    end

    subgraph Domain["Domain / data access"]
        Drizzle["Drizzle ORM"]
        TenantCtx["withTenantContext()"]
    end

    subgraph Infrastructure["Infrastructure"]
        PG["PostgreSQL + RLS"]
    end

    P1 & P2 & P3 --> API
    API --> Auth --> Validate
    Validate --> TenantCtx --> Drizzle --> PG
```

---

## Multi-Zones in detail

### Why Multi-Zones (not Module Federation)?

| Approach | Pros | Cons | Used here? |
|----------|------|------|------------|
| **Multi-Zones** | Simple rewrites, full Next.js per zone, easy Vercel deploy | Hard navigation between zones | Yes |
| Module Federation | Runtime remotes, shared deps | Complex webpack config | No |
| npm packages | Easiest monorepo | Weak independent deploy story | Partial (`@pos/ui`) |

### Request routing (local dev)

```mermaid
sequenceDiagram
    participant Browser
    participant Host as apps/web :3000
    participant Zone as apps/inventory :3001

    Browser->>Host: GET /inventory
    Host->>Zone: rewrite → localhost:3001/inventory
    Zone-->>Host: HTML + assets
    Host-->>Browser: Response (same origin)
```

### Zone configuration

| App | `basePath` | Dev port | Rewritten by host |
|-----|------------|----------|-------------------|
| `apps/web` | — | 3000 | — |
| `apps/inventory` | `/inventory` | 3001 | Yes |
| `apps/checkout` | `/checkout` | 3002 | Yes |

---

## Authentication & cross-zone sessions

Sessions use **HttpOnly, SameSite=Lax cookies** (`pos_access_token` short-lived 15m JWT + `pos_refresh_token` revocable 7d refresh token with token rotation) via `@pos/api-client` (`credentials: "include"` and automatic 401 refresh/redirect handling).

```mermaid
flowchart LR
    Login["/login or /register on host"] --> Proxy["/api/* rewrite on apps/web"]
    Proxy --> Cookies["Set-Cookie: pos_access_token + pos_refresh_token (HttpOnly)"]
    Cookies --> Dash["/dashboard"]
    Cookies --> Inv["/inventory zone"]
    Cookies --> Chk["/checkout zone"]
    Inv & Chk -->|"credentials: include via /api/*"| Proxy
```

Because all zones and `/api/*` are served from the **same origin** when using the host rewrites (`apps/web`), HttpOnly cookies are shared automatically across zones without exposing tokens to `localStorage` or XSS. Shared cross-zone navigation and login redirects live in `@pos/ui` (`PosShell` and `navigateToHost`).

---

## API gateway responsibilities

```mermaid
flowchart TD
    Req["Incoming request"] --> ReqId["Request ID + Pino redaction"]
    ReqId --> CORS["CORS allowlist check"]
    CORS --> Public{"Public route?"}
    Public -->|/health/*, /auth/login, /auth/register, /auth/refresh| Rate["Rate limit (auth routes)"]
    Rate --> Handler
    Public -->|No| JWT["Verify HS256 JWT + tokenVersion/isActive"]
    JWT -->|Invalid| E401["401 Unauthorized"]
    JWT -->|Valid| Role["requireRole(...) RBAC check"]
    Role -->|Forbidden| E403["403 Forbidden"]
    Role -->|Allowed| Tenant["withTenantContext(tenantId)"]
    Tenant --> Handler["Route handler -> Service layer"]
    Handler --> Zod["Zod validation"]
    Zod --> Drizzle["Drizzle queries inside TX"]
    Drizzle --> Resp["JSON response"]
```

The gateway **never** accepts `tenant_id` from the client for authorization. The tenant always comes from the verified JWT payload after login/registration. Business logic is encapsulated in `services/api/src/services/*` (`AuthService`, `ProductService`, `OrderService`, `ShiftService`, `CustomerService`, `TenantService`, `UserService`), and all monetary calculations use integer minor units (`cents`).

---

## Reliability & observability

| Mechanism | Implementation |
|-----------|----------------|
| Probes | `GET /health/live` (process liveness) & `GET /health/ready` (`SELECT 1` DB readiness) |
| Boot safety | `validateAuthConfig()` enforces `JWT_SECRET >= 32` chars in production; `assertRlsEnforced()` verifies DB role has neither `SUPERUSER` nor `BYPASSRLS` |
| Graceful shutdown | `SIGTERM`/`SIGINT` triggers `app.close()` + `closeDb()` pool drain |
| Logging | Pino JSON logs with `x-request-id` correlation and secret/cookie redaction |

---

## Package boundaries

```mermaid
flowchart LR
    subgraph "Must not import DB directly"
        web & inventory & checkout
    end

    subgraph "HTTP only"
        api_client["@pos/api-client"]
    end

    subgraph "Server only"
        database["@pos/database"]
        api_svc["services/api"]
    end

    web & inventory & checkout --> api_client
    api_svc --> database
```

| Package | Runs on | Imports database? |
|---------|---------|-------------------|
| `apps/*` | Browser + SSR | No |
| `@pos/api-client` | Browser | No |
| `services/api` | Node.js | Yes |
| `@pos/database` | Node.js | — |

---

## Error handling strategy

`globalErrorHandler` (`services/api/src/lib/errors.ts`) normalizes domain errors (`AppError`), Zod validation issues, and PostgreSQL SQLSTATE codes:

| Layer / Condition | HTTP Status | Behavior |
|-------------------|-------------|----------|
| Zod validation / malformed UUID (`22P02`) / FK error (`23503`) | `400` | `{ error, details? }` |
| Auth / expired or revoked token | `401` | `{ error }` (`api-client` auto-refreshes once, then clears session) |
| RBAC `requireRole(...)` mismatch | `403` | `{ error }` |
| RLS / not found | `404` | `{ error }` when row invisible or missing |
| Unique violation (`23505`) / stock check (`23514`) / duplicate SKU | `409` | `{ error }` |
| SaaS plan limit exceeded | `403` / `402` | `PlanLimitError` |
| Auth rate limiting (`@fastify/rate-limit`) | `429` | `{ error }` |

---

## Related docs

- [API reference](./api.md)
- [Database & RLS](./database.md)
- [README](../README.md)
