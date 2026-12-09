"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, isDemoMode, logout, resetDemoData } from "@pos/api-client";
import {
  formatCurrency,
  type AnalyticsSummary,
  type Order,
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

  const loadDashboard = useCallback(async () => {
    const me = await apiFetch<{ user: User; tenant: Tenant }>("/auth/me");
    setUser(me.user);
    setTenant(me.tenant);
    setTaxBpsInput(String(me.tenant.taxRateBps));
    setCurrencyInput(me.tenant.currency);

    const isManager = me.user.role === "owner" || me.user.role === "manager";
    const [analyticsRes, ordersRes, staffRes] = await Promise.all([
      apiFetch<AnalyticsSummary>("/analytics/summary"),
      apiFetch<{ data: Order[] }>("/orders?limit=8&offset=0"),
      isManager ? apiFetch<{ data: User[] }>("/users") : Promise.resolve({ data: [] }),
    ]);

    setSummary(analyticsRes);
    setOrders(ordersRes.data);
    setStaff(staffRes.data);
  }, []);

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
          <h2 className="mb-3 text-lg font-semibold text-slate-900">Recent Orders</h2>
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
                    <TableCell>{formatCurrency(ord.total, currency, locale)}</TableCell>
                    <TableCell>
                      {isManager && ord.status === "completed" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleVoidOrder(ord.id)}
                        >
                          Void
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </DataTable>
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
    </PosShell>
  );
}
