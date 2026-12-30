import { PackageCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { URGENCY_INFO, formatQuantity, suggestAllocation } from "@technofluid/core";
import { Badge, Banner, Button, EmptyState, LoadingState } from "@/components/ui";
import { setAsideMany, type WebsiteOrder } from "@/services/orderService";
import { unitOf, waitingLines } from "./flowData";
import { orderNo } from "./orderText";
import { Stepper, toInt } from "./Stepper";
import type { OrderReadiness } from "./useReadiness";

/**
 * Set aside (Sharnya, 30 Dec 2026): free stock goes to waiting orders. The app fills in a
 * suggestion (most urgent first, then oldest); the office confirms or changes it. Saved all
 * together; the server checks free stock again.
 */
export function SetAsideTab({ orders, readiness }: { orders: WebsiteOrder[]; readiness: OrderReadiness }) {
  const lines = useMemo(() => waitingLines(orders), [orders]);
  const suggestion = useMemo(() => suggestAllocation(lines, readiness.free), [lines, readiness.free]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const groups = useMemo(() => {
    const m = new Map<string, typeof lines>();
    for (const l of lines) m.set(l.productKey, [...(m.get(l.productKey) ?? []), l]);
    return [...m.entries()].map(([key, ls]) => ({
      key,
      name: readiness.poolName.get(key) ?? ls[0]!.line.productName,
      unit: unitOf(ls[0]!.line.baseUnit),
      free: readiness.free.get(key) ?? 0,
      lines: ls.sort((a, b) => ["very_urgent", "urgent", "regular"].indexOf(a.urgency) - ["very_urgent", "urgent", "regular"].indexOf(b.urgency) || a.placedAtMs - b.placedAtMs),
    }));
  }, [lines, readiness]);

  if (!readiness.known) return <LoadingState label="Checking stock…" />;
  const k = (l: (typeof lines)[number]) => `${l.orderId}|${l.sku}`;
  const value = (l: (typeof lines)[number]) => typed[k(l)] ?? String(suggestion.get(k(l)) ?? 0);
  const packsOf = (l: (typeof lines)[number]) => {
    const n = toInt(value(l));
    return Number.isNaN(n) ? 0 : n;
  };
  const withStock = groups.filter((g) => g.free > 0);
  const waiting = groups.filter((g) => g.free <= 0);
  const over = withStock.filter((g) => g.lines.reduce((s, l) => s + packsOf(l) * l.packQtyMilli, 0) > g.free);
  const chosen = lines.filter((l) => packsOf(l) > 0);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const byOrder = new Map<string, Record<string, number>>();
      for (const l of chosen) byOrder.set(l.orderId, { ...(byOrder.get(l.orderId) ?? {}), [l.sku]: Math.max(l.line.readyPacks, l.line.sentPacks) + packsOf(l) });
      await setAsideMany([...byOrder.entries()].map(([orderId, ready]) => ({ orderId, ready })));
      setDone(`Set aside for ${byOrder.size} order${byOrder.size === 1 ? "" : "s"}.`);
      setTyped({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!lines.length) {
    return (
      <EmptyState icon={<PackageCheck />} title="Nothing waiting">
        Accepted orders show here until their stock is set aside.
      </EmptyState>
    );
  }

  return (
    <div className="mt-6 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-label text-ink-muted">{withStock.length ? "Filled in: most urgent first, then oldest. Change any number." : "No free stock for these yet."}</p>
        <Button variant="primary" icon={<PackageCheck />} onClick={() => void save()} disabled={busy || !chosen.length || over.length > 0} loading={busy}>
          Set aside {chosen.length ? `(${chosen.length})` : ""}
        </Button>
      </div>
      {error ? <Banner tone="danger">{error}</Banner> : done ? <Banner tone="success">{done}</Banner> : null}

      {withStock.map((g) => {
        const usedMilli = g.lines.reduce((s, l) => s + packsOf(l) * l.packQtyMilli, 0);
        const tooMuch = usedMilli > g.free;
        return (
          <section key={g.key} className="rounded-sheet border border-line">
            <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
              <span className="font-medium text-ink">{g.name}</span>
              <span className={tooMuch ? "text-label font-medium text-danger" : "text-label text-ink-muted"}>
                {formatQuantity(usedMilli, g.unit)} of {formatQuantity(g.free, g.unit)} free
              </span>
            </header>
            <ul>
              {g.lines.map((l) => (
                <li key={k(l)} className="flex flex-wrap items-center gap-3 border-b border-line-row px-4 py-2 last:border-0">
                  <span className="num w-20 font-medium text-ink">{orderNo(l.order)}</span>
                  <span className="min-w-40 flex-1 truncate">
                    <span className="text-ink">{l.order.distributorName}</span>
                    <span className="ml-2 text-label text-ink-subtle">{l.line.packLabel}</span>
                  </span>
                  <Badge tone={URGENCY_INFO[l.urgency].tone}>{URGENCY_INFO[l.urgency].label}</Badge>
                  <Stepper label={`${orderNo(l.order)} ${l.line.packLabel}`} value={value(l)} max={l.packsLeft} invalid={tooMuch} onChange={(v) => setTyped((t) => ({ ...t, [k(l)]: v }))} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {waiting.length ? (
        <section>
          <p className="mb-2 text-label font-medium text-ink-muted">Waiting for production</p>
          <ul className="flex flex-wrap gap-2">
            {waiting.map((g) => (
              <li key={g.key} className="rounded-control border border-line px-3 py-1.5 text-label text-ink">
                {g.name} <span className="text-ink-subtle">· {formatQuantity(g.lines.reduce((s, l) => s + l.packsLeft * l.packQtyMilli, 0), g.unit)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
