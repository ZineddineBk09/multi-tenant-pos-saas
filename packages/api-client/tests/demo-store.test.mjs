import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  ApiClientError,
  apiFetch,
  buildDemoProductsCsv,
  isDemoMode,
  logout,
  resetDemoData,
  setOnUnauthorized,
} from "../dist/index.js";

describe("@pos/api-client browser demo mode", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_DEMO_MODE = "true";
    setOnUnauthorized(() => {});
    resetDemoData();
  });

  it("enforces auth, tenant isolation, and RBAC roles", async () => {
    assert.equal(isDemoMode(), true);

    await assert.rejects(
      () => apiFetch("/auth/me"),
      (err) => err instanceof ApiClientError && err.status === 401,
    );

    const acmeLogin = await apiFetch("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        tenantSlug: "acme-retail",
        email: "owner@acme.demo",
        password: "demo1234",
      }),
    });
    assert.equal(acmeLogin.tenant.slug, "acme-retail");

    const acmeProducts = await apiFetch("/products?limit=50");
    assert.equal(acmeProducts.total, 20);
    const acmeFirstId = acmeProducts.data[0].id;

    // Switch tenant -> cannot read Acme products
    await apiFetch("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        tenantSlug: "corner-cafe",
        email: "owner@cafe.demo",
        password: "demo1234",
      }),
    });
    const cafeProducts = await apiFetch("/products?limit=50");
    assert.equal(cafeProducts.total, 10);

    await assert.rejects(
      () => apiFetch(`/products/${acmeFirstId}`),
      (err) => err instanceof ApiClientError && err.status === 404,
    );

    // Switch to cashier -> blocked from catalog mutations
    await apiFetch("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        tenantSlug: "acme-retail",
        email: "cashier@acme.demo",
        password: "demo1234",
      }),
    });
    await assert.rejects(
      () =>
        apiFetch("/products", {
          method: "POST",
          body: JSON.stringify({ name: "Blocked", sku: "BLK-1", price: "5.00", stockQty: 5 }),
        }),
      (err) => err instanceof ApiClientError && err.status === 403,
    );
  });

  it("supports idempotent split-tender checkout, shifts, voids, PIN switch, CSV, and reset", async () => {
    await apiFetch("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        tenantSlug: "acme-retail",
        email: "owner@acme.demo",
        password: "demo1234",
      }),
    });

    const shift = await apiFetch("/shifts/open", {
      method: "POST",
      body: JSON.stringify({ openingFloatCents: 10000 }),
    });
    assert.equal(shift.status, "open");

    const productsRes = await apiFetch("/products?q=Wireless%20Mouse");
    const mouse = productsRes.data[0];
    const startStock = mouse.stockQty;

    // Order total for 2 x $29.99 = $59.98 + 8% ($4.80) = $64.78 (6478 cents)
    const orderPayload = {
      items: [
        { productId: mouse.id, quantity: 1 },
        { productId: mouse.id, quantity: 1 },
      ],
      payments: [
        { method: "cash", amountCents: 3000, tenderedCents: 4000 },
        { method: "card", amountCents: 3478 },
      ],
    };

    const order = await apiFetch("/orders", {
      method: "POST",
      headers: { "Idempotency-Key": "demo-idem-1" },
      body: JSON.stringify(orderPayload),
    });
    assert.equal(order.total, "64.78");
    assert.equal(order.payments.length, 2);
    assert.equal(order.payments[0].changeCents, 1000);

    // Same Idempotency-Key replays cached order without double-deducting
    const replay = await apiFetch("/orders", {
      method: "POST",
      headers: { "Idempotency-Key": "demo-idem-1" },
      body: JSON.stringify(orderPayload),
    });
    assert.equal(replay.id, order.id);

    const updatedMouse = await apiFetch(`/products/${mouse.id}`);
    assert.equal(updatedMouse.stockQty, startStock - 2);

    // Different payload with same key -> 409
    await assert.rejects(
      () =>
        apiFetch("/orders", {
          method: "POST",
          headers: { "Idempotency-Key": "demo-idem-1" },
          body: JSON.stringify({ items: [{ productId: mouse.id, quantity: 3 }] }),
        }),
      (err) => err instanceof ApiClientError && err.status === 409,
    );

    const closedShift = await apiFetch(`/shifts/${shift.id}/close`, {
      method: "POST",
      body: JSON.stringify({ countedCashCents: 13000, notes: "Balanced" }),
    });
    assert.equal(closedShift.expectedCashCents, 13000);
    assert.equal(closedShift.varianceCents, 0);

    // Void restores stock
    const voided = await apiFetch(`/orders/${order.id}/void`, {
      method: "POST",
      body: JSON.stringify({ reason: "Customer cancelled" }),
    });
    assert.equal(voided.status, "cancelled");
    const restoredMouse = await apiFetch(`/products/${mouse.id}`);
    assert.equal(restoredMouse.stockQty, startStock);

    // CSV import & formula-safe CSV export
    const csvImport = await apiFetch("/products/import", {
      method: "POST",
      body: JSON.stringify({
        rows: [
          {
            name: "=MALICIOUS()",
            sku: "CSV-001",
            price: "19.99",
            stockQty: 12,
            categoryName: "Imported",
          },
        ],
      }),
    });
    assert.equal(csvImport.created, 1);
    const csv = buildDemoProductsCsv();
    assert.match(csv, /'=MALICIOUS\(\)/);

    // PIN switch to cashier
    const switched = await apiFetch("/auth/pin-switch", {
      method: "POST",
      body: JSON.stringify({ pin: "5678" }),
    });
    assert.equal(switched.user.role, "cashier");

    // Signup new workspace
    const signup = await apiFetch("/auth/register", {
      method: "POST",
      body: JSON.stringify({
        tenantName: "Demo Bakery",
        tenantSlug: "demo-bakery",
        ownerName: "Baker Bob",
        email: "bob@bakery.demo",
        password: "password123",
      }),
    });
    assert.equal(signup.tenant.slug, "demo-bakery");

    const analytics = await apiFetch("/analytics/summary");
    assert.equal(analytics.totalOrderCount, 0);

    await logout();
    resetDemoData();
    await assert.rejects(
      () =>
        apiFetch("/auth/login", {
          method: "POST",
          body: JSON.stringify({
            tenantSlug: "demo-bakery",
            email: "bob@bakery.demo",
            password: "password123",
          }),
        }),
      (err) => err instanceof ApiClientError && err.status === 401,
    );
  });
});
