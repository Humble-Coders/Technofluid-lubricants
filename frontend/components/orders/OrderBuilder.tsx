"use client";

import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { newOrderRequestId, placeOrder, type OrderLineInput } from "@/lib/api/orders";
import { formatPaise } from "@/lib/format";
import { useMyPrices } from "@/lib/hooks/useMyPrices";
import { useOrderableProducts } from "@/lib/hooks/useOrderableProducts";
import { useOrderQuote } from "@/lib/hooks/useOrderQuote";
import { URGENCIES, type Urgency } from "@/lib/urgency";

type Line = { sku: string; packs: string; urgency: Urgency };

/** A line to start with (e.g. from dealer lists). */
export type StartLine = { sku: string; packs: number; urgency: Urgency };

type OrderBuilderProps = {
  /** Salesperson: the distributor the order is for. A distributor orders for themselves (leave it out). */
  distributorId?: string;
  /** True for a salesperson until they choose a distributor. */
  needsDistributor?: boolean;
  onPlaced: (orderId: string) => void;
  /** Lines to start with; the distributor can change anything before placing. */
  initialLines?: StartLine[];
  /** The dealer lists the starting lines came from: placing the order accepts them. */
  fromDealerOrders?: string[];
  /** Changing an existing order instead of placing one: saves the lines this way. */
  onSave?: (lines: OrderLineInput[]) => Promise<void>;
  /** With onSave: leaves without saving. */
  onCancel?: () => void;
};

const MAX_RESULTS = 30;

/**
 * Builds an order from the product master: pick products, set packs, see the prices the
 * server works out (the browser never decides a price), place it.
 */
export function OrderBuilder({ distributorId, needsDistributor = false, onPlaced, initialLines, fromDealerOrders, onSave, onCancel }: OrderBuilderProps) {
  const { products, isLoading: productsLoading, error: productsError } = useOrderableProducts();
  // What this distributor may order (their type and allotted products; the server checks too).
  const { data: allowedData } = useMyPrices(distributorId, !needsDistributor);
  const blocked = useMemo(() => new Set((allowedData?.rows ?? []).filter((r) => r.canOrder === false).map((r) => r.sku)), [allowedData]);
  const [lines, setLines] = useState<Line[]>(() => (initialLines ?? []).map((l) => ({ sku: l.sku, packs: String(l.packs), urgency: l.urgency })));
  const [search, setSearch] = useState("");
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const requestId = useRef(newOrderRequestId());

  const bySku = useMemo(() => new Map(products.map((p) => [p.sku, p])), [products]);
  const lineInputs: OrderLineInput[] = lines.map((l) => ({ sku: l.sku, packs: /^\d+$/.test(l.packs) ? Number(l.packs) : NaN }));
  // Urgency doesn't change a price, so it isn't part of the price check.
  const { quote, error: quoteError, isLoading: quoting } = useOrderQuote(needsDistributor ? [] : lineInputs, distributorId);
  const priced = useMemo(() => new Map((quote?.lines ?? []).map((l) => [l.sku, l])), [quote]);
  const unpriced = useMemo(() => new Map((quote?.unpriced ?? []).map((u) => [u.sku, u.reason])), [quote]);

  const { results, hidden } = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return { results: [], hidden: 0 };
    const taken = new Set(lines.map((l) => l.sku));
    const matches = products.filter((p) => !taken.has(p.sku) && `${p.name} ${p.packLabel} ${p.sku}`.toLowerCase().includes(q));
    const orderable = matches.filter((p) => !blocked.has(p.sku));
    return { results: orderable.slice(0, MAX_RESULTS), hidden: matches.length - orderable.length };
  }, [search, products, lines, blocked]);

  const badPacks = lines.some((l) => !/^\d+$/.test(l.packs) || Number(l.packs) < 1);
  const canPlace = !needsDistributor && lines.length > 0 && !badPacks && quote !== null && unpriced.size === 0 && !quoting && !quoteError && !placing;

  const add = (sku: string) => {
    setLines((ls) => [...ls, { sku, packs: "1", urgency: "regular" }]);
    setSearch("");
    setPlaceError(null);
  };
  const setPacks = (sku: string, packs: string) => setLines((ls) => ls.map((l) => (l.sku === sku ? { ...l, packs: packs.replace(/[^\d]/g, "").slice(0, 6) } : l)));
  const setUrgency = (sku: string, urgency: Urgency) => setLines((ls) => ls.map((l) => (l.sku === sku ? { ...l, urgency } : l)));
  const remove = (sku: string) => setLines((ls) => ls.filter((l) => l.sku !== sku));

  const submit = async () => {
    if (!canPlace) return;
    setPlacing(true);
    setPlaceError(null);
    try {
      const withUrgency = lineInputs.map((l, i) => ({ ...l, urgency: lines[i].urgency }));
      if (onSave) {
        await onSave(withUrgency);
        return;
      }
      const r = await placeOrder(
        { lines: withUrgency, ...(distributorId ? { distributorId } : {}), ...(fromDealerOrders?.length ? { fromDealerOrders } : {}) },
        requestId.current,
      );
      requestId.current = newOrderRequestId();
      setLines([]);
      onPlaced(r.orderId);
    } catch (e) {
      setPlaceError(e instanceof Error ? e.message : onSave ? "Couldn't save the changes. Please try again." : "Couldn't place the order. Please try again.");
    } finally {
      setPlacing(false);
    }
  };

  if (productsLoading) return <p className="py-6 text-sm text-textSecondary">Loading products…</p>;
  if (productsError) return <p className="py-6 text-sm text-danger">Couldn&apos;t load products: {productsError}</p>;

  return (
    <div className="space-y-5">
      <div className="relative">
        <label htmlFor="order-search" className="mb-1.5 block text-sm font-medium text-textPrimary">
          Add a product
        </label>
        <input
          id="order-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Type a product name, grade or pack size"
          className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-textPrimary outline-none focus:border-accent"
          autoComplete="off"
        />
        {results.length ? (
          <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-border bg-surface py-1 shadow-lg">
            {results.map((p) => (
              <li key={p.sku}>
                <button type="button" onClick={() => add(p.sku)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-page">
                  <span className="text-textPrimary">{p.name}</span>
                  <span className="shrink-0 text-textSecondary">{p.packLabel}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : search.trim() && !hidden ? (
          <p className="mt-1.5 text-xs text-textSecondary">No product matches &quot;{search.trim()}&quot;.</p>
        ) : null}
        {search.trim() && hidden ? (
          <p className="mt-1.5 text-xs text-textSecondary">
            {hidden === 1 ? "1 match isn't" : `${hidden} matches aren't`} on {distributorId ? "this distributor's" : "your"} products.
          </p>
        ) : null}
      </div>

      {lines.length === 0 ? (
        <p className="text-sm text-textSecondary">No products yet. Search above to add one.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-textSecondary">
                <th className="py-2 pr-3 font-medium">Product</th>
                <th className="py-2 pr-3 font-medium">Packs</th>
                <th className="py-2 pr-3 font-medium">Needed</th>
                <th className="py-2 pr-3 text-right font-medium">Price / pack</th>
                <th className="py-2 pr-3 text-right font-medium">Amount</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const p = bySku.get(l.sku);
                const q = priced.get(l.sku);
                return (
                  <tr key={l.sku} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3">
                      <p className="text-textPrimary">{p?.name ?? l.sku}</p>
                      <p className="text-xs text-textSecondary">{p?.packLabel}</p>
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        value={l.packs}
                        onChange={(e) => setPacks(l.sku, e.target.value)}
                        inputMode="numeric"
                        aria-label={`Packs of ${p?.name ?? l.sku}`}
                        className="w-20 rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-textPrimary outline-none focus:border-accent"
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <select
                        value={l.urgency}
                        onChange={(e) => setUrgency(l.sku, e.target.value as Urgency)}
                        aria-label={`How soon ${p?.name ?? l.sku} is needed`}
                        className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-textPrimary outline-none focus:border-accent"
                      >
                        {URGENCIES.map((u) => (
                          <option key={u.value} value={u.value}>
                            {u.label} ({u.hint})
                          </option>
                        ))}
                      </select>
                    </td>
                    {quoting ? (
                      <td colSpan={2} className="py-2 pr-3 text-right">
                        <span className="inline-flex items-center gap-2 text-xs text-textSecondary" role="status">
                          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-border border-t-accent" aria-hidden />
                          Getting price
                        </span>
                      </td>
                    ) : q ? (
                      <>
                        <td className="py-2 pr-3 text-right text-textSecondary">
                          <p>{formatPaise(q.packPricePaise)}</p>
                          {typeof q.listPricePaise === "number" && q.pricePer && q.pricePer !== "per pack" ? (
                            <p className="text-xs">
                              {formatPaise(q.listPricePaise)} {q.pricePer}
                            </p>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3 text-right font-medium text-textPrimary">{formatPaise(q.lineTotalPaise)}</td>
                      </>
                    ) : (
                      <td colSpan={2} className="py-2 pr-3 text-right text-xs font-medium text-danger">
                        {/price/i.test(unpriced.get(l.sku) ?? "") ? "No price yet" : /products/i.test(unpriced.get(l.sku) ?? "") ? "Can't order" : (unpriced.get(l.sku) ?? "-")}
                      </td>
                    )}
                    <td className="py-2 text-right">
                      <button type="button" onClick={() => remove(l.sku)} className="rounded-lg px-2 py-1 text-xs text-textSecondary hover:bg-page hover:text-danger">
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {badPacks ? <p className="mt-2 text-xs text-danger">Packs must be a whole number, 1 or more.</p> : null}
        </div>
      )}

      {unpriced.size > 0 && !quoting ? (
        <p className="text-sm text-danger" role="alert">
          {[...unpriced.values()].every((r) => /products/i.test(r))
            ? `${unpriced.size === 1 ? "One product isn't" : `${unpriced.size} products aren't`} on ${distributorId ? "this distributor's" : "your"} products. Remove ${unpriced.size === 1 ? "it" : "them"} to place the order.`
            : `${unpriced.size === 1 ? "One product can't" : `${unpriced.size} products can't`} be ordered yet. Remove ${unpriced.size === 1 ? "it" : "them"} or ask the office.`}
        </p>
      ) : null}

      {quoteError ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {quoteError}
        </p>
      ) : null}

      {quote ? (
        <div className="space-y-1 border-t border-border pt-3 text-sm">
          <div className="flex justify-between text-textSecondary">
            <span>Subtotal</span>
            <span>{formatPaise(quote.subtotalPaise)}</span>
          </div>
          <div className="flex justify-between text-base font-bold text-textPrimary">
            <span>Total before GST</span>
            <span>{formatPaise(quote.totalPaise)}</span>
          </div>
          <p className="text-xs text-textSecondary">GST is added on the invoice.</p>
        </div>
      ) : null}

      {placeError ? (
        <p className="text-sm font-medium text-danger" role="alert">
          {placeError}
        </p>
      ) : null}

      <div className="flex justify-end gap-3">
        {onCancel ? (
          <Button variant="secondary" onClick={onCancel} disabled={placing}>
            Cancel
          </Button>
        ) : null}
        <Button onClick={() => void submit()} isLoading={placing} disabled={!canPlace}>
          {onSave ? (quote ? `Save changes · ${formatPaise(quote.totalPaise)}` : "Save changes") : quote ? `Place order · ${formatPaise(quote.totalPaise)}` : "Place order"}
        </Button>
      </div>
    </div>
  );
}
