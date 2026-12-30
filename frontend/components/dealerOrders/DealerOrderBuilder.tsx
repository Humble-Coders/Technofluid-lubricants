"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { MyPriceRow } from "@/lib/api/prices";
import { formatPaise } from "@/lib/format";
import { useMyPrices } from "@/lib/hooks/useMyPrices";
import { changeDealerOrder, sendDealerOrder } from "@/lib/services/dealerOrderService";
import { getOwnDealer } from "@/lib/services/dealerService";
import { useAuth } from "@/lib/useAuth";
import { URGENCIES, type Urgency } from "@/lib/urgency";
import type { DealerOrder } from "@/types/dealerOrder";

type Line = { sku: string; packs: string; urgency: Urgency };
const MAX_RESULTS = 30;

/** The dealer a salesperson is making the list for (30 Dec 2026). */
export type ForDealer = { dealerId: string; dealerName: string; distributorId: string; distributorName: string; salespersonId: string };

/**
 * A dealer's order list (26 Dec 2026): pick products at their Dealer prices, say how soon
 * each is needed, and send it to their distributor, who must give permission. While it
 * waits it can be changed (editing) or cancelled. A salesperson can make one for a dealer of
 * theirs (`forDealer`); it goes to that dealer's distributor the same way. Only products the
 * distributor may order can be added.
 */
export function DealerOrderBuilder({ editing, onDone, forDealer }: { editing?: DealerOrder; onDone: () => void; forDealer?: ForDealer }) {
  const { userData } = useAuth();
  // A salesperson making (or changing) a dealer's list, rather than the dealer themself.
  const spMode = Boolean(forDealer) || (Boolean(editing?.madeBy) && userData?.role === "salesperson");
  // A salesperson's prices include the Dealer price; what can be ordered is the dealer's distributor's.
  const { data, error: pricesError, isLoading } = useMyPrices(forDealer?.distributorId ?? (editing?.madeBy && userData?.role === "salesperson" ? editing.distributorId : undefined), Boolean(userData));
  const [lines, setLines] = useState<Line[]>(() => (editing?.lines ?? []).map((l) => ({ sku: l.sku, packs: String(l.packs), urgency: l.urgency })));
  const [note, setNote] = useState(editing?.note ?? "");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [me, setMe] = useState<{ salespersonId: string; distributorId: string; distributorName: string } | null>(null);

  useEffect(() => {
    if (!userData?.uid || editing || forDealer) return;
    let live = true;
    getOwnDealer(userData.uid).then((d) => live && setMe(d));
    return () => {
      live = false;
    };
  }, [userData?.uid, editing, forDealer]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const bySku = useMemo(() => new Map(rows.map((r) => [r.sku, r])), [rows]);
  const { results, hidden } = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return { results: [], hidden: 0 };
    const taken = new Set(lines.map((l) => l.sku));
    const matches = rows.filter((r) => !taken.has(r.sku) && `${r.name} ${r.packLabel} ${r.sku}`.toLowerCase().includes(q));
    const orderable = matches.filter((r) => r.canOrder !== false);
    return { results: orderable.slice(0, MAX_RESULTS), hidden: matches.length - orderable.length };
  }, [search, rows, lines]);

  const packsOk = (p: string) => /^\d+$/.test(p) && Number(p) >= 1 && Number(p) <= 100000;
  const total = lines.reduce((s, l) => s + (packsOk(l.packs) ? (bySku.get(l.sku)?.dealer?.packPricePaise ?? 0) * Number(l.packs) : 0), 0);
  const someUnpriced = lines.some((l) => !bySku.get(l.sku)?.dealer);
  const changed =
    !editing ||
    note.trim() !== editing.note.trim() ||
    JSON.stringify(lines.map((l) => [l.sku, l.packs, l.urgency])) !== JSON.stringify(editing.lines.map((l) => [l.sku, String(l.packs), l.urgency]));
  const problem = lines.length === 0 ? "Add at least one product." : lines.some((l) => !packsOk(l.packs)) ? "Packs must be a whole number of 1 or more." : lines.length > 60 ? "At most 60 products on one list." : null;

  const setLine = (sku: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.sku === sku ? { ...l, ...patch } : l)));

  const send = async () => {
    if (problem || !userData?.uid || !changed) return;
    setBusy(true);
    setError(null);
    const out = lines.map((l) => {
      const r = bySku.get(l.sku) as MyPriceRow | undefined;
      return { sku: l.sku, name: r?.name ?? l.sku, packLabel: r?.packLabel ?? "", packs: Number(l.packs), urgency: l.urgency };
    });
    try {
      if (editing) await changeDealerOrder(editing.id, out, note);
      else if (forDealer) {
        await sendDealerOrder({ ...forDealer, lines: out, note, madeBy: { uid: userData.uid, name: userData.name ?? "" } });
      } else {
        if (!me) throw new Error("Your account details are still loading. Please try again.");
        await sendDealerOrder({ dealerId: userData.uid, dealerName: userData.name ?? "", distributorId: me.distributorId, distributorName: me.distributorName, salespersonId: me.salespersonId, lines: out, note });
      }
      onDone();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      setError(/permission/i.test(msg) ? (editing ? "This list can't be changed any more: your distributor has already acted on it." : "Couldn't send the list. Please try again.") : msg || "Couldn't send the list. Please try again.");
      setBusy(false);
    }
  };

  const Wrap = forDealer ? "div" : Card;
  if (isLoading) return <p className="py-6 text-sm text-textSecondary">Loading products and your prices…</p>;
  if (pricesError) return <p className="py-6 text-sm text-danger">{pricesError}</p>;

  return (
    // Inside the salesperson's New order card it sits bare (no second box).
    <Wrap>
      <h3 className="mb-1 text-base font-semibold text-textPrimary">{editing ? (spMode ? `Change ${editing.dealerName}'s list` : "Change your list") : forDealer ? `Order for ${forDealer.dealerName}` : "New order list"}</h3>
      <p className="mb-4 text-sm text-textSecondary">
        {spMode
          ? `At Dealer prices. ${forDealer?.distributorName ?? editing?.distributorName} approves it and places the order.`
          : `Your distributor${userData?.distributorName ? `, ${userData.distributorName},` : ""} checks the list and places the order.`}
      </p>

      <div className="relative mb-4">
        <label htmlFor="dealer-order-search" className="mb-1.5 block text-sm font-medium text-textPrimary">
          Add a product
        </label>
        <input
          id="dealer-order-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Type a product name, grade or pack size"
          autoComplete="off"
          className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-textPrimary outline-none focus:border-accent"
        />
        {results.length ? (
          <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-border bg-surface py-1 shadow-lg">
            {results.map((r) => (
              <li key={r.sku}>
                <button
                  type="button"
                  onClick={() => {
                    setLines((ls) => [...ls, { sku: r.sku, packs: "1", urgency: "regular" }]);
                    setSearch("");
                  }}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-page"
                >
                  <span className="text-textPrimary">{r.name}</span>
                  <span className="shrink-0 text-textSecondary">
                    {r.packLabel}
                    {r.dealer ? ` · ${formatPaise(r.dealer.packPricePaise)}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : search.trim() && !hidden ? (
          <p className="mt-1.5 text-xs text-textSecondary">No product matches &quot;{search.trim()}&quot;.</p>
        ) : null}
        {search.trim() && hidden ? (
          <p className="mt-1.5 text-xs text-textSecondary">
            {hidden === 1 ? "1 match isn't" : `${hidden} matches aren't`} on {spMode ? "the distributor's" : "your distributor's"} products.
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
                <th className="py-2 pr-3 text-right font-medium">{spMode ? "Dealer price" : "Your price"}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const r = bySku.get(l.sku);
                return (
                  <tr key={l.sku} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3">
                      <p className="text-textPrimary">{r?.name ?? l.sku}</p>
                      <p className="text-xs text-textSecondary">{r?.packLabel}</p>
                    </td>
                    <td className="py-2 pr-3">
                      <input
                        value={l.packs}
                        onChange={(e) => setLine(l.sku, { packs: e.target.value.replace(/\D/g, "").slice(0, 6) })}
                        inputMode="numeric"
                        aria-label={`Packs of ${r?.name ?? l.sku}`}
                        className="w-20 rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-textPrimary outline-none focus:border-accent"
                      />
                    </td>
                    <td className="py-2 pr-3">
                      <select
                        value={l.urgency}
                        onChange={(e) => setLine(l.sku, { urgency: e.target.value as Urgency })}
                        aria-label={`How soon ${r?.name ?? l.sku} is needed`}
                        className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-textPrimary outline-none focus:border-accent"
                      >
                        {URGENCIES.map((u) => (
                          <option key={u.value} value={u.value}>
                            {u.label} ({u.hint})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 pr-3 text-right">
                      {r?.dealer ? (
                        <>
                          <p className="font-medium text-textPrimary">{packsOk(l.packs) ? formatPaise(r.dealer.packPricePaise * Number(l.packs)) : "-"}</p>
                          <p className="text-xs text-textSecondary">{formatPaise(r.dealer.packPricePaise)} a pack</p>
                        </>
                      ) : (
                        <span className="text-xs text-textSecondary">No price yet</span>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      <button type="button" onClick={() => setLines((ls) => ls.filter((x) => x.sku !== l.sku))} className="rounded-lg px-2 py-1 text-xs text-textSecondary hover:bg-page hover:text-danger">
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-3 flex justify-between border-t border-border pt-3 text-sm">
            <span className="text-textSecondary">{spMode ? "At Dealer prices" : "At your prices"}, before GST{someUnpriced ? " (products without a price not counted)" : ""}</span>
            <span className="font-semibold text-textPrimary">{formatPaise(total)}</span>
          </div>
        </div>
      )}

      <div className="mt-4">
        <label htmlFor="dealer-order-note" className="mb-1.5 block text-sm font-medium text-textPrimary">
          {spMode ? "Note for the distributor (optional)" : "Note for your distributor (optional)"}
        </label>
        <textarea
          id="dealer-order-note"
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 500))}
          rows={2}
          className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-textPrimary outline-none focus:border-accent"
        />
      </div>

      {error ? (
        <p className="mt-3 text-sm font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {problem && lines.length ? <span className="mr-auto text-xs text-textSecondary">{problem}</span> : editing && !changed ? <span className="mr-auto text-xs text-textSecondary">Nothing changed yet.</span> : null}
        {editing ? (
          <Button variant="secondary" onClick={onDone} disabled={busy}>
            Cancel
          </Button>
        ) : null}
        <Button onClick={() => void send()} isLoading={busy} disabled={Boolean(problem) || !changed}>
          {editing ? "Save changes" : "Send to distributor"}
        </Button>
      </div>
    </Wrap>
  );
}
