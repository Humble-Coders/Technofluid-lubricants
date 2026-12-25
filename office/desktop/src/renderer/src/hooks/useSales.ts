import { useEffect, useMemo, useState } from "react";
import { financialYear, indiaDate, documentDue, type NumberFormat, paidState, type CompanyProfile, type PaidState } from "@technofluid/core";
import { watchMoneyEntryStatuses, watchSalePayments, type MoneyEntryRow, type SyncStatus } from "@/services/moneyService";
import { usingEmulators } from "@/lib/firebase";
import { watchCompany, watchInvoiceSeries, watchNumberEvents, watchYearNumbers, type InvoiceSeries, watchRealBooks, watchSale, watchSales, type NumberEvent, type SaleRow } from "@/services/saleService";
import type { LoadState } from "./useProducts";
import { useLoadingSignal } from "@/lib/screenLoading";

export function useCompany(): LoadState<CompanyProfile | null> {
  const [state, setState] = useState<LoadState<CompanyProfile | null>>({ status: "loading" });
  useEffect(
    () =>
      watchCompany(
        (data) => setState({ status: "ready", data }),
        (e) => setState({ status: "error", message: e.message }),
      ),
    [],
  );
  useLoadingSignal(state.status === "loading");
  return state;
}

/** Test setup posting to the REAL books (`npm run emulators:real-books`)? Never true outside the emulators. */
export function useRealBooks(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => (usingEmulators ? watchRealBooks(setOn) : undefined), []);
  return on;
}

/** Preview of the next invoice number for the financial year of `invoiceDate` (null while unknown). */
/** The number series of the invoice date's financial year (null while loading / unknown). */
export function useInvoiceSeries(invoiceDate: string, prefix: string | null, companyFormat?: NumberFormat | null): InvoiceSeries | null {
  const fy = financialYear(invoiceDate);
  const [series, setSeries] = useState<InvoiceSeries | null>(null);
  const formatKey = companyFormat ? JSON.stringify(companyFormat) : "";
  useEffect(() => {
    setSeries(null);
    if (!prefix) return;
    return watchInvoiceSeries(fy, prefix, formatKey ? (JSON.parse(formatKey) as NumberFormat) : null, setSeries);
  }, [fy, prefix, formatKey]);
  return series;
}

/** A number skipped as "not used" that no invoice has: when, by whom and why it was skipped. */
export interface UnusedSkip {
  day: string;
  byName: string;
  reason: string;
}

/**
 * The invoice date's financial year: numbers skipped as "issued outside this app" whose
 * bill isn't entered yet, and numbers skipped as "not used" that no invoice has. Only
 * loaded when `on` (an Admin), as only they can use them.
 */
export function useSkippedNumbers(invoiceDate: string, on: boolean): { outside: number[]; unused: Map<number, UnusedSkip> } {
  const fy = financialYear(invoiceDate);
  const [events, setEvents] = useState<NumberEvent[] | null>(null);
  const [used, setUsed] = useState<Set<number> | null>(null);
  useEffect(() => {
    setEvents(null);
    if (!on) return;
    return watchNumberEvents(fy, setEvents, () => setEvents([]));
  }, [fy, on]);
  useEffect(() => {
    setUsed(null);
    if (!on) return;
    return watchYearNumbers(fy, (rows) => setUsed(new Set(rows.map((r) => r.seq))), () => setUsed(new Set()));
  }, [fy, on]);
  return useMemo(() => {
    const outside: number[] = [];
    const unused = new Map<number, UnusedSkip>();
    if (!events || !used) return { outside, unused };
    for (const e of events) {
      if (e.kind !== "SKIP") continue;
      for (let n = e.fromSeq; n <= e.toSeq; n++) {
        if (used.has(n)) continue;
        if (e.skipKind === "OUTSIDE") outside.push(n);
        else if (e.skipKind === "UNUSED") unused.set(n, { day: e.at ? indiaDate(e.at) : "", byName: e.byName, reason: e.reason });
      }
    }
    return { outside: outside.sort((a, b) => a - b), unused };
  }, [events, used]);
}

export function useNextInvoiceNo(invoiceDate: string, prefix: string | null): string | null {
  return useInvoiceSeries(invoiceDate, prefix)?.nextNo ?? null;
}

export function useSales(from: string, to: string): LoadState<SaleRow[]> {
  const [state, setState] = useState<LoadState<SaleRow[]>>({ status: "loading" });
  useEffect(() => {
    setState({ status: "loading" });
    return watchSales(
      from,
      to,
      (data) => setState({ status: "ready", data }),
      (e) => setState({ status: "error", message: e.message }),
    );
  }, [from, to]);
  useLoadingSignal(state.status === "loading");
  return state;
}

export function useSale(saleId: string | undefined): LoadState<SaleRow | null> {
  const [state, setState] = useState<LoadState<SaleRow | null>>({ status: "loading" });
  useEffect(() => {
    setState({ status: "loading" });
    if (!saleId) return;
    return watchSale(
      saleId,
      (data) => setState({ status: "ready", data }),
      (e) => setState({ status: "error", message: e.message }),
    );
  }, [saleId]);
  useLoadingSignal(state.status === "loading" && Boolean(saleId));
  return state;
}

export interface SalePaid {
  /** At billing + money received against the invoice since (a reversed one stops counting once its reversal is in the books). */
  paidPaise: number;
  duePaise: number;
  state: PaidState | "CANCELLED";
  /** Money received against the invoice after billing, each with its reversal's status. */
  later: MoneyEntryRow[];
}

/**
 * What has been paid on each of these invoices — worked out from our own records (paid at
 * billing + linked money received), never stored. Mirrors of reversed payments are
 * watched by id, so a reversal only counts once it is in the books.
 */
export function useSalesPaid(sales: SaleRow[]): Map<string, SalePaid> {
  const ids = useMemo(() => sales.map((s) => s.id).sort().join(","), [sales]);
  const [entries, setEntries] = useState<MoneyEntryRow[]>([]);
  useEffect(() => {
    setEntries([]);
    if (!ids) return;
    return watchSalePayments(ids.split(","), setEntries);
  }, [ids]);
  const mirrorIds = useMemo(() => [...new Set(entries.flatMap((e) => (e.reversedByEntryId ? [e.reversedByEntryId] : [])))].sort().join(","), [entries]);
  const [mirrors, setMirrors] = useState<Record<string, SyncStatus>>({});
  useEffect(() => {
    setMirrors({});
    if (!mirrorIds) return;
    return watchMoneyEntryStatuses(mirrorIds.split(","), setMirrors);
  }, [mirrorIds]);

  return useMemo(() => {
    const out = new Map<string, SalePaid>();
    for (const s of sales) {
      const later = entries
        .filter((e) => e.saleId === s.id && !e.reversesEntryId)
        .map((e) => (e.reversedByEntryId ? { ...e, mirrorStatus: mirrors[e.reversedByEntryId] ?? null } : e));
      const total = s.totals.grandTotalPaise;
      const { paidPaise, duePaise } = documentDue({ totalPaise: total, paidAtCreationPaise: s.paidAtBillingPaise, linked: later });
      out.set(s.id, { paidPaise, duePaise, state: s.status === "CANCELLED" ? "CANCELLED" : paidState(total, paidPaise), later });
    }
    return out;
  }, [sales, entries, mirrors]);
}
