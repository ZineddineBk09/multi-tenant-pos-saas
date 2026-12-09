import type { FastifyInstance } from "fastify";
import { and, asc, db, eq, isNull, lte, products, sql, tenants } from "@pos/database";
import type { AnalyticsSummary } from "@pos/types";
import { runWithTenant } from "../middleware/tenant-context.js";

export async function analyticsRoutes(app: FastifyInstance) {
  app.get(
    "/analytics/summary",
    { preHandler: [app.authenticate] },
    async (request, reply): Promise<AnalyticsSummary | undefined> => {
      const tenantId = request.user!.tenantId;
      const [tenantRow] = await db
        .select({ timezone: tenants.timezone })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      const tz = tenantRow?.timezone ?? "UTC";

      return runWithTenant(request, reply, async (tx) => {
        const [todayStats] = await tx.execute<{
          revenue_cents: number;
          order_count: number;
        }>(sql`
          SELECT
            coalesce(sum(round(total * 100)::int - refunded_amount_cents), 0)::int AS revenue_cents,
            count(*)::int AS order_count
          FROM orders
          WHERE status IN ('completed', 'partially_refunded')
            AND (created_at AT TIME ZONE ${tz})::date = (now() AT TIME ZONE ${tz})::date
        `);

        const [allStats] = await tx.execute<{
          revenue_cents: number;
          order_count: number;
        }>(sql`
          SELECT
            coalesce(sum(round(total * 100)::int - refunded_amount_cents), 0)::int AS revenue_cents,
            count(*)::int AS order_count
          FROM orders
          WHERE status IN ('completed', 'partially_refunded')
        `);

        const lowStockRows = await tx
          .select({
            id: products.id,
            name: products.name,
            sku: products.sku,
            stockQty: products.stockQty,
            lowStockThreshold: products.lowStockThreshold,
          })
          .from(products)
          .where(
            and(
              isNull(products.archivedAt),
              lte(products.stockQty, products.lowStockThreshold),
            ),
          )
          .orderBy(asc(products.stockQty))
          .limit(10);

        const topRows = await tx.execute<{
          product_id: string;
          product_name: string;
          units_sold: number;
          revenue_cents: number;
        }>(sql`
          SELECT
            oi.product_id,
            oi.product_name,
            coalesce(sum(oi.quantity - oi.refunded_qty), 0)::int AS units_sold,
            coalesce(sum((oi.quantity - oi.refunded_qty) * round(oi.unit_price * 100)::int), 0)::int AS revenue_cents
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          WHERE o.status IN ('completed', 'partially_refunded')
          GROUP BY oi.product_id, oi.product_name
          HAVING coalesce(sum(oi.quantity - oi.refunded_qty), 0) > 0
          ORDER BY units_sold DESC
          LIMIT 5
        `);

        const todayRev = todayStats?.revenue_cents ?? 0;
        const todayCount = todayStats?.order_count ?? 0;

        return {
          todayRevenueCents: todayRev,
          todayOrderCount: todayCount,
          todayAvgTicketCents: todayCount > 0 ? Math.round(todayRev / todayCount) : 0,
          totalRevenueCents: allStats?.revenue_cents ?? 0,
          totalOrderCount: allStats?.order_count ?? 0,
          lowStockProducts: lowStockRows,
          topProducts: topRows.map((r) => ({
            productId: r.product_id,
            productName: r.product_name,
            unitsSold: r.units_sold,
            revenueCents: r.revenue_cents,
          })),
        };
      });
    },
  );
}
