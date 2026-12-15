"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, isDemoMode, logout, resetDemoData } from "@pos/api-client";
import {
  formatCurrency,
  type AnalyticsSummary,
  type Order,
  type OrderStatus,
  type PaymentMethod,
  type Tenant,
  type User,
  type UserRole,
} from "@pos/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DataTable,
  Dialog,
  Input,
  Label,
  PageHeader,
  PosShell,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@pos/ui";

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [staff, setStaff] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [pinInput, setPinInput] = useState("");

  const [staffDialogOpen, setStaffDialogOpen] = useState(false);
  const [staffName, setStaffName] = useState("");
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPassword, setStaffPassword] = useState("");
  const [staffRole, setStaffRole] = useState<UserRole>("cashier");
  const [staffPin, setStaffPin] = useState("");

  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);
  const [taxBpsInput, setTaxBpsInput] = useState("800");
  const [currencyInput, setCurrencyInput] = useState("USD");

  const [orderStatusFilter, setOrderStatusFilter] = useState<"" | OrderStatus>("");
  const [ordersOffset, setOrdersOffset] = useState(0);
  const [ordersTotal, setOrdersTotal] = useState(0);

  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [refundQtys, setRefundQtys] = useState<Record<string, number>>({});
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>("cash");
  const [refundReason, setRefundReason] = useState("Customer return");
  const [refundLoading, setRefundLoading] = useState(false);

  const loadDashboard = useCallback(async () => {
    const me = await apiFetch<{ user: User; tenant: Tenant }>("/auth/me");
    setUser(me.user);
    setTenant(me.tenant);
    setTaxBpsInput(String(me.tenant.taxRateBps));
    setCurrencyInput(me.tenant.currency);

    const orderParams = new URLSearchParams({
      limit: "8",
      offset: String(ordersOffset),
    });
    if (orderStatusFilter) orderParams.set("status", orderStatusFilter);

    const isManager = me.user.role === "owner" || me.user.role === "manager";
    const [analyticsRes, ordersRes, staffRes] = await Promise.all([
      apiFetch<AnalyticsSummary>("/analytics/summary"),
      apiFetch<{ data: Order[]; total?: number }>(`/orders?${orderParams.toString()}`),
      isManager ? apiFetch<{ data: User[] }>("/users") : Promise.resolve({ data: [] }),
    ]);

    setSummary(analyticsRes);
    setOrders(ordersRes.data);
    setOrdersTotal(ordersRes.total ?? ordersRes.data.length);
    setStaff(staffRes.data);
  }, [ordersOffset, orderStatusFilter]);

  useEffect(() => {
    loadDashboard().catch(() => router.push("/login"));
  }, [loadDashboard, router]);

  async function handleLogout() {
    await logout().catch(() => {});
    router.push("/login");
  }

  async function handlePinSwitch(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const res = await apiFetch<{ user: User; tenant: Tenant }>("/auth/pin-switch", {
        method: "POST",
        body: JSON.stringify({ pin: pinInput }),
      });
      setPinInput("");
      setPinDialogOpen(false);
      setNotice(`Switched operator to ${res.user.name} (${res.user.role}).`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "PIN switch failed");
    }
  }

  async function handleCreateStaff(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiFetch("/users", {
        method: "POST",
        body: JSON.stringify({
          name: staffName,
          email: staffEmail,
          password: staffPassword,
          role: staffRole,
          ...(staffPin ? { pin: staffPin } : {}),
        }),
      });
      setStaffName("");
      setStaffEmail("");
      setStaffPassword("");
      setStaffPin("");
      setStaffDialogOpen(false);
      setNotice("Staff member added.");
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create staff");
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiFetch("/settings", {
        method: "PATCH",
        body: JSON.stringify({
          taxRateBps: Number(taxBpsInput),
          currency: currencyInput.toUpperCase(),
        }),
      });
      setSettingsDialogOpen(false);
      setNotice("Store settings updated.");
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update settings");
    }
  }

  async function handleVoidOrder(orderId: string) {
    setError("");
    try {
      await apiFetch(`/orders/${orderId}/void`, {
        method: "POST",
        body: JSON.stringify({ reason: "Voided from dashboard" }),
      });
      setNotice(`Order #${orderId.slice(0, 8)} voided and inventory restored.`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Void failed");
    }
  }

  async function openOrderDetails(orderId: string) {
    setError("");
    try {
      const fullOrder = await apiFetch<Order>(`/orders/${orderId}`);
      setSelectedOrder(fullOrder);
      const initialQtys: Record<string, number> = {};
      for (const item of fullOrder.items ?? []) {
        initialQtys[item.id] = 0;
      }
      setRefundQtys(initialQtys);
      setRefundMethod("cash");
      setRefundReason("Customer return");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load order details");
    }
  }

  async function handleRefundSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOrder) return;
    const items = Object.entries(refundQtys)
      .filter(([, qty]) => qty > 0)
      .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    if (items.length === 0) {
      setError("Select at least 1 item quantity to refund");
      return;
    }

    setRefundLoading(true);
    setError("");
    try {
      const updated = await apiFetch<Order>(`/orders/${selectedOrder.id}/refund`, {
        method: "POST",
        body: JSON.stringify({
          items,
          method: refundMethod,
          reason: refundReason || "Customer return",
        }),
      });
      setSelectedOrder(updated);
      setNotice(`Refund recorded for order #${updated.id.slice(0, 8)} (${updated.status}).`);
      await loadDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refund failed");
    } finally {
      setRefundLoading(false);
    }
  }

  const currency = tenant?.currency ?? "USD";
  const locale = tenant?.locale ?? "en-US";
  const isManager = user?.role === "owner" || user?.role === "manager";

  return (
    <PosShell
      activeNav="dashboard"
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setPinDialogOpen(true)}>
            Switch PIN
          </Button>
          {user?.role === "owner" && (
            <Button size="sm" variant="outline" onClick={() => setSettingsDialogOpen(true)}>
              Store Settings
            </Button>
          )}
          {isDemoMode() && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                resetDemoData();
                router.push("/login");
              }}
            >
              Reset Demo
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={handleLogout}>
            Sign out
          </Button>
        </div>
      }
    >
      <PageHeader
        title={`Welcome${user ? `, ${user.name}` : ""}`}
        description={
          tenant
            ? `${tenant.name} · ${tenant.plan} plan · ${user?.role ?? ""}`
            : "Loading..."
        }
        actions={
          <div className="flex gap-2">
            <a href="/inventory">
              <Button variant="outline">Inventory</Button>
            </a>
            <a href="/checkout">
              <Button>Open Checkout →</Button>
            </a>
          </div>
        }
      />

      {notice && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardDescription>Today&apos;s Revenue</CardDescription>
            <CardTitle>
              {formatCurrency(summary?.todayRevenueCents ?? 0, currency, locale, true)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Today&apos;s Orders</CardDescription>
            <CardTitle>{summary?.todayOrderCount ?? 0}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Average Ticket</CardDescription>
            <CardTitle>
              {formatCurrency(summary?.todayAvgTicketCents ?? 0, currency, locale, true)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader>
            <CardDescription>Low-Stock Alerts</CardDescription>
            <CardTitle>{summary?.lowStockProducts.length ?? 0}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-slate-900">Order History</h2>
            <Select
              aria-label="Filter orders by status"
              value={orderStatusFilter}
              onChange={(e) => {
                setOrdersOffset(0);
                setOrderStatusFilter(e.target.value as "" | OrderStatus);
              }}
              className="w-44"
            >
              <option value="">All statuses</option>
              <option value="completed">Completed</option>
              <option value="partially_refunded">Partially Refunded</option>
              <option value="refunded">Refunded</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>
          <DataTable>
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell>Order</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Total</TableHeaderCell>
                  <TableHeaderCell>Action</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {orders.map((ord) => (
                  <TableRow key={ord.id}>
                    <TableCell className="font-mono text-xs">#{ord.id.slice(0, 8)}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          ord.status === "completed"
                            ? "success"
                            : ord.status === "cancelled"
                              ? "default"
                              : "warning"
                        }
                      >
                        {ord.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div>{formatCurrency(ord.total, currency, locale)}</div>
                      {ord.refundedAmountCents > 0 && (
                        <div className="text-xs text-amber-700">
                          Refunded {formatCurrency(ord.refundedAmountCents, currency, locale, true)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void openOrderDetails(ord.id)}
                        >
                          Details
                        </Button>
                        {isManager && ord.status === "completed" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleVoidOrder(ord.id)}
                          >
                            Void
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {orders.length === 0 && (
                  <TableRow>
                    <TableCell className="text-slate-500">No orders match filter</TableCell>
                    <TableCell>{""}</TableCell>
                    <TableCell>{""}</TableCell>
                    <TableCell>{""}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </DataTable>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
            <span>
              Showing {orders.length === 0 ? 0 : ordersOffset + 1}–{ordersOffset + orders.length} of{" "}
              {ordersTotal}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={ordersOffset === 0}
                onClick={() => setOrdersOffset((prev) => Math.max(0, prev - 8))}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={ordersOffset + 8 >= ordersTotal}
                onClick={() => setOrdersOffset((prev) => prev + 8)}
              >
                Next
              </Button>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div>
            <h2 className="mb-3 text-lg font-semibold text-slate-900">Low-Stock Products</h2>
            <DataTable>
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell>Product</TableHeaderCell>
                    <TableHeaderCell>SKU</TableHeaderCell>
                    <TableHeaderCell>Stock</TableHeaderCell>
                  </tr>
                </TableHead>
                <TableBody>
                  {(summary?.lowStockProducts ?? []).map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-medium">{p.name}</TableCell>
                      <TableCell>{p.sku}</TableCell>
                      <TableCell>
                        <Badge variant="warning">
                          {p.stockQty} / {p.lowStockThreshold}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                  {(summary?.lowStockProducts.length ?? 0) === 0 && (
                    <TableRow>
                      <TableCell className="text-slate-500">All stock levels healthy</TableCell>
                      <TableCell>{""}</TableCell>
                      <TableCell>{""}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </DataTable>
          </div>

          {isManager && (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-semibold text-slate-900">Staff ({staff.length})</h2>
                <Button size="sm" onClick={() => setStaffDialogOpen(true)}>
                  + Add Staff
                </Button>
              </div>
              <Card>
                <CardContent className="divide-y divide-slate-100 pt-4">
                  {staff.map((member) => (
                    <div key={member.id} className="flex items-center justify-between py-2 text-sm">
                      <div>
                        <p className="font-medium">{member.name}</p>
                        <p className="text-xs text-slate-500">{member.email}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {member.hasPin && <Badge variant="success">PIN</Badge>}
                        <Badge>{member.role}</Badge>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </div>

      <Dialog open={pinDialogOpen} onClose={() => setPinDialogOpen(false)} title="Switch Operator by PIN">
        <form onSubmit={handlePinSwitch} className="space-y-4">
          <div>
            <Label htmlFor="pin">4–6 Digit Staff PIN</Label>
            <Input
              id="pin"
              type="password"
              inputMode="numeric"
              pattern="\d{4,6}"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full">
            Switch Operator
          </Button>
        </form>
      </Dialog>

      <Dialog open={staffDialogOpen} onClose={() => setStaffDialogOpen(false)} title="Add Staff Member">
        <form onSubmit={handleCreateStaff} className="space-y-4">
          <div>
            <Label htmlFor="staff-name">Name</Label>
            <Input
              id="staff-name"
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="staff-email">Email</Label>
            <Input
              id="staff-email"
              type="email"
              value={staffEmail}
              onChange={(e) => setStaffEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="staff-password">Password (min 8 chars)</Label>
            <Input
              id="staff-password"
              type="password"
              minLength={8}
              value={staffPassword}
              onChange={(e) => setStaffPassword(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="staff-role">Role</Label>
            <Select
              id="staff-role"
              value={staffRole}
              onChange={(e) => setStaffRole(e.target.value as UserRole)}
            >
              <option value="cashier">Cashier</option>
              <option value="manager">Manager</option>
              {user?.role === "owner" && <option value="owner">Owner</option>}
            </Select>
          </div>
          <div>
            <Label htmlFor="staff-pin">POS Quick-Switch PIN (Optional, 4–6 digits)</Label>
            <Input
              id="staff-pin"
              inputMode="numeric"
              pattern="\d{4,6}"
              value={staffPin}
              onChange={(e) => setStaffPin(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full">
            Create Staff Account
          </Button>
        </form>
      </Dialog>

      <Dialog open={settingsDialogOpen} onClose={() => setSettingsDialogOpen(false)} title="Store Settings">
        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div>
            <Label htmlFor="currency">Currency (3-letter ISO)</Label>
            <Input
              id="currency"
              value={currencyInput}
              maxLength={3}
              onChange={(e) => setCurrencyInput(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="tax-bps">Tax Rate (Basis Points, 800 = 8.00%)</Label>
            <Input
              id="tax-bps"
              type="number"
              min={0}
              max={5000}
              value={taxBpsInput}
              onChange={(e) => setTaxBpsInput(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full">
            Save Settings
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={!!selectedOrder}
        onClose={() => setSelectedOrder(null)}
        title={selectedOrder ? `Order #${selectedOrder.id.slice(0, 8)}` : "Order Details"}
      >
        {selectedOrder && (
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
              <div>
                <p className="font-medium text-slate-900">
                  Total: {formatCurrency(selectedOrder.total, currency, locale)}
                </p>
                <p className="text-xs text-slate-500">
                  {new Date(selectedOrder.createdAt).toLocaleString()}
                </p>
              </div>
              <Badge
                variant={
                  selectedOrder.status === "completed"
                    ? "success"
                    : selectedOrder.status === "cancelled"
                      ? "default"
                      : "warning"
                }
              >
                {selectedOrder.status}
              </Badge>
            </div>

            <div className="space-y-2">
              <p className="font-medium text-slate-800">Line Items</p>
              {(selectedOrder.items ?? []).map((item) => {
                const remaining = item.quantity - item.refundedQty;
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded border border-slate-200 px-3 py-2"
                  >
                    <div>
                      <p className="font-medium text-slate-900">{item.productName}</p>
                      <p className="text-xs text-slate-500">
                        {formatCurrency(item.unitPrice, currency, locale)} × {item.quantity}
                        {item.refundedQty > 0 ? ` (${item.refundedQty} refunded)` : ""}
                      </p>
                    </div>
                    {isManager &&
                      remaining > 0 &&
                      (selectedOrder.status === "completed" ||
                        selectedOrder.status === "partially_refunded") && (
                        <Input
                          type="number"
                          aria-label={`Refund quantity for ${item.productName}`}
                          min={0}
                          max={remaining}
                          value={refundQtys[item.id] ?? 0}
                          onChange={(e) =>
                            setRefundQtys((prev) => ({
                              ...prev,
                              [item.id]: Math.min(remaining, Math.max(0, Number(e.target.value))),
                            }))
                          }
                          className="w-20"
                        />
                      )}
                  </div>
                );
              })}
            </div>

            {(selectedOrder.refunds ?? []).length > 0 && (
              <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
                <p className="font-medium text-amber-900">Refund History</p>
                {(selectedOrder.refunds ?? []).map((ref) => (
                  <p key={ref.id} className="text-amber-800">
                    {formatCurrency(ref.amountCents, currency, locale, true)} ({ref.method}) —{" "}
                    {ref.reason}
                  </p>
                ))}
              </div>
            )}

            {isManager &&
              (selectedOrder.status === "completed" ||
                selectedOrder.status === "partially_refunded") && (
                <form onSubmit={handleRefundSubmit} className="space-y-3 border-t pt-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="refund-method">Refund Method</Label>
                      <Select
                        id="refund-method"
                        value={refundMethod}
                        onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                      >
                        <option value="cash">Cash</option>
                        <option value="card">Card</option>
                        <option value="other">Other</option>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="refund-reason">Reason</Label>
                      <Input
                        id="refund-reason"
                        value={refundReason}
                        onChange={(e) => setRefundReason(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                  <Button type="submit" className="w-full" disabled={refundLoading}>
                    {refundLoading ? "Processing Refund..." : "Issue Refund & Restock"}
                  </Button>
                </form>
              )}
          </div>
        )}
      </Dialog>
    </PosShell>
  );
}
