-- Composite tenant FK for products.category_id -> categories(tenant_id, id)
ALTER TABLE "products" DROP CONSTRAINT IF EXISTS "products_tenant_category_fk";--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."categories"("tenant_id","id") ON DELETE SET NULL ("category_id") ON UPDATE no action;--> statement-breakpoint

-- Enable and force Row-Level Security on all tenant-scoped tables
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "refresh_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "categories" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "products" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_movements" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Harden RLS policies using NULLIF(..., '')::uuid so unset/empty GUC returns 0 rows cleanly instead of 22P02
DROP POLICY IF EXISTS users_select ON users;--> statement-breakpoint
CREATE POLICY users_select ON users FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS users_insert ON users;--> statement-breakpoint
CREATE POLICY users_insert ON users FOR INSERT
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS users_update ON users;--> statement-breakpoint
CREATE POLICY users_update ON users FOR UPDATE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS users_delete ON users;--> statement-breakpoint
CREATE POLICY users_delete ON users FOR DELETE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint

DROP POLICY IF EXISTS refresh_tokens_select ON refresh_tokens;--> statement-breakpoint
CREATE POLICY refresh_tokens_select ON refresh_tokens FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS refresh_tokens_insert ON refresh_tokens;--> statement-breakpoint
CREATE POLICY refresh_tokens_insert ON refresh_tokens FOR INSERT
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS refresh_tokens_update ON refresh_tokens;--> statement-breakpoint
CREATE POLICY refresh_tokens_update ON refresh_tokens FOR UPDATE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS refresh_tokens_delete ON refresh_tokens;--> statement-breakpoint
CREATE POLICY refresh_tokens_delete ON refresh_tokens FOR DELETE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint

DROP POLICY IF EXISTS categories_select ON categories;--> statement-breakpoint
CREATE POLICY categories_select ON categories FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS categories_insert ON categories;--> statement-breakpoint
CREATE POLICY categories_insert ON categories FOR INSERT
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS categories_update ON categories;--> statement-breakpoint
CREATE POLICY categories_update ON categories FOR UPDATE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS categories_delete ON categories;--> statement-breakpoint
CREATE POLICY categories_delete ON categories FOR DELETE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint

DROP POLICY IF EXISTS products_select ON products;--> statement-breakpoint
CREATE POLICY products_select ON products FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS products_insert ON products;--> statement-breakpoint
CREATE POLICY products_insert ON products FOR INSERT
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS products_update ON products;--> statement-breakpoint
CREATE POLICY products_update ON products FOR UPDATE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS products_delete ON products;--> statement-breakpoint
CREATE POLICY products_delete ON products FOR DELETE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint

DROP POLICY IF EXISTS orders_select ON orders;--> statement-breakpoint
CREATE POLICY orders_select ON orders FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS orders_insert ON orders;--> statement-breakpoint
CREATE POLICY orders_insert ON orders FOR INSERT
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS orders_update ON orders;--> statement-breakpoint
CREATE POLICY orders_update ON orders FOR UPDATE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS orders_delete ON orders;--> statement-breakpoint
CREATE POLICY orders_delete ON orders FOR DELETE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint

DROP POLICY IF EXISTS order_items_select ON order_items;--> statement-breakpoint
CREATE POLICY order_items_select ON order_items FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS order_items_insert ON order_items;--> statement-breakpoint
CREATE POLICY order_items_insert ON order_items FOR INSERT
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS order_items_update ON order_items;--> statement-breakpoint
CREATE POLICY order_items_update ON order_items FOR UPDATE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS order_items_delete ON order_items;--> statement-breakpoint
CREATE POLICY order_items_delete ON order_items FOR DELETE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint

DROP POLICY IF EXISTS inventory_movements_select ON inventory_movements;--> statement-breakpoint
CREATE POLICY inventory_movements_select ON inventory_movements FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS inventory_movements_insert ON inventory_movements;--> statement-breakpoint
CREATE POLICY inventory_movements_insert ON inventory_movements FOR INSERT
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS inventory_movements_update ON inventory_movements;--> statement-breakpoint
CREATE POLICY inventory_movements_update ON inventory_movements FOR UPDATE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS inventory_movements_delete ON inventory_movements;--> statement-breakpoint
CREATE POLICY inventory_movements_delete ON inventory_movements FOR DELETE
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
