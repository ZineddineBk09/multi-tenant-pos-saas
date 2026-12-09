"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@pos/api-client";
import type { AuthResponse } from "@pos/types";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label } from "@pos/ui";

function resolveTenantSlugFromHost(hostname: string): string | null {
  if (hostname === "localhost" || hostname === "127.0.0.1" || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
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
    } else if (process.env.NODE_ENV !== "production") {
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
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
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
          {process.env.NODE_ENV !== "production" && (
            <p className="mt-4 text-center text-xs text-slate-500">
              Demo: acme-retail · owner@acme.demo / demo1234
            </p>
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
