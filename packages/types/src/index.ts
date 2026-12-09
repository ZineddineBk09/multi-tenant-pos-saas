export * from "./money.js";

export type UserRole = "owner" | "manager" | "cashier";

export type TenantStatus = "active" | "suspended";

export type TenantPlan = "starter" | "pro" | "enterprise";

export interface PlanLimits {
  maxLocations: number;
  maxProducts: number;
  maxUsers: number;
}

export const PLAN_LIMITS: Record<string, PlanLimits> = {
  starter: { maxLocations: 1, maxProducts: 100, maxUsers: 3 },
  pro: { maxLocations: 10, maxProducts: 5000, maxUsers: 50 },
  enterprise: { maxLocations: 100, maxProducts: 100000, maxUsers: 1000 },
};

export type OrderStatus =
  | "pending"
  | "completed"
  | "cancelled"
  | "refunded"
  | "partially_refunded";

export type PaymentMethod = "cash" | "card" | "other";

export type ShiftStatus = "open" | "closed";

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  plan: string;
  status: TenantStatus;
  currency: string;
  locale: string;
  timezone: string;
  taxRateBps: number;
  taxInclusive: boolean;
  receiptHeader: string | null;
  receiptFooter: string | null;
  createdAt: string;
}

export interface Location {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  address: string | null;
  isDefault: boolean;
  createdAt: string;
}

export interface InventoryLevel {
  id: string;
  tenantId: string;
  locationId: string;
  productId: string;
  stockQty: number;
  updatedAt: string;
}

export interface User {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  hasPin: boolean;
  createdAt: string;
}

export interface Category {
  id: string;
  tenantId: string;
  name: string;
  createdAt: string;
}

export interface Product {
  id: string;
  tenantId: string;
  categoryId: string | null;
  name: string;
  sku: string;
  price: string;
  stockQty: number;
  lowStockThreshold: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  category?: Category | null;
}

export interface InventoryMovement {
  id: string;
  tenantId: string;
  locationId: string | null;
  productId: string;
  actorId: string | null;
  orderId: string | null;
  delta: number;
  reason: string;
  createdAt: string;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  tenantId: string;
  quantity: number;
  refundedQty: number;
  unitPrice: string;
  discountCents: number;
  productName: string;
}

export interface Refund {
  id: string;
  tenantId: string;
  orderId: string;
  actorId: string;
  amountCents: number;
  method: PaymentMethod;
  reason: string;
  createdAt: string;
}

export interface Payment {
  id: string;
  tenantId: string;
  orderId: string;
  shiftId: string | null;
  method: PaymentMethod;
  amountCents: number;
  tenderedCents: number | null;
  changeCents: number;
  externalRef: string | null;
  createdAt: string;
}

export interface CashShift {
  id: string;
  tenantId: string;
  locationId: string;
  cashierId: string;
  status: ShiftStatus;
  openingFloatCents: number;
  expectedCashCents: number | null;
  countedCashCents: number | null;
  varianceCents: number | null;
  notes: string | null;
  openedAt: string;
  closedAt: string | null;
}

export interface Customer {
  id: string;
  tenantId: string;
  name: string;
  email: string | null;
  phone: string | null;
  taxExempt: boolean;
  loyaltyPoints: number;
  createdAt: string;
}

export interface Order {
  id: string;
  tenantId: string;
  locationId: string | null;
  shiftId: string | null;
  customerId: string | null;
  cashierId: string;
  status: OrderStatus;
  subtotal: string;
  discountCents: number;
  tax: string;
  total: string;
  refundedAmountCents: number;
  voidReason: string | null;
  cancelledAt: string | null;
  createdAt: string;
  items?: OrderItem[];
  payments?: Payment[];
  refunds?: Refund[];
}

export interface AnalyticsSummary {
  todayRevenueCents: number;
  todayOrderCount: number;
  todayAvgTicketCents: number;
  totalRevenueCents: number;
  totalOrderCount: number;
  lowStockProducts: Array<{
    id: string;
    name: string;
    sku: string;
    stockQty: number;
    lowStockThreshold: number;
  }>;
  topProducts: Array<{
    productId: string;
    productName: string;
    unitsSold: number;
    revenueCents: number;
  }>;
}

export interface AuthResponse {
  user: User;
  tenant: Tenant;
}

export interface ApiError {
  error: string;
  details?: unknown;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
}
