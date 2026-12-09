import type {
  CashShift,
  Category,
  Location,
  Order,
  Payment,
  Product,
  Tenant,
  User,
} from "@pos/types";
import type {
  cashShifts as cashShiftsTable,
  categories as categoriesTable,
  locations as locationsTable,
  orders as ordersTable,
  payments as paymentsTable,
  products as productsTable,
  tenants as tenantsTable,
  users as usersTable,
} from "@pos/database";

type DbTenant = typeof tenantsTable.$inferSelect;
type DbLocation = typeof locationsTable.$inferSelect;
type DbUser = typeof usersTable.$inferSelect;
type DbCategory = typeof categoriesTable.$inferSelect;
type DbProduct = typeof productsTable.$inferSelect;
type DbOrder = typeof ordersTable.$inferSelect;
type DbPayment = typeof paymentsTable.$inferSelect;
type DbCashShift = typeof cashShiftsTable.$inferSelect;

export function mapTenant(row: DbTenant): Tenant {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    plan: row.plan,
    status: row.status,
    currency: row.currency,
    locale: row.locale,
    timezone: row.timezone,
    taxRateBps: row.taxRateBps,
    taxInclusive: row.taxInclusive,
    receiptHeader: row.receiptHeader,
    receiptFooter: row.receiptFooter,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapLocation(row: DbLocation): Location {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    code: row.code,
    address: row.address,
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapUser(row: DbUser): User {
  return {
    id: row.id,
    tenantId: row.tenantId,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapCategory(row: DbCategory): Category {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapProduct(
  row: DbProduct,
  category?: DbCategory | null,
): Product {
  return {
    id: row.id,
    tenantId: row.tenantId,
    categoryId: row.categoryId,
    name: row.name,
    sku: row.sku,
    price: row.price,
    stockQty: row.stockQty,
    lowStockThreshold: row.lowStockThreshold,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    category: category ? mapCategory(category) : null,
  };
}

export function mapOrder(row: DbOrder): Order {
  return {
    id: row.id,
    tenantId: row.tenantId,
    locationId: row.locationId,
    shiftId: row.shiftId,
    cashierId: row.cashierId,
    status: row.status,
    subtotal: row.subtotal,
    tax: row.tax,
    total: row.total,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapPayment(row: DbPayment): Payment {
  return {
    id: row.id,
    tenantId: row.tenantId,
    orderId: row.orderId,
    shiftId: row.shiftId,
    method: row.method,
    amountCents: row.amountCents,
    tenderedCents: row.tenderedCents,
    changeCents: row.changeCents,
    externalRef: row.externalRef,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapCashShift(row: DbCashShift): CashShift {
  return {
    id: row.id,
    tenantId: row.tenantId,
    locationId: row.locationId,
    cashierId: row.cashierId,
    status: row.status,
    openingFloatCents: row.openingFloatCents,
    expectedCashCents: row.expectedCashCents,
    countedCashCents: row.countedCashCents,
    varianceCents: row.varianceCents,
    notes: row.notes,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
  };
}
