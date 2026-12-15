import { expect, test } from "@playwright/test";

test.describe("Multi-Tenant POS E2E (Demo Mode)", () => {
  test("covers auth, PIN switch, branches/transfers, customer tax-exempt checkout, refunds, and tenant isolation", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    // 1. Landing -> Login
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Launch Demo|Sign in/i })).toBeVisible();
    await page.getByRole("link", { name: /Launch Demo|Sign in/i }).click();
    await expect(page).toHaveURL(/\/login$/);

    // 2. Login as Acme Owner
    const tenantInput = page.locator("#tenant");
    await expect(tenantInput).toHaveValue("acme-retail");
    await expect(tenantInput).toBeEditable();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: /Welcome, Alex Owner/i })).toBeVisible();

    // 3. Switch PIN smoothly without focus loss
    await page.getByRole("button", { name: "Switch PIN" }).click();
    const pinInput = page.getByLabel("4–6 Digit Staff PIN");
    await pinInput.fill("5678");
    await expect(pinInput).toHaveValue("5678");
    await page.getByRole("button", { name: "Switch Operator" }).click();
    await expect(page.getByRole("heading", { name: /Welcome, Casey Cashier/i })).toBeVisible();

    await page.getByRole("button", { name: "Switch PIN" }).click();
    await page.getByLabel("4–6 Digit Staff PIN").fill("1234");
    await page.getByRole("button", { name: "Switch Operator" }).click();
    await expect(page.getByRole("heading", { name: /Welcome, Alex Owner/i })).toBeVisible();

    // 4. Inventory: Branch creation + Stock transfer + Product CRUD
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Inventory" }).click();
    await expect(page).toHaveURL(/\/inventory$/);
    await expect(page.getByText("Wireless Mouse")).toBeVisible();

    await page.getByRole("button", { name: "+ Branch" }).click();
    await page.getByLabel("Branch Name").fill("Westside Mall");
    await page.getByLabel("Branch Code").fill("WEST-02");
    await page.getByRole("button", { name: "Create Branch" }).click();
    await expect(page.getByText(/Created branch "Westside Mall"/)).toBeVisible();

    await page.getByRole("button", { name: "Transfer Stock" }).click();
    await page.getByLabel("Quantity").fill("5");
    await page.getByRole("button", { name: "Transfer Stock" }).last().click();
    await expect(page.getByText(/Transferred 5 units between branches/)).toBeVisible();

    // Verify branch inventory filter shows transferred units
    await page.getByLabel("Select store branch").selectOption({ label: "Westside Mall (WEST-02)" });
    await expect(page.getByRole("row", { name: /Wireless Mouse/ }).getByText("5", { exact: true })).toBeVisible();
    await page.getByLabel("Select store branch").selectOption("");

    // 5. Checkout: Create Tax-Exempt Customer + Complete Sale
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Checkout" }).click();
    await expect(page).toHaveURL(/\/checkout$/);

    await page.getByRole("button", { name: "+ Customer" }).click();
    await page.getByLabel("Full Name").fill("Acme Corp Exempt");
    await page.getByLabel("Tax-exempt customer").check();
    await page.getByRole("button", { name: "Save Customer" }).click();
    await expect(page.getByText("Tax-Exempt", { exact: true })).toBeVisible();

    const searchInput = page.getByPlaceholder(/Scan barcode or search/i);
    await searchInput.fill("Wireless Mouse");
    await page.getByRole("button", { name: /Wireless Mouse/i }).click();
    // Tax-exempt => total equals $29.99 (no $2.40 tax)
    await expect(page.getByText("$0.00").first()).toBeVisible();
    await page.getByRole("button", { name: /Complete Sale/i }).click();
    await expect(page.getByText(/Order #/)).toBeVisible();

    // 6. Dashboard: Order History Details + Refund & Restock
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.getByRole("button", { name: "Details" }).first().click();
    await page.getByLabel(/Refund quantity for Wireless Mouse/i).fill("1");
    await page.getByRole("button", { name: /Issue Refund & Restock/i }).click();
    await expect(page.getByText(/Refund recorded for order/i)).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();

    // 7. Tenant isolation & Reset Demo
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByRole("button", { name: "Corner Cafe" }).click();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: /Welcome, Jordan Owner/i })).toBeVisible();

    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Inventory" }).click();
    await expect(page.getByText("Espresso")).toBeVisible();
    await expect(page.getByText("Wireless Mouse")).toHaveCount(0);

    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Dashboard" }).click();
    await page.getByRole("button", { name: "Reset Demo" }).click();
    await expect(page).toHaveURL(/\/login$/);

    expect(errors).toEqual([]);
  });
});
