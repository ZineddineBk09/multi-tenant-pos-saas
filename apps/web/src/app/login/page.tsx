"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch, isDemoMode } from "@pos/api-client";
import type { AuthResponse } from "@pos/types";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@pos/ui";

function resolveTenantSlugFromHost(hostname: string): string | null {
  if (
    isDemoMode() ||
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname) ||
    hostname.endsWith(".netlify.app") ||
    hostname.endsWith(".vercel.app")
  ) {
    return null;
  }
  const parts = hostname.split(".");
  if (parts.length >= 3 && parts[0] && parts[0] !== "www" && parts[0] !== "app") {
    return parts[0];
  }
  return null;
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tenantSlug, setTenantSlug] = useState("");
  const [hostLockedTenant, setHostLockedTenant] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const detected = resolveTenantSlugFromHost(window.location.hostname);
    if (detected) {
      setTenantSlug(detected);
      setHostLockedTenant(true);
    } else if (isDemoMode() || process.env.NODE_ENV !== "production") {
      setTenantSlug("acme-retail");
      setEmail("owner@acme.demo");
      setPassword("demo1234");
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      await apiFetch<AuthResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password, tenantSlug }),
      });
      router.push("/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Sign in to POS</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="tenant">Store Slug</Label>
              <Input
                id="tenant"
                name="tenantSlug"
                autoComplete="organization"
                value={tenantSlug}
                onChange={(e) => setTenantSlug(e.target.value)}
                placeholder="e.g. acme-retail"
                readOnly={hostLockedTenant}
                required
              />
            </div>
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Signing in..." : "Sign in"}
            </Button>
          </form>
          {(isDemoMode() || process.env.NODE_ENV !== "production") && (
            <div className="mt-4 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              <p className="font-medium text-slate-800">
                {isDemoMode() ? "Interactive Demo Accounts (password: demo1234)" : "Demo Accounts"}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: "Acme Owner", slug: "acme-retail", email: "owner@acme.demo" },
                  { label: "Acme Cashier", slug: "acme-retail", email: "cashier@acme.demo" },
                  { label: "Corner Cafe", slug: "corner-cafe", email: "owner@cafe.demo" },
                ].map((preset) => (
                  <button
                    key={preset.email}
                    type="button"
                    onClick={() => {
                      if (!hostLockedTenant) setTenantSlug(preset.slug);
                      setEmail(preset.email);
                      setPassword("demo1234");
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                Register PINs on Acme: Owner <code>1234</code> · Manager <code>2345</code> · Cashier <code>5678</code>
              </p>
            </div>
          )}
          <p className="mt-3 text-center text-xs text-slate-500">
            New business?{" "}
            <Link href="/register" className="font-medium text-slate-900 underline">
              Create a store
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
