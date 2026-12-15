"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, apiFetch } from "@pos/api-client";
import {
  calculateTaxCents,
  centsToDecimalString,
  DEFAULT_TAX_RATE_BPS,
  formatCurrency,
  parsePriceToCents,
  type CashShift,
  type Customer,
  type Order,
  type PaymentMethod,
  type Product,
  type Tenant,
} from "@pos/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  Input,
  Label,
  PageHeader,
  PosShell,
  Select,
} from "@pos/ui";

interface CartItem {
  product: Product;
  quantity: number;
}

interface QueuedOrder {
  idempotencyKey: string;
  payload: {
    discountCents: number;
    customerId?: string;
    items: Array<{ productId: string; quantity: number }>;
    payments: Array<{
      method: PaymentMethod;
      amountCents: number;
      tenderedCents?: number;
    }>;
  };
  createdAt: string;
}

type TenderMode = "cash" | "card" | "split";

export default function CheckoutPage() {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [shift, setShift] = useState<CashShift | null>(null);
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [discountInput, setDiscountInput] = useState("");
  const [tenderMode, setTenderMode] = useState<TenderMode>("cash");
  const [cashTenderedInput, setCashTenderedInput] = useState("");
  const [splitCashInput, setSplitCashInput] = useState("");
  const [receipt, setReceipt] = useState<Order | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [queuedOrders, setQueuedOrders] = useState<QueuedOrder[]>([]);
  const [syncMessage, setSyncMessage] = useState("");

  const [openShiftDialog, setOpenShiftDialog] = useState(false);
  const [openingFloatInput, setOpeningFloatInput] = useState("100.00");
  const [closeShiftDialog, setCloseShiftDialog] = useState(false);
  const [countedCashInput, setCountedCashInput] = useState("");
  const [shiftNotes, setShiftNotes] = useState("");

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [custName, setCustName] = useState("");
  const [custEmail, setCustEmail] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [custTaxExempt, setCustTaxExempt] = useState(false);

  const currency = tenant?.currency ?? "USD";
  const locale = tenant?.locale ?? "en-US";
  const taxRateBps = tenant?.taxRateBps ?? DEFAULT_TAX_RATE_BPS;
  const taxInclusive = tenant?.taxInclusive ?? false;

  const queueStorageKey = tenant ? `pos_offline_queue_${tenant.id}` : null;
  const catalogStorageKey = tenant ? `pos_offline_catalog_${tenant.id}` : null;

  const syncOfflineQueue = useCallback(async () => {
    if (!queueStorageKey || !navigator.onLine) return;
    const raw = localStorage.getItem(queueStorageKey);
    if (!raw) return;
    let queue: QueuedOrder[] = [];
    try {
      queue = JSON.parse(raw) as QueuedOrder[];
    } catch {
      return;
    }
    if (queue.length === 0) return;

    const remaining: QueuedOrder[] = [];
    let syncedCount = 0;

    for (const item of queue) {
      try {
        await apiFetch<Order>("/orders", {
          method: "POST",
          headers: { "Idempotency-Key": item.idempotencyKey },
          body: JSON.stringify(item.payload),
        });
        syncedCount += 1;
      } catch (err) {
        if (err instanceof ApiClientError && err.status >= 400 && err.status < 500) {
          // Drop permanently rejected payloads (e.g. insufficient stock) rather than looping forever
          continue;
        }
        remaining.push(item);
      }
    }

    localStorage.setItem(queueStorageKey, JSON.stringify(remaining));
    setQueuedOrders(remaining);
    if (syncedCount > 0) {
      setSyncMessage(`Synced ${syncedCount} offline order(s).`);
    }
  }, [queueStorageKey]);

  useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const onOnline = () => {
      setIsOnline(true);
      void syncOfflineQueue();
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [syncOfflineQueue]);

  useEffect(() => {
    apiFetch<{ tenant: Tenant }>("/auth/me")
      .then(async (me) => {
        setTenant(me.tenant);
        const qKey = `pos_offline_queue_${me.tenant.id}`;
        const cKey = `pos_offline_catalog_${me.tenant.id}`;
        try {
          const savedQueue = localStorage.getItem(qKey);
          if (savedQueue) setQueuedOrders(JSON.parse(savedQueue) as QueuedOrder[]);
        } catch {
          // Ignore malformed storage
        }

        const [shiftRes, prodRes, custRes] = await Promise.all([
          apiFetch<{ shift: CashShift | null }>("/shifts/current").catch(() => ({ shift: null })),
          apiFetch<{ data: Product[] }>("/products?limit=100").catch(() => null),
          apiFetch<{ data: Customer[] }>("/customers").catch(() => ({ data: [] })),
        ]);
        setShift(shiftRes.shift);
        setCustomers(custRes.data);
        if (prodRes) {
          setCatalog(prodRes.data);
          try {
            localStorage.setItem(cKey, JSON.stringify(prodRes.data));
          } catch {
            // Ignore quota errors
          }
        } else {
          try {
            const cached = localStorage.getItem(cKey);
            if (cached) setCatalog(JSON.parse(cached) as Product[]);
          } catch {
            // Ignore
          }
        }
      })
      .catch((err) => {
        if (err instanceof ApiClientError && err.status === 401) {
          window.location.href = "/login";
        }
      });
  }, []);

  useEffect(() => {
    if (!search.trim()) {
      setResults([]);
      return;
    }

    if (!isOnline) {
      const qLower = search.trim().toLowerCase();
      setResults(
        catalog
          .filter(
            (p) =>
              p.name.toLowerCase().includes(qLower) ||
              p.sku.toLowerCase().includes(qLower),
          )
          .slice(0, 20),
      );
      return;
    }

    const timer = setTimeout(() => {
      apiFetch<{ data: Product[] }>(`/products/search?q=${encodeURIComponent(search)}`)
        .then((res) => setResults(res.data))
        .catch(() => setResults([]));
    }, 200);

    return () => clearTimeout(timer);
  }, [search, isOnline, catalog]);

  const addToCart = useCallback((product: Product) => {
    setIdempotencyKey(null);
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item,
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
    setSearch("");
    setResults([]);
    searchInputRef.current?.focus();
  }, []);

  async function handleBarcodeOrSearchEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const query = search.trim();
    if (!query) return;

    const lower = query.toLowerCase();
    const localExact = catalog.find((p) => p.sku.toLowerCase() === lower);
    if (localExact) {
      addToCart(localExact);
      return;
    }

    if (isOnline) {
      try {
        const res = await apiFetch<{ data: Product[] }>(
          `/products/search?q=${encodeURIComponent(query)}`,
        );
        const exact = res.data.find((p) => p.sku.toLowerCase() === lower);
        if (exact) {
          addToCart(exact);
        } else if (res.data.length === 1 && res.data[0]) {
          addToCart(res.data[0]);
        } else {
          setResults(res.data);
        }
      } catch {
        // Fallback to already-displayed results
      }
    }
  }

  function updateQty(productId: string, delta: number) {
    setIdempotencyKey(null);
    setCart((prev) =>
      prev
        .map((item) =>
          item.product.id === productId
            ? { ...item, quantity: item.quantity + delta }
            : item,
        )
        .filter((item) => item.quantity > 0),
    );
  }

  const grossCents = cart.reduce(
    (sum, item) => sum + parsePriceToCents(item.product.price) * item.quantity,
    0,
  );
  let discountCents = 0;
  try {
    discountCents = discountInput.trim()
      ? Math.min(grossCents, Math.max(0, parsePriceToCents(discountInput)))
      : 0;
  } catch {
    discountCents = 0;
  }
  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) ?? null;
  const discountedCents = grossCents - discountCents;
  const taxCents = selectedCustomer?.taxExempt
    ? 0
    : calculateTaxCents(discountedCents, taxRateBps, taxInclusive);
  const netSubtotalCents = taxInclusive ? discountedCents - taxCents : discountedCents;
  const totalCents = taxInclusive ? discountedCents : discountedCents + taxCents;

  let cashTenderedCents = totalCents;
  try {
    cashTenderedCents = cashTenderedInput.trim()
      ? parsePriceToCents(cashTenderedInput)
      : totalCents;
  } catch {
    cashTenderedCents = totalCents;
  }

  let splitCashCents = 0;
  try {
    splitCashCents = splitCashInput.trim() ? parsePriceToCents(splitCashInput) : 0;
  } catch {
    splitCashCents = 0;
  }
  const splitCardCents = Math.max(0, totalCents - splitCashCents);
  const changeDueCents =
    tenderMode === "cash" ? Math.max(0, cashTenderedCents - totalCents) : 0;

  const buildPayments = useCallback(() => {
    if (tenderMode === "card") {
      return [{ method: "card" as const, amountCents: totalCents }];
    }
    if (tenderMode === "split") {
      const list: Array<{ method: PaymentMethod; amountCents: number; tenderedCents?: number }> = [];
      if (splitCashCents > 0) {
        list.push({
          method: "cash",
          amountCents: splitCashCents,
          tenderedCents: splitCashCents,
        });
      }
      if (splitCardCents > 0) {
        list.push({ method: "card", amountCents: splitCardCents });
      }
      return list;
    }
    return [
      {
        method: "cash" as const,
        amountCents: totalCents,
        tenderedCents: cashTenderedCents,
      },
    ];
  }, [tenderMode, totalCents, cashTenderedCents, splitCashCents, splitCardCents]);

  const completeSale = useCallback(async () => {
    if (cart.length === 0 || processing) return;
    if (tenderMode === "cash" && cashTenderedCents < totalCents) {
      setError("Cash tendered must be at least the order total.");
      return;
    }
    if (tenderMode === "split" && (splitCashCents <= 0 || splitCashCents >= totalCents)) {
      setError("Split cash portion must be between 0 and order total.");
      return;
    }

    setProcessing(true);
    setError("");
    const key = idempotencyKey ?? crypto.randomUUID();
    if (!idempotencyKey) setIdempotencyKey(key);

    const payload = {
      discountCents,
      ...(selectedCustomerId ? { customerId: selectedCustomerId } : {}),
      items: cart.map((item) => ({
        productId: item.product.id,
        quantity: item.quantity,
      })),
      payments: buildPayments(),
    };

    if (!isOnline && queueStorageKey) {
      const queued: QueuedOrder = {
        idempotencyKey: key,
        payload,
        createdAt: new Date().toISOString(),
      };
      const nextQueue = [...queuedOrders, queued];
      localStorage.setItem(queueStorageKey, JSON.stringify(nextQueue));
      setQueuedOrders(nextQueue);
      setCart([]);
      setDiscountInput("");
      setCashTenderedInput("");
      setSplitCashInput("");
      setIdempotencyKey(null);
      setSyncMessage("Saved order offline. Will sync automatically when reconnected.");
      setProcessing(false);
      return;
    }

    try {
      const order = await apiFetch<Order>("/orders", {
        method: "POST",
        headers: {
          "Idempotency-Key": key,
        },
        body: JSON.stringify(payload),
      });
      setReceipt(order);
      setCart([]);
      setDiscountInput("");
      setCashTenderedInput("");
      setSplitCashInput("");
      setSelectedCustomerId("");
      setIdempotencyKey(null);
      apiFetch<{ data: Customer[] }>("/customers")
        .then((res) => setCustomers(res.data))
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    } finally {
      setProcessing(false);
    }
  }, [
    cart,
    processing,
    tenderMode,
    cashTenderedCents,
    totalCents,
    splitCashCents,
    idempotencyKey,
    discountCents,
    buildPayments,
    isOnline,
    queueStorageKey,
    queuedOrders,
    selectedCustomerId,
  ]);

  // Global POS keyboard shortcuts: F2 focuses barcode/search, F9 completes sale
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "F9" && !receipt && cart.length > 0) {
        e.preventDefault();
        void completeSale();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [completeSale, receipt, cart.length]);

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    try {
      const opened = await apiFetch<CashShift>("/shifts/open", {
        method: "POST",
        body: JSON.stringify({
          openingFloatCents: parsePriceToCents(openingFloatInput || "0"),
        }),
      });
      setShift(opened);
      setOpenShiftDialog(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open shift");
    }
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!shift) return;
    try {
      const closed = await apiFetch<CashShift>(`/shifts/${shift.id}/close`, {
        method: "POST",
        body: JSON.stringify({
          countedCashCents: parsePriceToCents(countedCashInput || "0"),
          notes: shiftNotes || null,
        }),
      });
      setSyncMessage(
        `Shift closed. Expected ${formatCurrency(closed.expectedCashCents ?? 0, currency, locale, true)}, variance ${formatCurrency(closed.varianceCents ?? 0, currency, locale, true)}.`,
      );
      setShift(null);
      setCloseShiftDialog(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close shift");
    }
  }

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const created = await apiFetch<Customer>("/customers", {
        method: "POST",
        body: JSON.stringify({
          name: custName,
          email: custEmail.trim() || null,
          phone: custPhone.trim() || null,
          taxExempt: custTaxExempt,
        }),
      });
      setCustomers((prev) => [...prev, created]);
      setSelectedCustomerId(created.id);
      setCustName("");
      setCustEmail("");
      setCustPhone("");
      setCustTaxExempt(false);
      setCustomerDialogOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create customer");
    }
  }

  // Silence unused warning if catalogStorageKey is only used indirectly
  void catalogStorageKey;

  if (receipt) {
    const totalChangeCents =
      receipt.payments?.reduce((sum, p) => sum + p.changeCents, 0) ?? 0;

    return (
      <PosShell title="Checkout" activeNav="checkout">
        <div className="mx-auto max-w-md">
          <Card className="thermal-receipt">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>{tenant?.name ?? "POS Receipt"}</CardTitle>
                <Badge variant="success" className="no-print">
                  Order Complete
                </Badge>
              </div>
              {tenant?.receiptHeader && (
                <p className="text-xs text-slate-600">{tenant.receiptHeader}</p>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-xs text-slate-500">
                Order #{receipt.id.slice(0, 8)} ·{" "}
                {new Date(receipt.createdAt).toLocaleString(locale)}
              </p>
              <div className="divide-y divide-slate-100">
                {receipt.items?.map((item) => (
                  <div key={item.id} className="flex justify-between py-2 text-sm">
                    <span>
                      {item.productName} × {item.quantity}
                    </span>
                    <span>
                      {formatCurrency(
                        parsePriceToCents(item.unitPrice) * item.quantity,
                        currency,
                        locale,
                        true,
                      )}
                    </span>
                  </div>
                ))}
              </div>
              <div className="space-y-1 border-t border-slate-200 pt-4 text-sm">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatCurrency(receipt.subtotal, currency, locale)}</span>
                </div>
                {receipt.discountCents > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span>-{formatCurrency(receipt.discountCents, currency, locale, true)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>
                    Tax ({centsToDecimalString(taxRateBps, 2)}%)
                    {taxInclusive ? " incl." : ""}
                  </span>
                  <span>{formatCurrency(receipt.tax, currency, locale)}</span>
                </div>
                <div className="flex justify-between text-lg font-bold">
                  <span>Total</span>
                  <span>{formatCurrency(receipt.total, currency, locale)}</span>
                </div>
                {receipt.payments?.map((p) => (
                  <div key={p.id} className="flex justify-between text-xs text-slate-600">
                    <span className="uppercase">{p.method}</span>
                    <span>{formatCurrency(p.amountCents, currency, locale, true)}</span>
                  </div>
                ))}
                {totalChangeCents > 0 && (
                  <div className="flex justify-between text-sm font-medium">
                    <span>Change Due</span>
                    <span>{formatCurrency(totalChangeCents, currency, locale, true)}</span>
                  </div>
                )}
              </div>
              {tenant?.receiptFooter && (
                <p className="border-t border-dashed border-slate-200 pt-3 text-center text-xs text-slate-500">
                  {tenant.receiptFooter}
                </p>
              )}
              <div className="no-print flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => window.print()}>
                  Print Receipt
                </Button>
                <Button className="flex-1" onClick={() => setReceipt(null)}>
                  New Sale
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </PosShell>
    );
  }

  return (
    <PosShell
      title="Checkout"
      activeNav="checkout"
      actions={
        <div className="flex items-center gap-2">
          <Badge variant={isOnline ? "success" : "warning"}>
            {isOnline ? "Online" : "Offline Mode"}
          </Badge>
          {queuedOrders.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => void syncOfflineQueue()}>
              Sync ({queuedOrders.length})
            </Button>
          )}
          {shift ? (
            <Button size="sm" variant="outline" onClick={() => setCloseShiftDialog(true)}>
              Close Shift
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => setOpenShiftDialog(true)}>
              Open Shift
            </Button>
          )}
        </div>
      }
    >
      <PageHeader
        title="Checkout Terminal"
        description="Scan barcode or search products (F2: Search · F9: Complete Sale)"
      />

      {syncMessage && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          {syncMessage}
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Input
            ref={searchInputRef}
            placeholder="Scan barcode or search by name / SKU..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => void handleBarcodeOrSearchEnter(e)}
            className="h-14 text-lg"
            autoFocus
          />

          {results.length > 0 && (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
              {results.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  className="flex w-full items-center justify-between px-4 py-4 text-left hover:bg-slate-50"
                  onClick={() => addToCart(product)}
                >
                  <div>
                    <p className="font-medium">{product.name}</p>
                    <p className="text-sm text-slate-500">{product.sku}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">
                      {formatCurrency(product.price, currency, locale)}
                    </p>
                    <p className="text-xs text-slate-500">Stock: {product.stockQty}</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Cart ({cart.length})</CardTitle>
                <Button size="sm" variant="outline" onClick={() => setCustomerDialogOpen(true)}>
                  + Customer
                </Button>
              </div>
              <div className="mt-2 space-y-1">
                <Select
                  aria-label="Select customer"
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.loyaltyPoints} pts{c.taxExempt ? " · Tax-Exempt" : ""})
                    </option>
                  ))}
                </Select>
                {selectedCustomer && (
                  <div className="flex gap-1.5 pt-1">
                    <Badge variant="default">{selectedCustomer.loyaltyPoints} pts</Badge>
                    {selectedCustomer.taxExempt && <Badge variant="success">Tax-Exempt</Badge>}
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {cart.length === 0 ? (
                <p className="text-sm text-slate-500">Cart is empty</p>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-3">
                    {cart.map((item) => (
                      <div key={item.product.id} className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{item.product.name}</p>
                          <p className="text-xs text-slate-500">
                            {formatCurrency(item.product.price, currency, locale)} each
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="icon"
                            variant="outline"
                            onClick={() => updateQty(item.product.id, -1)}
                          >
                            −
                          </Button>
                          <span className="w-6 text-center text-sm">{item.quantity}</span>
                          <Button
                            size="icon"
                            variant="outline"
                            onClick={() => updateQty(item.product.id, 1)}
                          >
                            +
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2 border-t border-slate-200 pt-3">
                    <div>
                      <Label htmlFor="discount">Order Discount ({currency})</Label>
                      <Input
                        id="discount"
                        placeholder="0.00"
                        value={discountInput}
                        onChange={(e) => setDiscountInput(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="tender">Payment Method</Label>
                      <Select
                        id="tender"
                        value={tenderMode}
                        onChange={(e) => setTenderMode(e.target.value as TenderMode)}
                      >
                        <option value="cash">Cash</option>
                        <option value="card">Card</option>
                        <option value="split">Split (Cash + Card)</option>
                      </Select>
                    </div>
                    {tenderMode === "cash" && (
                      <div>
                        <Label htmlFor="cash-tendered">Cash Tendered ({currency})</Label>
                        <Input
                          id="cash-tendered"
                          placeholder={centsToDecimalString(totalCents)}
                          value={cashTenderedInput}
                          onChange={(e) => setCashTenderedInput(e.target.value)}
                        />
                      </div>
                    )}
                    {tenderMode === "split" && (
                      <div>
                        <Label htmlFor="split-cash">Cash Portion ({currency})</Label>
                        <Input
                          id="split-cash"
                          placeholder="0.00"
                          value={splitCashInput}
                          onChange={(e) => setSplitCashInput(e.target.value)}
                        />
                        <p className="mt-1 text-xs text-slate-500">
                          Card portion: {formatCurrency(splitCardCents, currency, locale, true)}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1 border-t border-slate-200 pt-4 text-sm">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>{formatCurrency(netSubtotalCents, currency, locale, true)}</span>
                    </div>
                    {discountCents > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount</span>
                        <span>-{formatCurrency(discountCents, currency, locale, true)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Tax ({(taxRateBps / 100).toFixed(2)}%)</span>
                      <span>{formatCurrency(taxCents, currency, locale, true)}</span>
                    </div>
                    <div className="flex justify-between text-lg font-bold">
                      <span>Total</span>
                      <span>{formatCurrency(totalCents, currency, locale, true)}</span>
                    </div>
                    {tenderMode === "cash" && changeDueCents > 0 && (
                      <div className="flex justify-between text-sm font-medium text-emerald-700">
                        <span>Change Due</span>
                        <span>{formatCurrency(changeDueCents, currency, locale, true)}</span>
                      </div>
                    )}
                  </div>

                  {error && <p className="text-sm text-red-600">{error}</p>}

                  <Button
                    size="lg"
                    className="w-full"
                    onClick={() => void completeSale()}
                    disabled={processing || cart.length === 0}
                  >
                    {processing ? "Processing..." : isOnline ? "Complete Sale (F9)" : "Queue Offline Sale"}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={openShiftDialog} onClose={() => setOpenShiftDialog(false)} title="Open Cash Shift">
        <form onSubmit={handleOpenShift} className="space-y-4">
          <div>
            <Label htmlFor="opening-float">Opening Float ({currency})</Label>
            <Input
              id="opening-float"
              value={openingFloatInput}
              onChange={(e) => setOpeningFloatInput(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full">
            Open Shift
          </Button>
        </form>
      </Dialog>

      <Dialog open={closeShiftDialog} onClose={() => setCloseShiftDialog(false)} title="Close Cash Shift">
        <form onSubmit={handleCloseShift} className="space-y-4">
          <div>
            <Label htmlFor="counted-cash">Counted Cash in Drawer ({currency})</Label>
            <Input
              id="counted-cash"
              value={countedCashInput}
              onChange={(e) => setCountedCashInput(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="shift-notes">Notes (Optional)</Label>
            <Input
              id="shift-notes"
              value={shiftNotes}
              onChange={(e) => setShiftNotes(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full">
            Close & Reconcile Shift
          </Button>
        </form>
      </Dialog>

      <Dialog open={customerDialogOpen} onClose={() => setCustomerDialogOpen(false)} title="New Customer">
        <form onSubmit={handleCreateCustomer} className="space-y-4">
          <div>
            <Label htmlFor="cust-name">Full Name</Label>
            <Input
              id="cust-name"
              value={custName}
              onChange={(e) => setCustName(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="cust-email">Email (Optional)</Label>
            <Input
              id="cust-email"
              type="email"
              value={custEmail}
              onChange={(e) => setCustEmail(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="cust-phone">Phone (Optional)</Label>
            <Input
              id="cust-phone"
              value={custPhone}
              onChange={(e) => setCustPhone(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={custTaxExempt}
              onChange={(e) => setCustTaxExempt(e.target.checked)}
            />
            Tax-exempt customer
          </label>
          <Button type="submit" className="w-full">
            Save Customer
          </Button>
        </form>
      </Dialog>
    </PosShell>
  );
}
