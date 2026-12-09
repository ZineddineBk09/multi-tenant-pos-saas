import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertRlsEnforced,
  client,
  closeDb,
  db,
  eq,
  inventoryMovements,
  products,
  sql,
  tenants,
  users,
  withTenantContext,
} from "@pos/database";
import { buildApp } from "../index.js";

function extractCookies(setCookies: Array<{ name: string; value: string }>) {
  return Object.fromEntries(setCookies.map((c) => [c.name, c.value]));
}

describe("POS API integration: RLS, RBAC, Auth & Inventory Concurrency", () => {
  let app: FastifyInstance;
  const suffix = randomUUID().slice(0, 8);
  let tenantAId = "";
  let tenantBId = "";
  const tenantASlug = `test-a-${suffix}`;
  const tenantBSlug = `test-b-${suffix}`;
  let tenantAProductId = "";
  let tenantBProductId = "";
  let tenantBOrderId = "";

  beforeAll(async () => {
    app = await buildApp();
    const passwordHash = await bcrypt.hash("test-pass-1234", 10);

    const [tA] = await db
      .insert(tenants)
      .values({ slug: tenantASlug, name: `Tenant A ${suffix}`, plan: "pro" })
      .returning();
    const [tB] = await db
      .insert(tenants)
      .values({ slug: tenantBSlug, name: `Tenant B ${suffix}`, plan: "starter" })
      .returning();

    if (!tA || !tB) throw new Error("Failed to seed test tenants");
    tenantAId = tA.id;
    tenantBId = tB.id;

    await withTenantContext(tenantAId, async (tx) => {
      await tx.insert(users).values([
        {
          tenantId: tenantAId,
          email: `owner-${suffix}@a.test`,
          passwordHash,
          name: "Owner A",
          role: "owner",
        },
        {
          tenantId: tenantAId,
          email: `cashier-${suffix}@a.test`,
          passwordHash,
          name: "Cashier A",
          role: "cashier",
        },
      ]);

      const [prodA] = await tx
        .insert(products)
        .values({
          tenantId: tenantAId,
          name: `Widget A ${suffix}`,
          sku: `W-A-${suffix}`,
          price: "10.00",
          stockQty: 3,
        })
        .returning();
      if (!prodA) throw new Error("Failed to create product A");
      tenantAProductId = prodA.id;
    });

    await withTenantContext(tenantBId, async (tx) => {
      const [ownerB] = await tx
        .insert(users)
        .values({
          tenantId: tenantBId,
          email: `owner-${suffix}@b.test`,
          passwordHash,
          name: "Owner B",
          role: "owner",
        })
        .returning();

      const [prodB] = await tx
        .insert(products)
        .values({
          tenantId: tenantBId,
          name: `Secret B ${suffix}`,
          sku: `S-B-${suffix}`,
          price: "25.00",
          stockQty: 10,
        })
        .returning();

      if (!ownerB || !prodB) throw new Error("Failed to seed tenant B");
      tenantBProductId = prodB.id;
    });

    const loginB = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@b.test`,
        password: "test-pass-1234",
        tenantSlug: tenantBSlug,
      },
    });
    expect(loginB.statusCode).toBe(200);
    const orderB = await app.inject({
      method: "POST",
      url: "/orders",
      cookies: extractCookies(loginB.cookies),
      payload: { items: [{ productId: tenantBProductId, quantity: 1 }] },
    });
    expect(orderB.statusCode).toBe(201);
    tenantBOrderId = orderB.json().id;
  });

  afterAll(async () => {
    if (tenantAId) await db.delete(tenants).where(eq(tenants.id, tenantAId));
    if (tenantBId) await db.delete(tenants).where(eq(tenants.id, tenantBId));
    await app.close();
    await closeDb();
  });

  it("enforces PostgreSQL RLS isolation at the database and HTTP layers", async () => {
    const [roleInfo] = await client`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user
    `;
    expect(roleInfo?.rolsuper).toBe(false);
    expect(roleInfo?.rolbypassrls).toBe(false);

    await expect(assertRlsEnforced()).resolves.toBeUndefined();

    // Querying products without tenant context must return 0 rows cleanly (no 22P02)
    const noCtxRows = await db.select().from(products);
    expect(noCtxRows).toHaveLength(0);

    // Tenant A context cannot see Tenant B product
    const tenantARows = await withTenantContext(tenantAId, async (tx) =>
      tx.select().from(products).where(eq(products.id, tenantBProductId)),
    );
    expect(tenantARows).toHaveLength(0);

    const loginA = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const cookiesA = extractCookies(loginA.cookies);

    const crossProd = await app.inject({
      method: "GET",
      url: `/products/${tenantBProductId}`,
      cookies: cookiesA,
    });
    expect(crossProd.statusCode).toBe(404);

    const crossOrder = await app.inject({
      method: "GET",
      url: `/orders/${tenantBOrderId}`,
      cookies: cookiesA,
    });
    expect(crossOrder.statusCode).toBe(404);
  });

  it("blocks tenant enumeration and enforces RBAC roles", async () => {
    const tenantsRes = await app.inject({ method: "GET", url: "/tenants" });
    expect(tenantsRes.statusCode).toBe(404);

    const cashierLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `cashier-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    expect(cashierLogin.statusCode).toBe(200);
    const cashierCookies = extractCookies(cashierLogin.cookies);

    const createRes = await app.inject({
      method: "POST",
      url: "/products",
      cookies: cashierCookies,
      payload: { name: "Blocked", sku: `BLK-${suffix}`, price: "5.00" },
    });
    expect(createRes.statusCode).toBe(403);

    const deleteRes = await app.inject({
      method: "DELETE",
      url: `/products/${tenantAProductId}`,
      cookies: cashierCookies,
    });
    expect(deleteRes.statusCode).toBe(403);

    const adjustRes = await app.inject({
      method: "POST",
      url: "/inventory/adjust",
      cookies: cashierCookies,
      payload: { productId: tenantAProductId, delta: 5, reason: "Unauthorized" },
    });
    expect(adjustRes.statusCode).toBe(403);

    const listRes = await app.inject({
      method: "GET",
      url: "/products",
      cookies: cashierCookies,
    });
    expect(listRes.statusCode).toBe(200);
  });

  it("rotates refresh tokens, revokes sessions on logout, and rejects weak prod JWT_SECRET", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.JWT_SECRET;
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "change-me-in-production-use-a-long-random-string";
    await expect(buildApp()).rejects.toThrow(/JWT_SECRET/);
    process.env.NODE_ENV = prevEnv;
    process.env.JWT_SECRET = prevSecret;

    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const cookies = extractCookies(loginRes.cookies);
    expect(cookies.pos_access_token).toBeTruthy();
    expect(cookies.pos_refresh_token).toBeTruthy();

    const refreshRes = await app.inject({
      method: "POST",
      url: "/auth/refresh",
      cookies,
    });
    expect(refreshRes.statusCode).toBe(200);
    const rotatedCookies = extractCookies(refreshRes.cookies);

    // Replaying the old refresh token must fail
    const replayRes = await app.inject({
      method: "POST",
      url: "/auth/refresh",
      cookies,
    });
    expect(replayRes.statusCode).toBe(401);

    // Logging out all sessions bumps tokenVersion and immediately invalidates access cookie
    const logoutRes = await app.inject({
      method: "POST",
      url: "/auth/logout",
      cookies: rotatedCookies,
      payload: { allSessions: true },
    });
    expect(logoutRes.statusCode).toBe(204);

    const meAfterLogout = await app.inject({
      method: "GET",
      url: "/auth/me",
      cookies: rotatedCookies,
    });
    expect(meAfterLogout.statusCode).toBe(401);
  });

  it("prevents duplicate-item overselling and concurrent stock races", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const cookies = extractCookies(loginRes.cookies);

    // Duplicate item lines exceeding stockQty (2 + 2 > 3)
    const dupRes = await app.inject({
      method: "POST",
      url: "/orders",
      cookies,
      payload: {
        items: [
          { productId: tenantAProductId, quantity: 2 },
          { productId: tenantAProductId, quantity: 2 },
        ],
      },
    });
    expect(dupRes.statusCode).toBe(409);

    // 5 concurrent orders of qty 1 against stock 3 -> exactly 3 succeed, 2 fail
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        app.inject({
          method: "POST",
          url: "/orders",
          cookies,
          payload: { items: [{ productId: tenantAProductId, quantity: 1 }] },
        }),
      ),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(3);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(2);

    // Stock cannot go negative via /inventory/adjust
    const negAdjust = await app.inject({
      method: "POST",
      url: "/inventory/adjust",
      cookies,
      payload: { productId: tenantAProductId, delta: -1, reason: "Shrinkage" },
    });
    expect(negAdjust.statusCode).toBe(409);

    // Verify inventory_movements recorded all 3 sales
    const [mvSummary] = await withTenantContext(tenantAId, async (tx) =>
      tx
        .select({
          count: sql<number>`count(*)::int`,
          sumDelta: sql<number>`coalesce(sum(${inventoryMovements.delta}), 0)::int`,
        })
        .from(inventoryMovements)
        .where(eq(inventoryMovements.productId, tenantAProductId)),
    );
    expect(mvSummary).toEqual({ count: 3, sumDelta: -3 });
  });

  it("validates params/queries, escapes LIKE wildcards, paginates, and maps DB errors cleanly", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const cookies = extractCookies(loginRes.cookies);

    const badProdId = await app.inject({
      method: "GET",
      url: "/products/not-a-uuid",
      cookies,
    });
    expect(badProdId.statusCode).toBe(400);

    const badOrderId = await app.inject({
      method: "GET",
      url: "/orders/not-a-uuid",
      cookies,
    });
    expect(badOrderId.statusCode).toBe(400);

    // Duplicate SKU returns 409 Conflict instead of 500
    const dupSku = await app.inject({
      method: "POST",
      url: "/products",
      cookies,
      payload: {
        name: "Duplicate SKU",
        sku: `W-A-${suffix}`,
        price: "9.99",
      },
    });
    expect(dupSku.statusCode).toBe(409);

    // Empty PATCH returns 400; PATCH ignores/disallows direct stockQty bypass when empty
    const emptyPatch = await app.inject({
      method: "PATCH",
      url: `/products/${tenantAProductId}`,
      cookies,
      payload: { stockQty: 999 },
    });
    expect(emptyPatch.statusCode).toBe(400);

    // Escaped wildcard '%' must not match Widget A
    const wildcardSearch = await app.inject({
      method: "GET",
      url: "/products?q=%25&limit=10&offset=0",
      cookies,
    });
    expect(wildcardSearch.statusCode).toBe(200);
    expect(wildcardSearch.json().data).toHaveLength(0);
    expect(wildcardSearch.json().total).toBe(0);

    const liveRes = await app.inject({
      method: "GET",
      url: "/health/live",
      headers: { "x-request-id": "trace-123" },
    });
    expect(liveRes.statusCode).toBe(200);
    expect(liveRes.headers["x-request-id"]).toBe("trace-123");

    const readyRes = await app.inject({ method: "GET", url: "/health/ready" });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json()).toEqual({ status: "ready", db: "ok" });

    // In production mode, localhost origins are not allowed unless explicitly configured
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.JWT_SECRET;
    const prevCors = process.env.CORS_ORIGIN;
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "prod-test-secret-minimum-32-characters-long";
    process.env.CORS_ORIGIN = "https://pos.example.com";
    const prodApp = await buildApp();
    const blockedCors = await prodApp.inject({
      method: "OPTIONS",
      url: "/health/live",
      headers: {
        origin: "http://localhost:3000",
        "access-control-request-method": "GET",
      },
    });
    expect(blockedCors.headers["access-control-allow-origin"]).toBeUndefined();
    const allowedCors = await prodApp.inject({
      method: "OPTIONS",
      url: "/health/live",
      headers: {
        origin: "https://pos.example.com",
        "access-control-request-method": "GET",
      },
    });
    expect(allowedCors.headers["access-control-allow-origin"]).toBe("https://pos.example.com");
    await prodApp.close();
    process.env.NODE_ENV = prevEnv;
    process.env.JWT_SECRET = prevSecret;
    process.env.CORS_ORIGIN = prevCors;
  });

  it("supports Idempotency-Key replay/conflict, soft deletes sold products, and records movement actor/order", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const cookies = extractCookies(loginRes.cookies);

    const createRes = await app.inject({
      method: "POST",
      url: "/products",
      cookies,
      payload: {
        name: "Idempotent Item",
        sku: `IDEM-${suffix}`,
        price: "15.00",
        stockQty: 5,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdProd = createRes.json();

    const idemKey = `key-${suffix}`;
    const order1 = await app.inject({
      method: "POST",
      url: "/orders",
      cookies,
      headers: { "idempotency-key": idemKey },
      payload: { items: [{ productId: createdProd.id, quantity: 2 }] },
    });
    expect(order1.statusCode).toBe(201);

    // Replay same key + payload -> returns exact same order without deducting stock again
    const order2 = await app.inject({
      method: "POST",
      url: "/orders",
      cookies,
      headers: { "idempotency-key": idemKey },
      payload: { items: [{ productId: createdProd.id, quantity: 2 }] },
    });
    expect(order2.statusCode).toBe(201);
    expect(order2.json().id).toBe(order1.json().id);

    // Reuse same key with different payload -> 409 Conflict
    const orderConflict = await app.inject({
      method: "POST",
      url: "/orders",
      cookies,
      headers: { "idempotency-key": idemKey },
      payload: { items: [{ productId: createdProd.id, quantity: 3 }] },
    });
    expect(orderConflict.statusCode).toBe(409);

    // Verify stock is 3 (5 - 2, not 5 - 4) and movements have actorId & orderId
    const prodCheck = await app.inject({
      method: "GET",
      url: `/products/${createdProd.id}`,
      cookies,
    });
    expect(prodCheck.json().stockQty).toBe(3);

    const mvs = await withTenantContext(tenantAId, async (tx) =>
      tx
        .select()
        .from(inventoryMovements)
        .where(eq(inventoryMovements.productId, createdProd.id)),
    );
    expect(mvs).toHaveLength(2); // Initial stock (+5) + Sale (-2)
    expect(mvs.some((m) => m.orderId === order1.json().id && m.actorId !== null)).toBe(true);

    // Soft delete the sold product -> must succeed (not 500 FK error) and hide from catalog
    const delRes = await app.inject({
      method: "DELETE",
      url: `/products/${createdProd.id}`,
      cookies,
    });
    expect(delRes.statusCode).toBe(200);

    const afterDel = await app.inject({
      method: "GET",
      url: `/products/${createdProd.id}`,
      cookies,
    });
    expect(afterDel.statusCode).toBe(404);

    // SKU can be reused for a fresh active product after archiving
    const reuseSku = await app.inject({
      method: "POST",
      url: "/products",
      cookies,
      payload: {
        name: "Replacement Item",
        sku: `IDEM-${suffix}`,
        price: "19.99",
        stockQty: 1,
      },
    });
    expect(reuseSku.statusCode).toBe(201);
  });

  it("supports tenant tax settings, multi-location stock transfers, and plan quota enforcement", async () => {
    const loginA = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const cookiesA = extractCookies(loginA.cookies);

    // Update tenant A taxRateBps to 1000 (10%)
    const patchSettings = await app.inject({
      method: "PATCH",
      url: "/settings",
      cookies: cookiesA,
      payload: { taxRateBps: 1000, currency: "EUR" },
    });
    expect(patchSettings.statusCode).toBe(200);
    expect(patchSettings.json().tenant.taxRateBps).toBe(1000);

    // Create a second location on pro tenant A
    const locRes = await app.inject({
      method: "POST",
      url: "/locations",
      cookies: cookiesA,
      payload: { name: "Warehouse North", code: "WH-N" },
    });
    expect(locRes.statusCode).toBe(201);
    const northLocId = locRes.json().id;

    const locsRes = await app.inject({
      method: "GET",
      url: "/locations",
      cookies: cookiesA,
    });
    const mainLoc = locsRes.json().data.find((l: { isDefault: boolean }) => l.isDefault);
    expect(mainLoc).toBeTruthy();

    // Create product with 10 units in default location and transfer 4 to Warehouse North
    const pRes = await app.inject({
      method: "POST",
      url: "/products",
      cookies: cookiesA,
      payload: {
        name: "Transferable Item",
        sku: `TRF-${suffix}`,
        price: "20.00",
        stockQty: 10,
      },
    });
    expect(pRes.statusCode).toBe(201);
    const prodId = pRes.json().id;

    const trfRes = await app.inject({
      method: "POST",
      url: "/inventory/transfer",
      cookies: cookiesA,
      payload: {
        fromLocationId: mainLoc.id,
        toLocationId: northLocId,
        productId: prodId,
        quantity: 4,
      },
    });
    expect(trfRes.statusCode).toBe(200);
    expect(trfRes.json()).toEqual({ fromStockQty: 6, toStockQty: 4 });

    // Order placed on Tenant A applies configured 10% tax (20.00 -> 2.00 tax -> 22.00 total)
    const ordRes = await app.inject({
      method: "POST",
      url: "/orders",
      cookies: cookiesA,
      payload: { items: [{ productId: prodId, quantity: 1 }] },
    });
    expect(ordRes.statusCode).toBe(201);
    expect(ordRes.json().tax).toBe("2.00");
    expect(ordRes.json().total).toBe("22.00");

    // Starter tenant B cannot add a 2nd location (quota = 1)
    const loginB = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@b.test`,
        password: "test-pass-1234",
        tenantSlug: tenantBSlug,
      },
    });
    const cookiesB = extractCookies(loginB.cookies);
    const blockedLoc = await app.inject({
      method: "POST",
      url: "/locations",
      cookies: cookiesB,
      payload: { name: "Extra Branch", code: "BR-2" },
    });
    expect(blockedLoc.statusCode).toBe(403);
  });

  it("supports split-tender payments, change calculation, and cash shift reconciliation", async () => {
    const loginCashier = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `cashier-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const cashierCookies = extractCookies(loginCashier.cookies);

    const loginOwner = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const ownerCookies = extractCookies(loginOwner.cookies);

    // Open cash shift with $100.00 (10000 cents) float
    const openRes = await app.inject({
      method: "POST",
      url: "/shifts/open",
      cookies: cashierCookies,
      payload: { openingFloatCents: 10000 },
    });
    expect(openRes.statusCode).toBe(201);
    const shiftId = openRes.json().id;

    // Duplicate open shift is rejected with 409
    const dupShift = await app.inject({
      method: "POST",
      url: "/shifts/open",
      cookies: cashierCookies,
      payload: { openingFloatCents: 5000 },
    });
    expect(dupShift.statusCode).toBe(409);

    // Create a $10.00 product -> total is $11.00 (1100 cents) under Tenant A's 10% tax
    const prodRes = await app.inject({
      method: "POST",
      url: "/products",
      cookies: ownerCookies,
      payload: {
        name: "Shift Item",
        sku: `SHF-${suffix}`,
        price: "10.00",
        stockQty: 5,
      },
    });
    expect(prodRes.statusCode).toBe(201);
    const prodId = prodRes.json().id;

    // Mismatched payment total is rejected with 400
    const badPay = await app.inject({
      method: "POST",
      url: "/orders",
      cookies: cashierCookies,
      payload: {
        items: [{ productId: prodId, quantity: 1 }],
        payments: [{ method: "cash", amountCents: 500, tenderedCents: 500 }],
      },
    });
    expect(badPay.statusCode).toBe(400);

    // Split tender: 600 cents cash (tendered 1000 -> 400 change) + 500 cents card
    const splitOrder = await app.inject({
      method: "POST",
      url: "/orders",
      cookies: cashierCookies,
      payload: {
        items: [{ productId: prodId, quantity: 1 }],
        payments: [
          { method: "cash", amountCents: 600, tenderedCents: 1000 },
          { method: "card", amountCents: 500, externalRef: "pi_test_123" },
        ],
      },
    });
    expect(splitOrder.statusCode).toBe(201);
    const ord = splitOrder.json();
    expect(ord.shiftId).toBe(shiftId);
    expect(ord.payments).toHaveLength(2);
    const cashPay = ord.payments.find((p: { method: string }) => p.method === "cash");
    expect(cashPay.changeCents).toBe(400);

    // Close shift: expectedCash = 10000 + 600 = 10600; counted 10550 -> variance -50
    const closeRes = await app.inject({
      method: "POST",
      url: `/shifts/${shiftId}/close`,
      cookies: cashierCookies,
      payload: { countedCashCents: 10550, notes: "50 cents short" },
    });
    expect(closeRes.statusCode).toBe(200);
    expect(closeRes.json().expectedCashCents).toBe(10600);
    expect(closeRes.json().varianceCents).toBe(-50);
  });

  it("supports order history, discounts, manager-only voids, and partial/full refunds with stock restock", async () => {
    const loginOwner = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const ownerCookies = extractCookies(loginOwner.cookies);

    const loginCashier = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `cashier-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const cashierCookies = extractCookies(loginCashier.cookies);

    // Reset Tenant A tax to 0% for crisp math in this test, or test with 10% (20.00 - 2.00 discount = 18.00 + 1.80 tax = 19.80)
    const pRes = await app.inject({
      method: "POST",
      url: "/products",
      cookies: ownerCookies,
      payload: {
        name: "Refundable Jacket",
        sku: `RFND-${suffix}`,
        price: "10.00",
        stockQty: 10,
      },
    });
    expect(pRes.statusCode).toBe(201);
    const prodId = pRes.json().id;

    // Order 2 units ($20.00) with $2.00 (200 cents) order discount -> $18.00 + 10% tax ($1.80) = $19.80
    const orderRes = await app.inject({
      method: "POST",
      url: "/orders",
      cookies: cashierCookies,
      payload: {
        discountCents: 200,
        items: [{ productId: prodId, quantity: 2 }],
      },
    });
    expect(orderRes.statusCode).toBe(201);
    const ord = orderRes.json();
    expect(ord.subtotal).toBe("18.00");
    expect(ord.discountCents).toBe(200);
    expect(ord.tax).toBe("1.80");
    expect(ord.total).toBe("19.80");

    // Order history lists the order
    const listRes = await app.inject({
      method: "GET",
      url: "/orders?limit=10&offset=0",
      cookies: cashierCookies,
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data.some((o: { id: string }) => o.id === ord.id)).toBe(true);

    // Cashier cannot refund or void (403)
    const cashierRefund = await app.inject({
      method: "POST",
      url: `/orders/${ord.id}/refund`,
      cookies: cashierCookies,
      payload: {
        items: [{ orderItemId: ord.items[0].id, quantity: 1 }],
        reason: "Unauthorized",
      },
    });
    expect(cashierRefund.statusCode).toBe(403);

    // Manager/Owner partially refunds 1 of 2 units -> stock goes 8 -> 9, status becomes partially_refunded
    const partRefund = await app.inject({
      method: "POST",
      url: `/orders/${ord.id}/refund`,
      cookies: ownerCookies,
      payload: {
        items: [{ orderItemId: ord.items[0].id, quantity: 1 }],
        method: "cash",
        reason: "Customer returned 1",
      },
    });
    expect(partRefund.statusCode).toBe(200);
    expect(partRefund.json().status).toBe("partially_refunded");
    expect(partRefund.json().refundedAmountCents).toBe(990);

    // Remaining 1 unit refunded -> status becomes refunded, stock back to 10
    const fullRefund = await app.inject({
      method: "POST",
      url: `/orders/${ord.id}/refund`,
      cookies: ownerCookies,
      payload: {
        items: [{ orderItemId: ord.items[0].id, quantity: 1 }],
        method: "cash",
        reason: "Customer returned remaining",
      },
    });
    expect(fullRefund.statusCode).toBe(200);
    expect(fullRefund.json().status).toBe("refunded");
    expect(fullRefund.json().refundedAmountCents).toBe(1980);

    // Create a second order and void it -> stock drops 10 -> 9 -> 10, status becomes cancelled
    const voidOrd = await app.inject({
      method: "POST",
      url: "/orders",
      cookies: ownerCookies,
      payload: { items: [{ productId: prodId, quantity: 1 }] },
    });
    expect(voidOrd.statusCode).toBe(201);

    const voidRes = await app.inject({
      method: "POST",
      url: `/orders/${voidOrd.json().id}/void`,
      cookies: ownerCookies,
      payload: { reason: "Mistaken ring-up" },
    });
    expect(voidRes.statusCode).toBe(200);
    expect(voidRes.json().status).toBe("cancelled");

    const prodAfter = await app.inject({
      method: "GET",
      url: `/products/${prodId}`,
      cookies: ownerCookies,
    });
    expect(prodAfter.json().stockQty).toBe(10);
  });

  it("supports customer profiles (tax-exempt & loyalty points) and CSV import/export", async () => {
    const loginOwner = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: {
        email: `owner-${suffix}@a.test`,
        password: "test-pass-1234",
        tenantSlug: tenantASlug,
      },
    });
    const ownerCookies = extractCookies(loginOwner.cookies);

    // Create tax-exempt customer
    const custRes = await app.inject({
      method: "POST",
      url: "/customers",
      cookies: ownerCookies,
      payload: {
        name: "Nonprofit Org",
        email: `org-${suffix}@example.org`,
        taxExempt: true,
      },
    });
    expect(custRes.statusCode).toBe(201);
    const customerId = custRes.json().id;

    // Import CSV with a dangerous formula-like name + category creation
    const importRes = await app.inject({
      method: "POST",
      url: "/products/import",
      cookies: ownerCookies,
      payload: {
        rows: [
          {
            sku: `CSV-${suffix}`,
            name: "=CMD()",
            price: "12.00",
            stockQty: 5,
            lowStockThreshold: 2,
            categoryName: `BulkCat-${suffix}`,
          },
        ],
      },
    });
    expect(importRes.statusCode).toBe(200);
    expect(importRes.json()).toEqual({ created: 1, updated: 0 });

    // Export CSV neutralizes formula injection
    const csvRes = await app.inject({
      method: "GET",
      url: "/products/export.csv",
      cookies: ownerCookies,
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body).toContain("'=CMD()");

    // Order for tax-exempt customer has 0 tax and accrues 12 loyalty points
    const prodList = await app.inject({
      method: "GET",
      url: `/products?q=CSV-${suffix}`,
      cookies: ownerCookies,
    });
    const csvProdId = prodList.json().data[0].id;

    const custOrder = await app.inject({
      method: "POST",
      url: "/orders",
      cookies: ownerCookies,
      payload: {
        customerId,
        items: [{ productId: csvProdId, quantity: 1 }],
      },
    });
    expect(custOrder.statusCode).toBe(201);
    expect(custOrder.json().tax).toBe("0.00");
    expect(custOrder.json().total).toBe("12.00");

    const custList = await app.inject({
      method: "GET",
      url: `/customers?q=Nonprofit`,
      cookies: ownerCookies,
    });
    expect(custList.json().data[0].loyaltyPoints).toBe(12);
  });

  it("supports self-serve tenant signup, staff CRUD with PIN switching, user deactivation, and analytics", async () => {
    const newSlug = `signup-${suffix}`;
    const regRes = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: {
        storeName: "Signup Store",
        tenantSlug: newSlug,
        ownerName: "Sam Founder",
        email: `sam-${suffix}@signup.test`,
        password: "strong-password-123",
        currency: "USD",
        taxRateBps: 500,
      },
    });
    expect(regRes.statusCode).toBe(201);
    const createdTenantId = regRes.json().tenant.id;

    try {
      const ownerCookies = extractCookies(regRes.cookies);

      // Add a cashier with a 4-digit PIN
      const addCashier = await app.inject({
        method: "POST",
        url: "/users",
        cookies: ownerCookies,
        payload: {
          name: "Nina Cashier",
          email: `nina-${suffix}@signup.test`,
          password: "cashier-password-123",
          role: "cashier",
          pin: "4321",
        },
      });
      expect(addCashier.statusCode).toBe(201);
      expect(addCashier.json().hasPin).toBe(true);
      const ninaId = addCashier.json().id;

      // Switch operator via PIN -> active session becomes Nina (cashier)
      const switchRes = await app.inject({
        method: "POST",
        url: "/auth/pin-switch",
        cookies: ownerCookies,
        payload: { pin: "4321" },
      });
      expect(switchRes.statusCode).toBe(200);
      expect(switchRes.json().user.id).toBe(ninaId);
      expect(switchRes.json().user.role).toBe("cashier");
      const ninaCookies = extractCookies(switchRes.cookies);

      // Owner deactivates Nina -> Nina's session is immediately rejected (401)
      const deactivateRes = await app.inject({
        method: "PATCH",
        url: `/users/${ninaId}`,
        cookies: ownerCookies,
        payload: { isActive: false },
      });
      expect(deactivateRes.statusCode).toBe(200);

      const ninaMe = await app.inject({
        method: "GET",
        url: "/auth/me",
        cookies: ninaCookies,
      });
      expect(ninaMe.statusCode).toBe(401);

      // Create a product & sale on the new tenant, then check /analytics/summary
      const prodRes = await app.inject({
        method: "POST",
        url: "/products",
        cookies: ownerCookies,
        payload: {
          name: "Espresso Shot",
          sku: `ESP-${suffix}`,
          price: "4.00",
          stockQty: 3,
          lowStockThreshold: 5,
        },
      });
      expect(prodRes.statusCode).toBe(201);

      const saleRes = await app.inject({
        method: "POST",
        url: "/orders",
        cookies: ownerCookies,
        payload: { items: [{ productId: prodRes.json().id, quantity: 2 }] },
      });
      expect(saleRes.statusCode).toBe(201);

      const analyticsRes = await app.inject({
        method: "GET",
        url: "/analytics/summary",
        cookies: ownerCookies,
      });
      expect(analyticsRes.statusCode).toBe(200);
      const summary = analyticsRes.json();
      expect(summary.todayOrderCount).toBe(1);
      expect(summary.todayRevenueCents).toBe(840); // $8.00 + 5% tax ($0.40) = $8.40
      expect(summary.lowStockProducts).toHaveLength(1);
      expect(summary.topProducts[0].unitsSold).toBe(2);
    } finally {
      await db.delete(tenants).where(eq(tenants.id, createdTenantId));
    }
  });
});
