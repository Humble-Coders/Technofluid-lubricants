import { useEffect, useMemo, useState } from "react";
import { watchSupplierPurchases, type PurchaseRow } from "@/services/purchaseService";
import { watchCustomerSales, type SaleRow } from "@/services/saleService";
import { usePurchasesPaid } from "./usePurchases";
import { useSalesPaid } from "./useSales";

/** An invoice or bill with money still owed on it. */
export interface OpenDocument {
  kind: "sale" | "purchase";
  id: string;
  number: string;
  date: string;
  totalPaise: number;
  duePaise: number;
}

/**
 * What's still unpaid between us and one customer (their invoices) or one supplier (their
 * bills), oldest first, so a payment can be put against one of them. Empty while loading, when
 * nothing is open, or when this login can't read them.
 */
export function useOpenDocuments(kind: "sale" | "purchase" | null, entityId: string | null): OpenDocument[] {
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  useEffect(() => {
    setSales([]);
    setPurchases([]);
    if (!kind || !entityId) return;
    const quiet = () => undefined;
    return kind === "sale" ? watchCustomerSales(entityId, setSales, quiet) : watchSupplierPurchases(entityId, setPurchases, quiet);
  }, [kind, entityId]);
  const salePaid = useSalesPaid(sales);
  const purchasePaid = usePurchasesPaid(purchases);
  return useMemo(() => {
    if (kind === "sale")
      return sales.flatMap((s) => {
        const due = salePaid.get(s.id)?.duePaise ?? null;
        return due && due > 0 ? [{ kind: "sale" as const, id: s.id, number: s.invoiceNo, date: s.invoiceDate, totalPaise: s.totals.grandTotalPaise, duePaise: due }] : [];
      });
    if (kind === "purchase")
      return purchases.flatMap((p) => {
        const due = purchasePaid.get(p.id)?.duePaise ?? null;
        return due && due > 0 ? [{ kind: "purchase" as const, id: p.id, number: p.ref, date: p.billDate, totalPaise: p.billTotalPaise, duePaise: due }] : [];
      });
    return [];
  }, [kind, sales, purchases, salePaid, purchasePaid]);
}
