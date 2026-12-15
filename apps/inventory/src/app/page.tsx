"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ApiClientError,
  apiFetch,
  downloadDemoProductsCsv,
  getApiUrl,
  isDemoMode,
} from "@pos/api-client";
import {
  formatCurrency,
  type Category,
  type Location,
  type Product,
  type Tenant,
} from "@pos/types";
import {
  Badge,
  Button,
  ConfirmDialog,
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

interface ProductForm {
  name: string;
  sku: string;
  price: string;
  stockQty: number;
  lowStockThreshold: number;
  categoryId: string;
}

const emptyForm: ProductForm = {
  name: "",
  sku: "",
  price: "",
  stockQty: 0,
  lowStockThreshold: 5,
  categoryId: "",
};

const PAGE_SIZE = 25;

function parseCsvRows(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const dataLines = lines[0]?.toLowerCase().startsWith("sku,") ? lines.slice(1) : lines;
  return dataLines.map((line) => {
    const cols = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    return {
      sku: cols[0] ?? "",
      name: cols[1] ?? "",
      price: cols[2] ?? "0.00",
      stockQty: Number(cols[3] ?? 0),
      lowStockThreshold: Number(cols[4] ?? 5),
      categoryName: cols[5] || null,
    };
  });
}

export default function InventoryPage() {
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [csvText, setCsvText] = useState("sku,name,price,stockQty,lowStockThreshold,category\n");
  const [statusMessage, setStatusMessage] = useState("");
  const [adjustDialog, setAdjustDialog] = useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductForm>(emptyForm);
  const [adjustDelta, setAdjustDelta] = useState(0);
  const [adjustReason, setAdjustReason] = useState("Manual adjustment");
  const [error, setError] = useState("");

  const [locations, setLocations] = useState<Location[]>([]);
  const [selectedLocationId, setSelectedLocationId] = useState("");
  const [locationStockMap, setLocationStockMap] = useState<Record<string, number>>({});
  const [locationDialogOpen, setLocationDialogOpen] = useState(false);
  const [locName, setLocName] = useState("");
  const [locCode, setLocCode] = useState("");
  const [locAddress, setLocAddress] = useState("");

  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [transferFromId, setTransferFromId] = useState("");
  const [transferToId, setTransferToId] = useState("");
  const [transferProductId, setTransferProductId] = useState("");
  const [transferQty, setTransferQty] = useState(1);
  const [transferReason, setTransferReason] = useState("Branch restock");

  useEffect(() => {
    const timer = setTimeout(() => {
      setOffset(0);
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    apiFetch<{ tenant: Tenant }>("/auth/me")
      .then((res) => setTenant(res.tenant))
      .catch(() => {});
  }, []);

  const loadData = useCallback(async () => {
    const params = new URLSearchParams();
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(offset));
    if (debouncedSearch) params.set("q", debouncedSearch);
    if (categoryFilter) params.set("categoryId", categoryFilter);

    const [productsRes, categoriesRes, locationsRes] = await Promise.all([
      apiFetch<{ data: Product[]; total: number }>(`/products?${params}`),
      apiFetch<{ data: Category[] }>("/categories"),
      apiFetch<{ data: Location[] }>("/locations").catch(() => ({ data: [] })),
    ]);

    setProducts(productsRes.data);
    setTotal(productsRes.total);
    setCategories(categoriesRes.data);
    setLocations(locationsRes.data);

    if (selectedLocationId) {
      const locInv = await apiFetch<{
        location: Location;
        items: Array<{ productId: string; stockQty: number }>;
      }>(`/locations/${selectedLocationId}/inventory`).catch(() => null);
      if (locInv) {
        const nextMap: Record<string, number> = {};
        for (const item of locInv.items) {
          nextMap[item.productId] = item.stockQty;
        }
        setLocationStockMap(nextMap);
      }
    } else {
      setLocationStockMap({});
    }
    setLoading(false);
  }, [debouncedSearch, categoryFilter, offset, selectedLocationId]);

  useEffect(() => {
    loadData().catch((err) => {
      if (err instanceof ApiClientError && err.status === 401) {
        window.location.href = "/login";
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load inventory");
      setLoading(false);
    });
  }, [loadData]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setError("");
    setDialogOpen(true);
  }

  function openEdit(product: Product) {
    setEditing(product);
    setForm({
      name: product.name,
      sku: product.sku,
      price: product.price,
      stockQty: product.stockQty,
      lowStockThreshold: product.lowStockThreshold,
      categoryId: product.categoryId ?? "",
    });
    setError("");
    setDialogOpen(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    try {
      if (editing) {
        await apiFetch(`/products/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: form.name,
            sku: form.sku,
            price: form.price,
            lowStockThreshold: form.lowStockThreshold,
            categoryId: form.categoryId || null,
          }),
        });
      } else {
        await apiFetch("/products", {
          method: "POST",
          body: JSON.stringify({
            ...form,
            categoryId: form.categoryId || null,
          }),
        });
      }
      setDialogOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setError("");
    try {
      await apiFetch(`/products/${deleteTarget.id}`, { method: "DELETE" });
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  async function handleAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustDialog) return;
    setError("");

    try {
      await apiFetch("/inventory/adjust", {
        method: "POST",
        body: JSON.stringify({
          productId: adjustDialog.id,
          delta: adjustDelta,
          reason: adjustReason,
        }),
      });
      setAdjustDialog(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Adjustment failed");
    }
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiFetch("/categories", {
        method: "POST",
        body: JSON.stringify({ name: newCategoryName }),
      });
      setNewCategoryName("");
      setCategoryDialogOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create category");
    }
  }

  async function handleImportCsv(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const rows = parseCsvRows(csvText);
      const res = await apiFetch<{ created: number; updated: number }>("/products/import", {
        method: "POST",
        body: JSON.stringify({ rows }),
      });
      setStatusMessage(`Imported CSV: ${res.created} created, ${res.updated} updated.`);
      setImportDialogOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV import failed");
    }
  }

  async function handleCreateLocation(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const created = await apiFetch<Location>("/locations", {
        method: "POST",
        body: JSON.stringify({
          name: locName,
          code: locCode.toUpperCase(),
          address: locAddress.trim() || null,
        }),
      });
      setLocName("");
      setLocCode("");
      setLocAddress("");
      setLocationDialogOpen(false);
      setStatusMessage(`Created branch "${created.name}" (${created.code}).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create branch");
    }
  }

  function openTransferDialog() {
    setError("");
    setTransferFromId(locations[0]?.id ?? "");
    setTransferToId(locations[1]?.id ?? locations[0]?.id ?? "");
    setTransferProductId(products[0]?.id ?? "");
    setTransferQty(1);
    setTransferDialogOpen(true);
  }

  async function handleTransferStock(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiFetch("/inventory/transfer", {
        method: "POST",
        body: JSON.stringify({
          fromLocationId: transferFromId,
          toLocationId: transferToId,
          productId: transferProductId,
          quantity: transferQty,
          reason: transferReason || "Branch restock",
        }),
      });
      setTransferDialogOpen(false);
      setStatusMessage(`Transferred ${transferQty} units between branches.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Stock transfer failed");
    }
  }

  const currency = tenant?.currency ?? "USD";
  const locale = tenant?.locale ?? "en-US";

  return (
    <PosShell title="Inventory" activeNav="inventory">
      <PageHeader
        title="Inventory Manager"
        description="Products, categories, CSV import/export, and stock levels"
        actions={
          <>
            <Button variant="outline" onClick={() => setLocationDialogOpen(true)}>
              + Branch
            </Button>
            {locations.length >= 2 && (
              <Button variant="outline" onClick={openTransferDialog}>
                Transfer Stock
              </Button>
            )}
            <Button variant="outline" onClick={() => setCategoryDialogOpen(true)}>
              + Category
            </Button>
            <Button variant="outline" onClick={() => setImportDialogOpen(true)}>
              Import CSV
            </Button>
            {isDemoMode() ? (
              <Button variant="outline" onClick={() => downloadDemoProductsCsv()}>
                Export CSV
              </Button>
            ) : (
              <a href={`${getApiUrl()}/products/export.csv`}>
                <Button variant="outline">Export CSV</Button>
              </a>
            )}
            <Button onClick={openCreate}>Add Product</Button>
          </>
        }
      />

      {statusMessage && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          {statusMessage}
        </div>
      )}
      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="mb-6 flex flex-col gap-4 sm:flex-row">
        <Input
          placeholder="Search by name or SKU..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-sm"
        />
        <Select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => {
            setOffset(0);
            setCategoryFilter(e.target.value);
          }}
          className="max-w-xs"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        {locations.length > 0 && (
          <Select
            aria-label="Select store branch"
            value={selectedLocationId}
            onChange={(e) => setSelectedLocationId(e.target.value)}
            className="max-w-xs"
          >
            <option value="">All / Primary Stock</option>
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name} ({loc.code})
              </option>
            ))}
          </Select>
        )}
      </div>

      {loading ? (
        <p className="text-slate-500">Loading products...</p>
      ) : (
        <>
          <DataTable>
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell>Product</TableHeaderCell>
                  <TableHeaderCell>SKU</TableHeaderCell>
                  <TableHeaderCell>Category</TableHeaderCell>
                  <TableHeaderCell>Price</TableHeaderCell>
                  <TableHeaderCell>Stock</TableHeaderCell>
                  <TableHeaderCell>Actions</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {products.map((product) => {
                  const displayStock = selectedLocationId
                    ? (locationStockMap[product.id] ?? 0)
                    : product.stockQty;
                  return (
                  <TableRow key={product.id}>
                    <TableCell className="font-medium">{product.name}</TableCell>
                    <TableCell>{product.sku}</TableCell>
                    <TableCell>{product.category?.name ?? "—"}</TableCell>
                    <TableCell>{formatCurrency(product.price, currency, locale)}</TableCell>
                    <TableCell>
                      <span className="mr-2">{displayStock}</span>
                      {displayStock <= product.lowStockThreshold && (
                        <Badge variant="warning">Low</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => openEdit(product)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setAdjustDialog(product);
                            setAdjustDelta(0);
                          }}
                        >
                          Adjust
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => setDeleteTarget(product)}
                        >
                          Delete
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </DataTable>

          <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
            <span>
              Showing {products.length === 0 ? 0 : offset + 1}–{offset + products.length} of {total}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={offset === 0}
                onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}

      <Dialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editing ? "Edit Product" : "Add Product"}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div>
            <Label htmlFor="sku">SKU</Label>
            <Input
              id="sku"
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
              required
            />
          </div>
          <div>
            <Label htmlFor="price">Price</Label>
            <Input
              id="price"
              value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
              required
            />
          </div>
          {!editing && (
            <div>
              <Label htmlFor="stock">Initial Stock Qty</Label>
              <Input
                id="stock"
                type="number"
                value={form.stockQty}
                onChange={(e) => setForm({ ...form, stockQty: Number(e.target.value) })}
              />
            </div>
          )}
          <div>
            <Label htmlFor="category">Category</Label>
            <Select
              id="category"
              value={form.categoryId}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
            >
              <option value="">None</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button type="submit" className="w-full">
            {editing ? "Save Changes" : "Create Product"}
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={categoryDialogOpen}
        onClose={() => setCategoryDialogOpen(false)}
        title="Add Category"
      >
        <form onSubmit={handleCreateCategory} className="space-y-4">
          <div>
            <Label htmlFor="cat-name">Category Name</Label>
            <Input
              id="cat-name"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full">
            Create Category
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={importDialogOpen}
        onClose={() => setImportDialogOpen(false)}
        title="Bulk Import Products (CSV)"
      >
        <form onSubmit={handleImportCsv} className="space-y-4">
          <div>
            <Label htmlFor="csv-input">Paste CSV (sku,name,price,stockQty,lowStockThreshold,category)</Label>
            <textarea
              id="csv-input"
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full rounded-lg border border-slate-300 p-2 font-mono text-xs"
            />
          </div>
          <Button type="submit" className="w-full">
            Import Rows
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={!!adjustDialog}
        onClose={() => setAdjustDialog(null)}
        title={`Adjust Stock: ${adjustDialog?.name ?? ""}`}
      >
        <form onSubmit={handleAdjust} className="space-y-4">
          <div>
            <Label htmlFor="delta">Quantity Change (+/-)</Label>
            <Input
              id="delta"
              type="number"
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(Number(e.target.value))}
              required
            />
          </div>
          <div>
            <Label htmlFor="reason">Reason</Label>
            <Input
              id="reason"
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full">
            Apply Adjustment
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={locationDialogOpen}
        onClose={() => setLocationDialogOpen(false)}
        title="Add Store Branch"
      >
        <form onSubmit={handleCreateLocation} className="space-y-4">
          <div>
            <Label htmlFor="loc-name">Branch Name</Label>
            <Input
              id="loc-name"
              value={locName}
              onChange={(e) => setLocName(e.target.value)}
              placeholder="e.g. Westside Mall"
              required
            />
          </div>
          <div>
            <Label htmlFor="loc-code">Branch Code</Label>
            <Input
              id="loc-code"
              value={locCode}
              onChange={(e) => setLocCode(e.target.value)}
              placeholder="e.g. WEST-02"
              required
            />
          </div>
          <div>
            <Label htmlFor="loc-address">Address (Optional)</Label>
            <Input
              id="loc-address"
              value={locAddress}
              onChange={(e) => setLocAddress(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full">
            Create Branch
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={transferDialogOpen}
        onClose={() => setTransferDialogOpen(false)}
        title="Transfer Stock Between Branches"
      >
        <form onSubmit={handleTransferStock} className="space-y-4">
          <div>
            <Label htmlFor="transfer-from">From Branch</Label>
            <Select
              id="transfer-from"
              value={transferFromId}
              onChange={(e) => setTransferFromId(e.target.value)}
            >
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name} ({loc.code})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="transfer-to">To Branch</Label>
            <Select
              id="transfer-to"
              value={transferToId}
              onChange={(e) => setTransferToId(e.target.value)}
            >
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name} ({loc.code})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="transfer-product">Product</Label>
            <Select
              id="transfer-product"
              value={transferProductId}
              onChange={(e) => setTransferProductId(e.target.value)}
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="transfer-qty">Quantity</Label>
            <Input
              id="transfer-qty"
              type="number"
              min={1}
              value={transferQty}
              onChange={(e) => setTransferQty(Number(e.target.value))}
              required
            />
          </div>
          <div>
            <Label htmlFor="transfer-reason">Reason</Label>
            <Input
              id="transfer-reason"
              value={transferReason}
              onChange={(e) => setTransferReason(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full">
            Transfer Stock
          </Button>
        </form>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Delete Product"
        description={`Are you sure you want to archive "${deleteTarget?.name ?? ""}"?`}
        confirmLabel="Archive"
        loading={deleting}
      />
    </PosShell>
  );
}
