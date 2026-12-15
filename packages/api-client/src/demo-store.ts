import {
  PLAN_LIMITS,
  calculateTaxCents,
  centsToDecimalString,
  parsePriceToCents,
  type AnalyticsSummary,
  type AuthResponse,
  type CashShift,
  type Category,
  type Customer,
  type InventoryLevel,
  type InventoryMovement,
  type Location,
  type Order,
  type OrderItem,
  type Payment,
  type PaymentMethod,
  type Product,
  type Refund,
  type Tenant,
  type User,
  type UserRole,
} from "@pos/types";

const DEMO_STORAGE_KEY = "pos_demo_store_v1";
const DEMO_PASSWORD = "demo1234";

interface DemoUserRecord extends User {
  password: string;
  pin?: string | null;
}

interface DemoIdempotencyRecord {
  tenantId: string;
  key: string;
  fingerprint: string;
  orderId: string;
}

interface DemoDatabase {
  sessionUserId: string | null;
  tenants: Tenant[];
  locations: Location[];
  users: DemoUserRecord[];
  categories: Category[];
  products: Product[];
  inventoryLevels: InventoryLevel[];
  inventoryMovements: InventoryMovement[];
  cashShifts: CashShift[];
  customers: Customer[];
  orders: Order[];
  idempotencyKeys: DemoIdempotencyRecord[];
}

export class DemoApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
    this.name = "DemoApiError";
  }
}

let memoryFallback: string | null = null;

function readRawStore(): string | null {
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage.getItem(DEMO_STORAGE_KEY);
  }
  return memoryFallback;
}

function writeRawStore(serialized: string): void {
  if (typeof window !== "undefined" && window.localStorage) {
    window.localStorage.setItem(DEMO_STORAGE_KEY, serialized);
  }
  memoryFallback = serialized;
}

function uuid(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function createSeedDatabase(): DemoDatabase {
  const now = new Date().toISOString();
  const acmeId = "10000000-0000-4000-8000-000000000001";
  const cafeId = "10000000-0000-4000-8000-000000000002";
  const acmeLocId = "20000000-0000-4000-8000-000000000001";
  const cafeLocId = "20000000-0000-4000-8000-000000000002";
  const acmeOwnerId = "30000000-0000-4000-8000-000000000001";
  const acmeManagerId = "30000000-0000-4000-8000-000000000002";
  const acmeCashierId = "30000000-0000-4000-8000-000000000003";
  const cafeOwnerId = "30000000-0000-4000-8000-000000000004";

  const catElec = "40000000-0000-4000-8000-000000000001";
  const catAcc = "40000000-0000-4000-8000-000000000002";
  const catOff = "40000000-0000-4000-8000-000000000003";
  const catBev = "40000000-0000-4000-8000-000000000004";
  const catPas = "40000000-0000-4000-8000-000000000005";

  const categories: Category[] = [
    { id: catElec, tenantId: acmeId, name: "Electronics", createdAt: now },
    { id: catAcc, tenantId: acmeId, name: "Accessories", createdAt: now },
    { id: catOff, tenantId: acmeId, name: "Office", createdAt: now },
    { id: catBev, tenantId: cafeId, name: "Beverages", createdAt: now },
    { id: catPas, tenantId: cafeId, name: "Pastries", createdAt: now },
  ];

  const acmeSeedProducts = [
    { name: "Wireless Mouse", sku: "ACM-001", price: "29.99", stockQty: 45, catId: catElec },
    { name: "Mechanical Keyboard", sku: "ACM-002", price: "89.99", stockQty: 22, catId: catElec },
    { name: "USB-C Hub", sku: "ACM-003", price: "49.99", stockQty: 18, catId: catAcc },
    { name: "HDMI Cable", sku: "ACM-004", price: "12.99", stockQty: 100, catId: catAcc },
    { name: "Laptop Stand", sku: "ACM-005", price: "39.99", stockQty: 30, catId: catOff },
    { name: "Webcam HD", sku: "ACM-006", price: "59.99", stockQty: 15, catId: catElec },
    { name: "Desk Lamp", sku: "ACM-007", price: "34.99", stockQty: 8, catId: catOff },
    { name: 'Monitor 27"', sku: "ACM-008", price: "299.99", stockQty: 12, catId: catElec },
    { name: "Phone Stand", sku: "ACM-009", price: "14.99", stockQty: 3, catId: catAcc },
    { name: "Notebook Pack", sku: "ACM-010", price: "9.99", stockQty: 200, catId: catOff },
    { name: "Pen Set", sku: "ACM-011", price: "7.99", stockQty: 150, catId: catOff },
    { name: "Sticky Notes", sku: "ACM-012", price: "4.99", stockQty: 4, catId: catOff },
    { name: "Bluetooth Speaker", sku: "ACM-013", price: "79.99", stockQty: 20, catId: catElec },
    { name: "Power Strip", sku: "ACM-014", price: "24.99", stockQty: 35, catId: catAcc },
    { name: "Cable Organizer", sku: "ACM-015", price: "11.99", stockQty: 60, catId: catAcc },
    { name: "Ergonomic Chair", sku: "ACM-016", price: "399.99", stockQty: 5, catId: catOff },
    { name: "Standing Desk", sku: "ACM-017", price: "549.99", stockQty: 3, catId: catOff },
    { name: "Headphones", sku: "ACM-018", price: "129.99", stockQty: 25, catId: catElec },
    { name: "Tablet Case", sku: "ACM-019", price: "19.99", stockQty: 40, catId: catAcc },
    { name: "Screen Cleaner", sku: "ACM-020", price: "8.99", stockQty: 2, catId: catAcc },
  ];

  const cafeSeedProducts = [
    { name: "Espresso", sku: "CAF-001", price: "3.50", stockQty: 999, catId: catBev },
    { name: "Latte", sku: "CAF-002", price: "4.50", stockQty: 999, catId: catBev },
    { name: "Cappuccino", sku: "CAF-003", price: "4.25", stockQty: 999, catId: catBev },
    { name: "Cold Brew", sku: "CAF-004", price: "4.00", stockQty: 50, catId: catBev },
    { name: "Croissant", sku: "CAF-005", price: "3.25", stockQty: 20, catId: catPas },
    { name: "Muffin", sku: "CAF-006", price: "2.75", stockQty: 15, catId: catPas },
    { name: "Bagel", sku: "CAF-007", price: "2.50", stockQty: 25, catId: catPas },
    { name: "Danish", sku: "CAF-008", price: "3.00", stockQty: 4, catId: catPas },
    { name: "Hot Tea", sku: "CAF-009", price: "3.00", stockQty: 999, catId: catBev },
    { name: "Iced Tea", sku: "CAF-010", price: "3.25", stockQty: 80, catId: catBev },
  ];

  const products: Product[] = [
    ...acmeSeedProducts.map((p, i) => ({
      id: `50000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      tenantId: acmeId,
      categoryId: p.catId,
      name: p.name,
      sku: p.sku,
      price: p.price,
      stockQty: p.stockQty,
      lowStockThreshold: 5,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    })),
    ...cafeSeedProducts.map((p, i) => ({
      id: `50000000-0000-4000-8000-${String(i + 101).padStart(12, "0")}`,
      tenantId: cafeId,
      categoryId: p.catId,
      name: p.name,
      sku: p.sku,
      price: p.price,
      stockQty: p.stockQty,
      lowStockThreshold: 5,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    })),
  ];

  const sampleOrderId = "60000000-0000-4000-8000-000000000001";
  const firstProduct = products[0]!;

  return {
    sessionUserId: null,
    tenants: [
      {
        id: acmeId,
        slug: "acme-retail",
        name: "Acme Retail",
        plan: "pro",
        status: "active",
        currency: "USD",
        locale: "en-US",
        timezone: "America/New_York",
        taxRateBps: 800,
        taxInclusive: false,
        receiptHeader: "Acme Retail Store #1",
        receiptFooter: "Thank you for shopping with Acme!",
        createdAt: now,
      },
      {
        id: cafeId,
        slug: "corner-cafe",
        name: "Corner Cafe",
        plan: "starter",
        status: "active",
        currency: "USD",
        locale: "en-US",
        timezone: "America/New_York",
        taxRateBps: 800,
        taxInclusive: false,
        receiptHeader: "Corner Cafe & Bakery",
        receiptFooter: "See you tomorrow morning!",
        createdAt: now,
      },
    ],
    locations: [
      {
        id: acmeLocId,
        tenantId: acmeId,
        name: "Main Flagship",
        code: "MAIN",
        address: "100 Commerce Way",
        isDefault: true,
        createdAt: now,
      },
      {
        id: cafeLocId,
        tenantId: cafeId,
        name: "Downtown Counter",
        code: "MAIN",
        address: "24 Oak Street",
        isDefault: true,
        createdAt: now,
      },
    ],
    users: [
      {
        id: acmeOwnerId,
        tenantId: acmeId,
        email: "owner@acme.demo",
        password: DEMO_PASSWORD,
        name: "Alex Owner",
        role: "owner",
        isActive: true,
        hasPin: true,
        pin: "1234",
        createdAt: now,
      },
      {
        id: acmeManagerId,
        tenantId: acmeId,
        email: "manager@acme.demo",
        password: DEMO_PASSWORD,
        name: "Morgan Manager",
        role: "manager",
        isActive: true,
        hasPin: true,
        pin: "2345",
        createdAt: now,
      },
      {
        id: acmeCashierId,
        tenantId: acmeId,
        email: "cashier@acme.demo",
        password: DEMO_PASSWORD,
        name: "Casey Cashier",
        role: "cashier",
        isActive: true,
        hasPin: true,
        pin: "5678",
        createdAt: now,
      },
      {
        id: cafeOwnerId,
        tenantId: cafeId,
        email: "owner@cafe.demo",
        password: DEMO_PASSWORD,
        name: "Jordan Owner",
        role: "owner",
        isActive: true,
        hasPin: true,
        pin: "1234",
        createdAt: now,
      },
    ],
    categories,
    products,
    inventoryLevels: products.map((p) => ({
      id: uuid(),
      tenantId: p.tenantId,
      locationId: p.tenantId === acmeId ? acmeLocId : cafeLocId,
      productId: p.id,
      stockQty: p.stockQty,
      updatedAt: now,
    })),
    inventoryMovements: [],
    cashShifts: [],
    customers: [
      {
        id: "70000000-0000-4000-8000-000000000001",
        tenantId: acmeId,
        name: "Sam Loyalty",
        email: "sam@example.com",
        phone: "555-0142",
        taxExempt: false,
        loyaltyPoints: 120,
        createdAt: now,
      },
    ],
    orders: [
      {
        id: sampleOrderId,
        tenantId: acmeId,
        locationId: acmeLocId,
        shiftId: null,
        customerId: null,
        cashierId: acmeOwnerId,
        status: "completed",
        subtotal: "29.99",
        discountCents: 0,
        tax: "2.40",
        total: "32.39",
        refundedAmountCents: 0,
        voidReason: null,
        cancelledAt: null,
        createdAt: now,
        items: [
          {
            id: uuid(),
            orderId: sampleOrderId,
            productId: firstProduct.id,
            tenantId: acmeId,
            quantity: 1,
            refundedQty: 0,
            unitPrice: "29.99",
            discountCents: 0,
            productName: firstProduct.name,
          },
        ],
        payments: [
          {
            id: uuid(),
            tenantId: acmeId,
            orderId: sampleOrderId,
            shiftId: null,
            method: "card",
            amountCents: 3239,
            tenderedCents: null,
            changeCents: 0,
            externalRef: "DEMO-TX-001",
            createdAt: now,
          },
        ],
        refunds: [],
      },
    ],
    idempotencyKeys: [],
  };
}

function loadDb(): DemoDatabase {
  const raw = readRawStore();
  if (!raw) {
    const seeded = createSeedDatabase();
    writeRawStore(JSON.stringify(seeded));
    return seeded;
  }
  try {
    return JSON.parse(raw) as DemoDatabase;
  } catch {
    const seeded = createSeedDatabase();
    writeRawStore(JSON.stringify(seeded));
    return seeded;
  }
}

function saveDb(db: DemoDatabase): void {
  writeRawStore(JSON.stringify(db));
}

export function resetDemoData(): void {
  const seeded = createSeedDatabase();
  saveDb(seeded);
}

function toPublicUser(u: DemoUserRecord): User {
  return {
    id: u.id,
    tenantId: u.tenantId,
    email: u.email,
    name: u.name,
    role: u.role,
    isActive: u.isActive,
    hasPin: Boolean(u.pin),
    createdAt: u.createdAt,
  };
}

function requireSession(db: DemoDatabase): { user: DemoUserRecord; tenant: Tenant } {
  if (!db.sessionUserId) {
    throw new DemoApiError("Unauthorized", 401);
  }
  const user = db.users.find((u) => u.id === db.sessionUserId && u.isActive);
  if (!user) {
    db.sessionUserId = null;
    saveDb(db);
    throw new DemoApiError("Unauthorized", 401);
  }
  const tenant = db.tenants.find((t) => t.id === user.tenantId);
  if (!tenant || tenant.status === "suspended") {
    throw new DemoApiError("Tenant unavailable", 403);
  }
  return { user, tenant };
}

function requireRole(user: DemoUserRecord, ...allowed: UserRole[]): void {
  if (!allowed.includes(user.role)) {
    throw new DemoApiError("Forbidden: insufficient role permissions", 403);
  }
}

function parseJsonBody<T>(options: RequestInit): T {
  if (!options.body || typeof options.body !== "string") {
    throw new DemoApiError("Invalid JSON request body", 400);
  }
  try {
    return JSON.parse(options.body) as T;
  } catch {
    throw new DemoApiError("Invalid JSON request body", 400);
  }
}

function getHeader(headers: HeadersInit | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  if (headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  if (Array.isArray(headers)) {
    const pair = headers.find(([k]) => k.toLowerCase() === target);
    return pair?.[1];
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === "string") return v;
  }
  return undefined;
}

function attachCategory(db: DemoDatabase, p: Product): Product {
  const category = p.categoryId
    ? (db.categories.find((c) => c.id === p.categoryId && c.tenantId === p.tenantId) ?? null)
    : null;
  return { ...p, category };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildDemoProductsCsv(): string {
  const db = loadDb();
  const { tenant } = requireSession(db);
  const rows = db.products
    .filter((p) => p.tenantId === tenant.id && p.archivedAt === null)
    .map((p) => attachCategory(db, p));

  const lines = [
    ["name", "sku", "price", "stockQty", "lowStockThreshold", "categoryName"].join(","),
    ...rows.map((p) =>
      [
        escapeCsvCell(p.name),
        escapeCsvCell(p.sku),
        escapeCsvCell(p.price),
        escapeCsvCell(p.stockQty),
        escapeCsvCell(p.lowStockThreshold),
        escapeCsvCell(p.category?.name ?? ""),
      ].join(","),
    ),
  ];
  return lines.join("\n");
}

function handleAuthRoutes(
  db: DemoDatabase,
  method: string,
  pathname: string,
  options: RequestInit,
): unknown {
  if (method === "POST" && pathname === "/auth/login") {
    const body = parseJsonBody<{ email: string; password: string; tenantSlug: string }>(options);
    const tenant = db.tenants.find((t) => t.slug === body.tenantSlug?.trim().toLowerCase());
    if (!tenant) throw new DemoApiError("Invalid credentials", 401);
    if (tenant.status === "suspended") throw new DemoApiError("Workspace is suspended", 403);

    const user = db.users.find(
      (u) =>
        u.tenantId === tenant.id &&
        u.email.toLowerCase() === body.email?.trim().toLowerCase(),
    );
    if (!user || !user.isActive || user.password !== body.password) {
      throw new DemoApiError("Invalid credentials", 401);
    }
    db.sessionUserId = user.id;
    saveDb(db);
    return { user: toPublicUser(user), tenant } satisfies AuthResponse;
  }

  if (method === "POST" && pathname === "/auth/register") {
    const body = parseJsonBody<{
      tenantName: string;
      tenantSlug: string;
      ownerName: string;
      email: string;
      password: string;
    }>(options);
    const slug = body.tenantSlug?.trim().toLowerCase();
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
      throw new DemoApiError("Store slug must contain lowercase letters, numbers, or hyphens", 400);
    }
    if (db.tenants.some((t) => t.slug === slug)) {
      throw new DemoApiError("Workspace slug is already taken", 409);
    }
    if (!body.password || body.password.length < 8) {
      throw new DemoApiError("Password must be at least 8 characters", 400);
    }
    const now = new Date().toISOString();
    const tenant: Tenant = {
      id: uuid(),
      slug,
      name: body.tenantName.trim(),
      plan: "starter",
      status: "active",
      currency: "USD",
      locale: "en-US",
      timezone: "UTC",
      taxRateBps: 800,
      taxInclusive: false,
      receiptHeader: body.tenantName.trim(),
      receiptFooter: "Thank you for your business!",
      createdAt: now,
    };
    const location: Location = {
      id: uuid(),
      tenantId: tenant.id,
      name: "Main Store",
      code: "MAIN",
      address: null,
      isDefault: true,
      createdAt: now,
    };
    const owner: DemoUserRecord = {
      id: uuid(),
      tenantId: tenant.id,
      email: body.email.trim().toLowerCase(),
      password: body.password,
      name: body.ownerName.trim(),
      role: "owner",
      isActive: true,
      hasPin: true,
      pin: "1234",
      createdAt: now,
    };
    db.tenants.push(tenant);
    db.locations.push(location);
    db.users.push(owner);
    db.sessionUserId = owner.id;
    saveDb(db);
    return { user: toPublicUser(owner), tenant } satisfies AuthResponse;
  }

  if (method === "POST" && pathname === "/auth/pin-switch") {
    const body = parseJsonBody<{ tenantSlug?: string; pin: string }>(options);
    let tenantId: string | undefined;
    if (db.sessionUserId) {
      tenantId = db.users.find((u) => u.id === db.sessionUserId)?.tenantId;
    }
    if (!tenantId && body.tenantSlug) {
      tenantId = db.tenants.find((t) => t.slug === body.tenantSlug?.trim().toLowerCase())?.id;
    }
    if (!tenantId) throw new DemoApiError("Unauthorized", 401);

    const matched = db.users.find(
      (u) => u.tenantId === tenantId && u.isActive && u.pin === body.pin,
    );
    if (!matched) throw new DemoApiError("Invalid PIN", 401);
    const tenant = db.tenants.find((t) => t.id === tenantId)!;
    db.sessionUserId = matched.id;
    saveDb(db);
    return { user: toPublicUser(matched), tenant } satisfies AuthResponse;
  }

  if (method === "POST" && pathname === "/auth/refresh") {
    const { user, tenant } = requireSession(db);
    return { user: toPublicUser(user), tenant } satisfies AuthResponse;
  }

  if (method === "POST" && pathname === "/auth/logout") {
    db.sessionUserId = null;
    saveDb(db);
    return { success: true };
  }

  if (method === "GET" && pathname === "/auth/me") {
    const { user, tenant } = requireSession(db);
    return { user: toPublicUser(user), tenant };
  }

  return undefined;
}

function handleProductRoutes(
  db: DemoDatabase,
  method: string,
  pathname: string,
  params: URLSearchParams,
  options: RequestInit,
  user: DemoUserRecord,
  tenant: Tenant,
): unknown {
  if (method === "GET" && pathname === "/products") {
    const q = (params.get("q") ?? "").trim().toLowerCase();
    const categoryId = params.get("categoryId") ?? "";
    const limit = Math.min(100, Math.max(1, Number(params.get("limit") ?? 50)));
    const offset = Math.max(0, Number(params.get("offset") ?? 0));

    let items = db.products.filter((p) => p.tenantId === tenant.id && p.archivedAt === null);
    if (q) {
      items = items.filter(
        (p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q),
      );
    }
    if (categoryId) {
      items = items.filter((p) => p.categoryId === categoryId);
    }
    const total = items.length;
    const paged = items.slice(offset, offset + limit).map((p) => attachCategory(db, p));
    return { data: paged, total, pagination: { total, limit, offset } };
  }

  if (method === "GET" && pathname === "/products/search") {
    const q = (params.get("q") ?? "").trim().toLowerCase();
    let items = db.products.filter((p) => p.tenantId === tenant.id && p.archivedAt === null);
    if (q) {
      items = items.filter(
        (p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q),
      );
    }
    return { data: items.slice(0, 20).map((p) => attachCategory(db, p)) };
  }

  if (method === "GET" && pathname === "/products/export.csv") {
    return buildDemoProductsCsv();
  }

  if (method === "POST" && pathname === "/products/import") {
    requireRole(user, "owner", "manager");
    const body = parseJsonBody<{
      rows: Array<{
        name: string;
        sku: string;
        price: string;
        stockQty?: number;
        lowStockThreshold?: number;
        categoryName?: string;
      }>;
    }>(options);
    const now = new Date().toISOString();
    let created = 0;
    let updated = 0;

    for (const row of body.rows ?? []) {
      let categoryId: string | null = null;
      if (row.categoryName?.trim()) {
        const catName = row.categoryName.trim();
        let cat = db.categories.find(
          (c) => c.tenantId === tenant.id && c.name.toLowerCase() === catName.toLowerCase(),
        );
        if (!cat) {
          cat = { id: uuid(), tenantId: tenant.id, name: catName, createdAt: now };
          db.categories.push(cat);
        }
        categoryId = cat.id;
      }

      const existing = db.products.find(
        (p) => p.tenantId === tenant.id && p.archivedAt === null && p.sku === row.sku,
      );
      const formattedPrice = centsToDecimalString(parsePriceToCents(row.price));
      if (existing) {
        existing.name = row.name;
        existing.price = formattedPrice;
        if (typeof row.stockQty === "number" && row.stockQty >= 0) existing.stockQty = row.stockQty;
        if (typeof row.lowStockThreshold === "number") existing.lowStockThreshold = row.lowStockThreshold;
        if (categoryId) existing.categoryId = categoryId;
        existing.updatedAt = now;
        updated++;
      } else {
        const limits = PLAN_LIMITS[tenant.plan] ?? PLAN_LIMITS.starter!;
        const activeCount = db.products.filter(
          (p) => p.tenantId === tenant.id && p.archivedAt === null,
        ).length;
        if (activeCount >= limits.maxProducts) {
          throw new DemoApiError(`Plan limit reached (${limits.maxProducts} products)`, 403);
        }
        db.products.push({
          id: uuid(),
          tenantId: tenant.id,
          categoryId,
          name: row.name,
          sku: row.sku,
          price: formattedPrice,
          stockQty: Math.max(0, row.stockQty ?? 0),
          lowStockThreshold: row.lowStockThreshold ?? 5,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        });
        created++;
      }
    }
    saveDb(db);
    return { created, updated };
  }

  const productMatch = /^\/products\/([^/]+)$/.exec(pathname);
  if (productMatch) {
    const productId = productMatch[1]!;
    const product = db.products.find(
      (p) => p.id === productId && p.tenantId === tenant.id && p.archivedAt === null,
    );
    if (method === "GET") {
      if (!product) throw new DemoApiError("Product not found", 404);
      return attachCategory(db, product);
    }
    if (method === "PATCH") {
      requireRole(user, "owner", "manager");
      if (!product) throw new DemoApiError("Product not found", 404);
      const body = parseJsonBody<Record<string, unknown>>(options);
      if ("stockQty" in body) {
        throw new DemoApiError("Use /inventory/adjust to update stock quantity", 400);
      }
      if (typeof body.sku === "string" && body.sku !== product.sku) {
        const dup = db.products.some(
          (p) => p.tenantId === tenant.id && p.archivedAt === null && p.sku === body.sku,
        );
        if (dup) throw new DemoApiError("SKU already exists", 409);
        product.sku = body.sku;
      }
      if (typeof body.name === "string") product.name = body.name;
      if (typeof body.price === "string" || typeof body.price === "number") {
        product.price = centsToDecimalString(parsePriceToCents(body.price));
      }
      if (typeof body.lowStockThreshold === "number") {
        product.lowStockThreshold = body.lowStockThreshold;
      }
      if (body.categoryId === null || typeof body.categoryId === "string") {
        product.categoryId = body.categoryId;
      }
      product.updatedAt = new Date().toISOString();
      saveDb(db);
      return attachCategory(db, product);
    }
    if (method === "DELETE") {
      requireRole(user, "owner", "manager");
      if (!product) throw new DemoApiError("Product not found", 404);
      product.archivedAt = new Date().toISOString();
      saveDb(db);
      return { success: true };
    }
  }

  if (method === "POST" && pathname === "/products") {
    requireRole(user, "owner", "manager");
    const body = parseJsonBody<{
      name: string;
      sku: string;
      price: string | number;
      stockQty?: number;
      lowStockThreshold?: number;
      categoryId?: string | null;
    }>(options);
    const limits = PLAN_LIMITS[tenant.plan] ?? PLAN_LIMITS.starter!;
    const activeCount = db.products.filter(
      (p) => p.tenantId === tenant.id && p.archivedAt === null,
    ).length;
    if (activeCount >= limits.maxProducts) {
      throw new DemoApiError(`Plan limit reached (${limits.maxProducts} products)`, 403);
    }
    if (
      db.products.some(
        (p) => p.tenantId === tenant.id && p.archivedAt === null && p.sku === body.sku,
      )
    ) {
      throw new DemoApiError("SKU already exists", 409);
    }
    const now = new Date().toISOString();
    const product: Product = {
      id: uuid(),
      tenantId: tenant.id,
      categoryId: body.categoryId ?? null,
      name: body.name,
      sku: body.sku,
      price: centsToDecimalString(parsePriceToCents(body.price)),
      stockQty: Math.max(0, body.stockQty ?? 0),
      lowStockThreshold: body.lowStockThreshold ?? 5,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    db.products.push(product);
    saveDb(db);
    return attachCategory(db, product);
  }

  if (method === "GET" && pathname === "/categories") {
    return { data: db.categories.filter((c) => c.tenantId === tenant.id) };
  }

  if (method === "POST" && pathname === "/categories") {
    requireRole(user, "owner", "manager");
    const body = parseJsonBody<{ name: string }>(options);
    const name = body.name?.trim();
    if (!name) throw new DemoApiError("Category name is required", 400);
    if (
      db.categories.some(
        (c) => c.tenantId === tenant.id && c.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new DemoApiError("Category already exists", 409);
    }
    const created: Category = {
      id: uuid(),
      tenantId: tenant.id,
      name,
      createdAt: new Date().toISOString(),
    };
    db.categories.push(created);
    saveDb(db);
    return created;
  }

  if (method === "POST" && pathname === "/inventory/adjust") {
    requireRole(user, "owner", "manager");
    const body = parseJsonBody<{ productId: string; delta: number; reason: string }>(options);
    const product = db.products.find(
      (p) => p.id === body.productId && p.tenantId === tenant.id && p.archivedAt === null,
    );
    if (!product) throw new DemoApiError("Product not found", 404);
    const nextQty = product.stockQty + body.delta;
    if (nextQty < 0) {
      throw new DemoApiError("Insufficient stock for adjustment", 400);
    }
    product.stockQty = nextQty;
    product.updatedAt = new Date().toISOString();
    db.inventoryMovements.push({
      id: uuid(),
      tenantId: tenant.id,
      locationId: null,
      productId: product.id,
      actorId: user.id,
      orderId: null,
      delta: body.delta,
      reason: body.reason || "Manual adjustment",
      createdAt: new Date().toISOString(),
    });
    saveDb(db);
    return attachCategory(db, product);
  }

  return undefined;
}

function handleOrderAndShiftRoutes(
  db: DemoDatabase,
  method: string,
  pathname: string,
  params: URLSearchParams,
  options: RequestInit,
  user: DemoUserRecord,
  tenant: Tenant,
): unknown {
  if (method === "GET" && pathname === "/orders") {
    const limit = Math.min(100, Math.max(1, Number(params.get("limit") ?? 50)));
    const offset = Math.max(0, Number(params.get("offset") ?? 0));
    const status = params.get("status");
    let list = db.orders.filter((o) => o.tenantId === tenant.id);
    if (status) list = list.filter((o) => o.status === status);
    list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      data: list.slice(offset, offset + limit),
      total: list.length,
    };
  }

  if (method === "POST" && pathname === "/orders") {
    const body = parseJsonBody<{
      items: Array<{ productId: string; quantity: number }>;
      discountCents?: number;
      customerId?: string | null;
      payments?: Array<{
        method: PaymentMethod;
        amountCents: number;
        tenderedCents?: number | null;
      }>;
    }>(options);

    if (!body.items || body.items.length === 0) {
      throw new DemoApiError("Cart cannot be empty", 400);
    }

    const idemKey = getHeader(options.headers, "Idempotency-Key");
    const fingerprint = JSON.stringify(body);
    if (idemKey) {
      const existing = db.idempotencyKeys.find(
        (k) => k.tenantId === tenant.id && k.key === idemKey,
      );
      if (existing) {
        if (existing.fingerprint !== fingerprint) {
          throw new DemoApiError("Idempotency-Key reused with different payload", 409);
        }
        const cachedOrder = db.orders.find((o) => o.id === existing.orderId);
        if (cachedOrder) return cachedOrder;
      }
    }

    const aggregated = new Map<string, number>();
    for (const item of body.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new DemoApiError("Item quantity must be a positive integer", 400);
      }
      aggregated.set(item.productId, (aggregated.get(item.productId) ?? 0) + item.quantity);
    }

    const lockedProducts = new Map<string, Product>();
    let subtotalCents = 0;

    for (const [productId, qty] of aggregated.entries()) {
      const prod = db.products.find(
        (p) => p.id === productId && p.tenantId === tenant.id && p.archivedAt === null,
      );
      if (!prod) throw new DemoApiError(`Product ${productId} not found`, 404);
      if (prod.stockQty < qty) {
        throw new DemoApiError(`Insufficient stock for ${prod.name}`, 409);
      }
      lockedProducts.set(productId, prod);
      subtotalCents += parsePriceToCents(prod.price) * qty;
    }

    const discountCents = Math.min(subtotalCents, Math.max(0, body.discountCents ?? 0));
    const netSubtotalCents = subtotalCents - discountCents;
    const customer = body.customerId
      ? db.customers.find((c) => c.id === body.customerId && c.tenantId === tenant.id)
      : undefined;
    const taxCents = customer?.taxExempt
      ? 0
      : calculateTaxCents(netSubtotalCents, tenant.taxRateBps, tenant.taxInclusive);
    const totalCents = tenant.taxInclusive ? netSubtotalCents : netSubtotalCents + taxCents;

    const now = new Date().toISOString();
    const orderId = uuid();
    const openShift = db.cashShifts.find(
      (s) => s.tenantId === tenant.id && s.cashierId === user.id && s.status === "open",
    );
    const defaultLoc =
      db.locations.find((l) => l.tenantId === tenant.id && l.isDefault) ??
      db.locations.find((l) => l.tenantId === tenant.id);

    const paymentInputs =
      body.payments && body.payments.length > 0
        ? body.payments
        : [{ method: "card" as PaymentMethod, amountCents: totalCents }];

    const paidTotal = paymentInputs.reduce((acc, p) => acc + p.amountCents, 0);
    if (paidTotal < totalCents) {
      throw new DemoApiError("Payment total is less than order total", 400);
    }

    const payments: Payment[] = paymentInputs.map((p) => {
      const tendered = p.tenderedCents ?? p.amountCents;
      const change = p.method === "cash" ? Math.max(0, tendered - p.amountCents) : 0;
      return {
        id: uuid(),
        tenantId: tenant.id,
        orderId,
        shiftId: openShift?.id ?? null,
        method: p.method,
        amountCents: p.amountCents,
        tenderedCents: p.method === "cash" ? tendered : null,
        changeCents: change,
        externalRef: p.method === "card" ? `DEMO-${orderId.slice(0, 6).toUpperCase()}` : null,
        createdAt: now,
      };
    });

    const items: OrderItem[] = [];
    for (const [productId, qty] of aggregated.entries()) {
      const prod = lockedProducts.get(productId)!;
      prod.stockQty -= qty;
      prod.updatedAt = now;
      db.inventoryMovements.push({
        id: uuid(),
        tenantId: tenant.id,
        locationId: defaultLoc?.id ?? null,
        productId,
        actorId: user.id,
        orderId,
        delta: -qty,
        reason: "Sale",
        createdAt: now,
      });
      items.push({
        id: uuid(),
        orderId,
        productId,
        tenantId: tenant.id,
        quantity: qty,
        refundedQty: 0,
        unitPrice: prod.price,
        discountCents: 0,
        productName: prod.name,
      });
    }

    if (customer) {
      customer.loyaltyPoints += Math.floor(totalCents / 100);
    }

    const order: Order = {
      id: orderId,
      tenantId: tenant.id,
      locationId: defaultLoc?.id ?? null,
      shiftId: openShift?.id ?? null,
      customerId: customer?.id ?? null,
      cashierId: user.id,
      status: "completed",
      subtotal: centsToDecimalString(subtotalCents),
      discountCents,
      tax: centsToDecimalString(taxCents),
      total: centsToDecimalString(totalCents),
      refundedAmountCents: 0,
      voidReason: null,
      cancelledAt: null,
      createdAt: now,
      items,
      payments,
      refunds: [],
    };

    db.orders.push(order);
    if (idemKey) {
      db.idempotencyKeys.push({ tenantId: tenant.id, key: idemKey, fingerprint, orderId });
    }
    saveDb(db);
    return order;
  }

  const voidMatch = /^\/orders\/([^/]+)\/void$/.exec(pathname);
  if (method === "POST" && voidMatch) {
    requireRole(user, "owner", "manager");
    const order = db.orders.find((o) => o.id === voidMatch[1] && o.tenantId === tenant.id);
    if (!order) throw new DemoApiError("Order not found", 404);
    if (order.status !== "completed") {
      throw new DemoApiError("Only completed orders can be voided", 409);
    }
    const body = parseJsonBody<{ reason?: string }>(options);
    const now = new Date().toISOString();
    order.status = "cancelled";
    order.voidReason = body.reason ?? "Voided";
    order.cancelledAt = now;

    for (const item of order.items ?? []) {
      const remaining = item.quantity - item.refundedQty;
      if (remaining <= 0) continue;
      const prod = db.products.find((p) => p.id === item.productId && p.tenantId === tenant.id);
      if (prod) {
        prod.stockQty += remaining;
        prod.updatedAt = now;
      }
      db.inventoryMovements.push({
        id: uuid(),
        tenantId: tenant.id,
        locationId: order.locationId,
        productId: item.productId,
        actorId: user.id,
        orderId: order.id,
        delta: remaining,
        reason: `Void: ${order.voidReason}`,
        createdAt: now,
      });
    }
    saveDb(db);
    return order;
  }

  const refundMatch = /^\/orders\/([^/]+)\/refund$/.exec(pathname);
  if (method === "POST" && refundMatch) {
    requireRole(user, "owner", "manager");
    const order = db.orders.find((o) => o.id === refundMatch[1] && o.tenantId === tenant.id);
    if (!order) throw new DemoApiError("Order not found", 404);
    if (order.status === "cancelled" || order.status === "refunded") {
      throw new DemoApiError(`Cannot refund an order that is ${order.status}`, 409);
    }

    const body = parseJsonBody<{
      items?: Array<{ orderItemId: string; quantity: number }>;
      amountCents?: number;
      method?: PaymentMethod;
      reason: string;
    }>(options);

    const orderTotalCents = parsePriceToCents(order.total);
    const remainingRefundable = orderTotalCents - order.refundedAmountCents;
    let refundAmountCents = 0;

    if (body.items && body.items.length > 0) {
      const orderItems = order.items ?? [];
      const itemById = new Map(orderItems.map((i) => [i.id, i]));
      const totalLineNetCents = orderItems.reduce(
        (sum, i) => sum + (parsePriceToCents(i.unitPrice) * i.quantity - i.discountCents),
        0,
      );

      const requestedById = new Map<string, number>();
      for (const reqItem of body.items) {
        requestedById.set(
          reqItem.orderItemId,
          (requestedById.get(reqItem.orderItemId) ?? 0) + reqItem.quantity,
        );
      }

      let refundLineShareCents = 0;
      const now = new Date().toISOString();
      for (const [orderItemId, qty] of requestedById.entries()) {
        const item = itemById.get(orderItemId);
        if (!item) throw new DemoApiError(`Order item ${orderItemId} not found`, 404);
        const remainingQty = item.quantity - item.refundedQty;
        if (qty <= 0 || qty > remainingQty) {
          throw new DemoApiError(
            `Refund quantity (${qty}) exceeds remaining quantity (${remainingQty}) for ${item.productName}`,
            400,
          );
        }
        const lineNet = parsePriceToCents(item.unitPrice) * item.quantity - item.discountCents;
        refundLineShareCents += Math.round((lineNet * qty) / item.quantity);
        item.refundedQty += qty;

        const prod = db.products.find((p) => p.id === item.productId && p.tenantId === tenant.id);
        if (prod) {
          prod.stockQty += qty;
          prod.updatedAt = now;
        }
        db.inventoryMovements.push({
          id: uuid(),
          tenantId: tenant.id,
          locationId: order.locationId,
          productId: item.productId,
          actorId: user.id,
          orderId: order.id,
          delta: qty,
          reason: `Refund: ${body.reason || "Customer refund"}`,
          createdAt: now,
        });
      }

      const allUnitsAfter = orderItems.every((i) => i.refundedQty === i.quantity);
      refundAmountCents = allUnitsAfter
        ? remainingRefundable
        : totalLineNetCents > 0
          ? Math.round((orderTotalCents * refundLineShareCents) / totalLineNetCents)
          : 0;
      refundAmountCents = Math.min(remainingRefundable, Math.max(0, refundAmountCents));
    } else {
      refundAmountCents = body.amountCents ?? remainingRefundable;
    }

    if (refundAmountCents <= 0 || refundAmountCents > remainingRefundable) {
      throw new DemoApiError("Invalid refund amount", 400);
    }

    const refund: Refund = {
      id: uuid(),
      tenantId: tenant.id,
      orderId: order.id,
      actorId: user.id,
      amountCents: refundAmountCents,
      method: body.method ?? "cash",
      reason: body.reason || "Customer refund",
      createdAt: new Date().toISOString(),
    };
    order.refundedAmountCents += refundAmountCents;
    order.status = order.refundedAmountCents >= orderTotalCents ? "refunded" : "partially_refunded";
    order.refunds = [...(order.refunds ?? []), refund];
    saveDb(db);
    return order;
  }

  const orderMatch = /^\/orders\/([^/]+)$/.exec(pathname);
  if (method === "GET" && orderMatch) {
    const order = db.orders.find((o) => o.id === orderMatch[1] && o.tenantId === tenant.id);
    if (!order) throw new DemoApiError("Order not found", 404);
    return order;
  }

  if (method === "GET" && pathname === "/shifts/current") {
    const shift =
      db.cashShifts.find(
        (s) => s.tenantId === tenant.id && s.cashierId === user.id && s.status === "open",
      ) ?? null;
    return { shift };
  }

  if (method === "GET" && pathname === "/shifts") {
    return {
      data: db.cashShifts
        .filter((s) => s.tenantId === tenant.id)
        .sort((a, b) => b.openedAt.localeCompare(a.openedAt)),
    };
  }

  if (method === "POST" && pathname === "/shifts/open") {
    const existing = db.cashShifts.find(
      (s) => s.tenantId === tenant.id && s.cashierId === user.id && s.status === "open",
    );
    if (existing) throw new DemoApiError("A cash shift is already open", 409);
    const body = parseJsonBody<{ openingFloatCents: number; locationId?: string }>(options);
    const loc =
      (body.locationId &&
        db.locations.find((l) => l.id === body.locationId && l.tenantId === tenant.id)) ||
      db.locations.find((l) => l.tenantId === tenant.id && l.isDefault) ||
      db.locations.find((l) => l.tenantId === tenant.id);

    const shift: CashShift = {
      id: uuid(),
      tenantId: tenant.id,
      locationId: loc?.id ?? uuid(),
      cashierId: user.id,
      status: "open",
      openingFloatCents: Math.max(0, body.openingFloatCents ?? 0),
      expectedCashCents: null,
      countedCashCents: null,
      varianceCents: null,
      notes: null,
      openedAt: new Date().toISOString(),
      closedAt: null,
    };
    db.cashShifts.push(shift);
    saveDb(db);
    return shift;
  }

  const closeShiftMatch = /^\/shifts\/([^/]+)\/close$/.exec(pathname);
  if (method === "POST" && closeShiftMatch) {
    const shift = db.cashShifts.find(
      (s) => s.id === closeShiftMatch[1] && s.tenantId === tenant.id,
    );
    if (!shift) throw new DemoApiError("Shift not found", 404);
    if (shift.status !== "open") throw new DemoApiError("Shift already closed", 409);
    const body = parseJsonBody<{ countedCashCents: number; notes?: string | null }>(options);

    const cashDelta = db.orders
      .filter((o) => o.tenantId === tenant.id && o.shiftId === shift.id && o.status === "completed")
      .flatMap((o) => o.payments ?? [])
      .filter((p) => p.method === "cash")
      .reduce((acc, p) => acc + p.amountCents, 0);

    const expected = shift.openingFloatCents + cashDelta;
    const counted = Math.max(0, body.countedCashCents ?? 0);
    shift.status = "closed";
    shift.expectedCashCents = expected;
    shift.countedCashCents = counted;
    shift.varianceCents = counted - expected;
    shift.notes = body.notes ?? null;
    shift.closedAt = new Date().toISOString();
    saveDb(db);
    return shift;
  }

  return undefined;
}

function handleAdminAndAnalyticsRoutes(
  db: DemoDatabase,
  method: string,
  pathname: string,
  params: URLSearchParams,
  options: RequestInit,
  user: DemoUserRecord,
  tenant: Tenant,
): unknown {
  if (method === "GET" && pathname === "/users") {
    requireRole(user, "owner", "manager");
    return {
      data: db.users.filter((u) => u.tenantId === tenant.id).map(toPublicUser),
    };
  }

  if (method === "POST" && pathname === "/users") {
    requireRole(user, "owner", "manager");
    const body = parseJsonBody<{
      name: string;
      email: string;
      password: string;
      role: UserRole;
      pin?: string;
    }>(options);
    const limits = PLAN_LIMITS[tenant.plan] ?? PLAN_LIMITS.starter!;
    const activeUsers = db.users.filter((u) => u.tenantId === tenant.id && u.isActive).length;
    if (activeUsers >= limits.maxUsers) {
      throw new DemoApiError(`Plan limit reached (${limits.maxUsers} active users)`, 403);
    }
    const email = body.email.trim().toLowerCase();
    if (db.users.some((u) => u.tenantId === tenant.id && u.email.toLowerCase() === email)) {
      throw new DemoApiError("Email already exists in workspace", 409);
    }
    const created: DemoUserRecord = {
      id: uuid(),
      tenantId: tenant.id,
      email,
      password: body.password,
      name: body.name.trim(),
      role: body.role,
      isActive: true,
      hasPin: Boolean(body.pin),
      pin: body.pin ?? null,
      createdAt: new Date().toISOString(),
    };
    db.users.push(created);
    saveDb(db);
    return toPublicUser(created);
  }

  const userMatch = /^\/users\/([^/]+)$/.exec(pathname);
  if (method === "PATCH" && userMatch) {
    requireRole(user, "owner", "manager");
    const target = db.users.find((u) => u.id === userMatch[1] && u.tenantId === tenant.id);
    if (!target) throw new DemoApiError("User not found", 404);
    const body = parseJsonBody<{ role?: UserRole; isActive?: boolean; pin?: string | null }>(options);
    if (body.role) target.role = body.role;
    if (typeof body.isActive === "boolean") target.isActive = body.isActive;
    if (body.pin !== undefined) {
      target.pin = body.pin;
      target.hasPin = Boolean(body.pin);
    }
    saveDb(db);
    return toPublicUser(target);
  }

  if (method === "GET" && pathname === "/settings") {
    return tenant;
  }

  if (method === "PATCH" && pathname === "/settings") {
    requireRole(user, "owner");
    const body = parseJsonBody<Partial<Tenant>>(options);
    if (typeof body.name === "string" && body.name.trim()) tenant.name = body.name.trim();
    if (typeof body.currency === "string") tenant.currency = body.currency.toUpperCase();
    if (typeof body.locale === "string") tenant.locale = body.locale;
    if (typeof body.timezone === "string") tenant.timezone = body.timezone;
    if (typeof body.taxRateBps === "number" && body.taxRateBps >= 0 && body.taxRateBps <= 5000) {
      tenant.taxRateBps = body.taxRateBps;
    }
    if (typeof body.taxInclusive === "boolean") tenant.taxInclusive = body.taxInclusive;
    if (body.receiptHeader !== undefined) tenant.receiptHeader = body.receiptHeader;
    if (body.receiptFooter !== undefined) tenant.receiptFooter = body.receiptFooter;
    saveDb(db);
    return tenant;
  }

  if (method === "GET" && pathname === "/customers") {
    const q = (params.get("q") ?? "").trim().toLowerCase();
    let list = db.customers.filter((c) => c.tenantId === tenant.id);
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.email?.toLowerCase().includes(q) ?? false) ||
          (c.phone?.toLowerCase().includes(q) ?? false),
      );
    }
    return { data: list, total: list.length };
  }

  if (method === "POST" && pathname === "/customers") {
    const body = parseJsonBody<{
      name: string;
      email?: string | null;
      phone?: string | null;
      taxExempt?: boolean;
    }>(options);
    const customer: Customer = {
      id: uuid(),
      tenantId: tenant.id,
      name: body.name.trim(),
      email: body.email ?? null,
      phone: body.phone ?? null,
      taxExempt: Boolean(body.taxExempt),
      loyaltyPoints: 0,
      createdAt: new Date().toISOString(),
    };
    db.customers.push(customer);
    saveDb(db);
    return customer;
  }

  const customerMatch = /^\/customers\/([^/]+)$/.exec(pathname);
  if (customerMatch) {
    const customer = db.customers.find((c) => c.id === customerMatch[1] && c.tenantId === tenant.id);
    if (method === "PATCH") {
      requireRole(user, "owner", "manager");
      if (!customer) throw new DemoApiError("Customer not found", 404);
      const body = parseJsonBody<Partial<Customer>>(options);
      if (typeof body.name === "string" && body.name.trim()) customer.name = body.name.trim();
      if (body.email !== undefined) customer.email = body.email;
      if (body.phone !== undefined) customer.phone = body.phone;
      if (typeof body.taxExempt === "boolean") customer.taxExempt = body.taxExempt;
      saveDb(db);
      return customer;
    }
    if (method === "DELETE") {
      requireRole(user, "owner", "manager");
      if (!customer) throw new DemoApiError("Customer not found", 404);
      db.customers = db.customers.filter((c) => c.id !== customer.id);
      saveDb(db);
      return { success: true };
    }
  }

  if (method === "GET" && pathname === "/locations") {
    return { data: db.locations.filter((l) => l.tenantId === tenant.id) };
  }

  if (method === "POST" && pathname === "/locations") {
    requireRole(user, "owner", "manager");
    const body = parseJsonBody<{ name: string; code: string; address?: string | null }>(options);
    const limits = PLAN_LIMITS[tenant.plan] ?? PLAN_LIMITS.starter!;
    const currentCount = db.locations.filter((l) => l.tenantId === tenant.id).length;
    if (currentCount >= limits.maxLocations) {
      throw new DemoApiError(`Plan limit reached (${limits.maxLocations} locations)`, 403);
    }
    const code = body.code.trim().toUpperCase();
    if (db.locations.some((l) => l.tenantId === tenant.id && l.code.toUpperCase() === code)) {
      throw new DemoApiError("Location code already exists", 409);
    }
    const loc: Location = {
      id: uuid(),
      tenantId: tenant.id,
      name: body.name.trim(),
      code,
      address: body.address ?? null,
      isDefault: false,
      createdAt: new Date().toISOString(),
    };
    db.locations.push(loc);
    saveDb(db);
    return loc;
  }

  const locInvMatch = /^\/locations\/([^/]+)\/inventory$/.exec(pathname);
  if (method === "GET" && locInvMatch) {
    const loc = db.locations.find((l) => l.id === locInvMatch[1] && l.tenantId === tenant.id);
    if (!loc) throw new DemoApiError("Location not found", 404);
    const items = db.products
      .filter((p) => p.tenantId === tenant.id && p.archivedAt === null)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => {
        const lvl = db.inventoryLevels.find(
          (il) => il.tenantId === tenant.id && il.locationId === loc.id && il.productId === p.id,
        );
        return {
          productId: p.id,
          name: p.name,
          sku: p.sku,
          stockQty: lvl?.stockQty ?? (loc.isDefault ? p.stockQty : 0),
          lowStockThreshold: p.lowStockThreshold,
        };
      });
    return { location: loc, items };
  }

  if (method === "POST" && pathname === "/inventory/transfer") {
    requireRole(user, "owner", "manager");
    const body = parseJsonBody<{
      fromLocationId: string;
      toLocationId: string;
      productId: string;
      quantity: number;
      reason?: string;
    }>(options);
    if (body.fromLocationId === body.toLocationId) {
      throw new DemoApiError("Source and destination locations must differ", 400);
    }
    const fromLoc = db.locations.find(
      (l) => l.id === body.fromLocationId && l.tenantId === tenant.id,
    );
    const toLoc = db.locations.find((l) => l.id === body.toLocationId && l.tenantId === tenant.id);
    if (!fromLoc || !toLoc) throw new DemoApiError("Location not found", 404);

    const product = db.products.find(
      (p) => p.id === body.productId && p.tenantId === tenant.id && p.archivedAt === null,
    );
    if (!product) throw new DemoApiError("Product not found", 404);

    const now = new Date().toISOString();
    let fromLvl = db.inventoryLevels.find(
      (il) =>
        il.tenantId === tenant.id &&
        il.locationId === fromLoc.id &&
        il.productId === product.id,
    );
    if (!fromLvl) {
      fromLvl = {
        id: uuid(),
        tenantId: tenant.id,
        locationId: fromLoc.id,
        productId: product.id,
        stockQty: fromLoc.isDefault ? product.stockQty : 0,
        updatedAt: now,
      };
      db.inventoryLevels.push(fromLvl);
    }
    if (fromLvl.stockQty < body.quantity) {
      throw new DemoApiError("Insufficient stock at source location", 400);
    }
    fromLvl.stockQty -= body.quantity;
    fromLvl.updatedAt = now;

    let toLvl = db.inventoryLevels.find(
      (il) =>
        il.tenantId === tenant.id &&
        il.locationId === toLoc.id &&
        il.productId === product.id,
    );
    if (!toLvl) {
      toLvl = {
        id: uuid(),
        tenantId: tenant.id,
        locationId: toLoc.id,
        productId: product.id,
        stockQty: 0,
        updatedAt: now,
      };
      db.inventoryLevels.push(toLvl);
    }
    toLvl.stockQty += body.quantity;
    toLvl.updatedAt = now;

    db.inventoryMovements.push(
      {
        id: uuid(),
        tenantId: tenant.id,
        locationId: fromLoc.id,
        productId: product.id,
        actorId: user.id,
        orderId: null,
        delta: -body.quantity,
        reason: body.reason || `Transfer out to ${toLoc.code}`,
        createdAt: now,
      },
      {
        id: uuid(),
        tenantId: tenant.id,
        locationId: toLoc.id,
        productId: product.id,
        actorId: user.id,
        orderId: null,
        delta: body.quantity,
        reason: body.reason || `Transfer in from ${fromLoc.code}`,
        createdAt: now,
      },
    );
    saveDb(db);
    return { fromStockQty: fromLvl.stockQty, toStockQty: toLvl.stockQty };
  }

  if (method === "GET" && pathname === "/analytics/summary") {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const activeOrders = db.orders.filter(
      (o) => o.tenantId === tenant.id && o.status !== "cancelled",
    );
    const todayOrders = activeOrders.filter((o) => o.createdAt.startsWith(todayPrefix));

    const sumNetCents = (list: Order[]) =>
      list.reduce((acc, o) => acc + Math.max(0, parsePriceToCents(o.total) - o.refundedAmountCents), 0);

    const todayRevenueCents = sumNetCents(todayOrders);
    const totalRevenueCents = sumNetCents(activeOrders);

    const lowStockProducts = db.products
      .filter(
        (p) =>
          p.tenantId === tenant.id &&
          p.archivedAt === null &&
          p.stockQty <= p.lowStockThreshold,
      )
      .slice(0, 10)
      .map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        stockQty: p.stockQty,
        lowStockThreshold: p.lowStockThreshold,
      }));

    const productTotals = new Map<
      string,
      { productId: string; productName: string; unitsSold: number; revenueCents: number }
    >();
    for (const order of activeOrders) {
      for (const item of order.items ?? []) {
        const netQty = item.quantity - item.refundedQty;
        if (netQty <= 0) continue;
        const entry = productTotals.get(item.productId) ?? {
          productId: item.productId,
          productName: item.productName,
          unitsSold: 0,
          revenueCents: 0,
        };
        entry.unitsSold += netQty;
        entry.revenueCents += parsePriceToCents(item.unitPrice) * netQty;
        productTotals.set(item.productId, entry);
      }
    }

    const topProducts = [...productTotals.values()]
      .sort((a, b) => b.revenueCents - a.revenueCents)
      .slice(0, 5);

    const summary: AnalyticsSummary = {
      todayRevenueCents,
      todayOrderCount: todayOrders.length,
      todayAvgTicketCents:
        todayOrders.length > 0 ? Math.round(todayRevenueCents / todayOrders.length) : 0,
      totalRevenueCents,
      totalOrderCount: activeOrders.length,
      lowStockProducts,
      topProducts,
    };
    return summary;
  }

  return undefined;
}

export async function handleDemoFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const [pathname, rawQuery = ""] = path.split("?");
  const cleanPath = pathname || "/";
  const params = new URLSearchParams(rawQuery);
  const db = loadDb();

  const authResult = handleAuthRoutes(db, method, cleanPath, options);
  if (authResult !== undefined) return authResult as T;

  const { user, tenant } = requireSession(db);

  const productResult = handleProductRoutes(db, method, cleanPath, params, options, user, tenant);
  if (productResult !== undefined) return productResult as T;

  const orderResult = handleOrderAndShiftRoutes(db, method, cleanPath, params, options, user, tenant);
  if (orderResult !== undefined) return orderResult as T;

  const adminResult = handleAdminAndAnalyticsRoutes(
    db,
    method,
    cleanPath,
    params,
    options,
    user,
    tenant,
  );
  if (adminResult !== undefined) return adminResult as T;

  throw new DemoApiError(`Demo route not implemented: ${method} ${cleanPath}`, 404);
}
