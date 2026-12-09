import {
  asc,
  customers,
  type DbTransaction,
  eq,
  ilike,
  or,
  sql,
} from "@pos/database";
import type { Customer } from "@pos/types";
import { escapeLike, NotFoundError } from "../lib/errors.js";
import { mapCustomer } from "../lib/mappers.js";

export class CustomerService {
  static async listCustomers(
    tx: DbTransaction,
    params: { q?: string; limit: number; offset: number },
  ): Promise<{ data: Customer[]; total: number }> {
    const whereClause = params.q
      ? (() => {
          const escaped = escapeLike(params.q);
          return or(
            ilike(customers.name, `%${escaped}%`),
            ilike(customers.email, `%${escaped}%`),
            ilike(customers.phone, `%${escaped}%`),
          );
        })()
      : undefined;

    const [rows, countRows] = await Promise.all([
      tx
        .select()
        .from(customers)
        .where(whereClause)
        .orderBy(asc(customers.name))
        .limit(params.limit)
        .offset(params.offset),
      tx
        .select({ total: sql<number>`count(*)::int` })
        .from(customers)
        .where(whereClause),
    ]);

    return {
      data: rows.map(mapCustomer),
      total: countRows[0]?.total ?? 0,
    };
  }

  static async createCustomer(
    tx: DbTransaction,
    tenantId: string,
    data: {
      name: string;
      email?: string | null;
      phone?: string | null;
      taxExempt?: boolean;
    },
  ): Promise<Customer> {
    const [customer] = await tx
      .insert(customers)
      .values({
        tenantId,
        name: data.name,
        email: data.email ?? null,
        phone: data.phone ?? null,
        taxExempt: data.taxExempt ?? false,
      })
      .returning();

    if (!customer) throw new Error("Failed to create customer");
    return mapCustomer(customer);
  }

  static async updateCustomer(
    tx: DbTransaction,
    id: string,
    data: {
      name?: string;
      email?: string | null;
      phone?: string | null;
      taxExempt?: boolean;
    },
  ): Promise<Customer> {
    const [customer] = await tx
      .update(customers)
      .set(data)
      .where(eq(customers.id, id))
      .returning();

    if (!customer) throw new NotFoundError("Customer not found");
    return mapCustomer(customer);
  }

  static async deleteCustomer(tx: DbTransaction, id: string): Promise<void> {
    const [deleted] = await tx
      .delete(customers)
      .where(eq(customers.id, id))
      .returning({ id: customers.id });

    if (!deleted) throw new NotFoundError("Customer not found");
  }
}
