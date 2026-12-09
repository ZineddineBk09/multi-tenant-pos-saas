"use client";

import { useEffect, useState } from "react";
import { ApiClientError, apiFetch } from "@pos/api-client";
import {
  calculateTaxCents,
  centsToDecimalString,
  DEFAULT_TAX_RATE_BPS,
  type Order,
  parsePriceToCents,
  type Product,
} from "@pos/types";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  PageHeader,
  PosShell,
} from "@pos/ui";

interface CartItem {
  product: Product;
  quantity: number;
}

export default function CheckoutPage() {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [receipt, setReceipt] = useState<Order | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);

  useEffect(() => {
    apiFetch("/auth/me").catch((err) => {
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

    const timer = setTimeout(() => {
      apiFetch<{ data: Product[] }>(`/products/search?q=${encodeURIComponent(search)}`)
        .then((res) => setResults(res.data))
        .catch(() => setResults([]));
    }, 300);

    return () => clearTimeout(timer);
  }, [search]);

  function addToCart(product: Product) {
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

  const subtotalCents = cart.reduce(
    (sum, item) => sum + parsePriceToCents(item.product.price) * item.quantity,
    0,
  );
  const taxCents = calculateTaxCents(subtotalCents, DEFAULT_TAX_RATE_BPS);
  const totalCents = subtotalCents + taxCents;

  async function completeSale() {
    if (cart.length === 0) return;
    setProcessing(true);
    setError("");
    const key = idempotencyKey ?? crypto.randomUUID();
    if (!idempotencyKey) setIdempotencyKey(key);

    try {
      const order = await apiFetch<Order>("/orders", {
        method: "POST",
        headers: {
          "Idempotency-Key": key,
        },
        body: JSON.stringify({
          items: cart.map((item) => ({
            productId: item.product.id,
            quantity: item.quantity,
          })),
        }),
      });
      setReceipt(order);
      setCart([]);
      setIdempotencyKey(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    } finally {
      setProcessing(false);
    }
  }

  if (receipt) {
    return (
      <PosShell title="Checkout" activeNav="checkout">
        <div className="mx-auto max-w-md">
          <Card>
            <CardHeader>
              <CardTitle>Receipt</CardTitle>
              <Badge variant="success">Order Complete</Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-slate-500">Order #{receipt.id.slice(0, 8)}</p>
              <div className="divide-y divide-slate-100">
                {receipt.items?.map((item) => (
                  <div key={item.id} className="flex justify-between py-2 text-sm">
                    <span>
                      {item.productName} × {item.quantity}
                    </span>
                    <span>${centsToDecimalString(parsePriceToCents(item.unitPrice) * item.quantity)}</span>
                  </div>
                ))}
              </div>
              <div className="space-y-1 border-t border-slate-200 pt-4 text-sm">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>${receipt.subtotal}</span>
                </div>
                <div className="flex justify-between">
                  <span>Tax (8%)</span>
                  <span>${receipt.tax}</span>
                </div>
                <div className="flex justify-between text-lg font-bold">
                  <span>Total</span>
                  <span>${receipt.total}</span>
                </div>
              </div>
              <Button className="w-full" onClick={() => setReceipt(null)}>
                New Sale
              </Button>
            </CardContent>
          </Card>
        </div>
      </PosShell>
    );
  }

  return (
    <PosShell title="Checkout" activeNav="checkout">
      <PageHeader title="Checkout Terminal" description="Search products and complete sales" />

      <div className="grid gap-8 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <Input
            placeholder="Search by name or SKU..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-14 text-lg"
            autoFocus
          />

          {results.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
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
                    <p className="font-semibold">${product.price}</p>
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
              <CardTitle>Cart ({cart.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {cart.length === 0 ? (
                <p className="text-sm text-slate-500">Cart is empty</p>
              ) : (
                <div className="space-y-3">
                  {cart.map((item) => (
                    <div key={item.product.id} className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{item.product.name}</p>
                        <p className="text-xs text-slate-500">${item.product.price} each</p>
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

                  <div className="space-y-1 border-t border-slate-200 pt-4 text-sm">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>${centsToDecimalString(subtotalCents)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Tax (8%)</span>
                      <span>${centsToDecimalString(taxCents)}</span>
                    </div>
                    <div className="flex justify-between text-lg font-bold">
                      <span>Total</span>
                      <span>${centsToDecimalString(totalCents)}</span>
                    </div>
                  </div>

                  {error && <p className="text-sm text-red-600">{error}</p>}

                  <Button
                    size="lg"
                    className="w-full"
                    onClick={completeSale}
                    disabled={processing || cart.length === 0}
                  >
                    {processing ? "Processing..." : "Complete Sale"}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </PosShell>
  );
}
