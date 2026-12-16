import clsx from "clsx";
import { Coins, TriangleAlert } from "lucide-react";
import { formatINR, formatQuantity, mulDivRound, type CostLine, type ProductCost } from "@technofluid/core";
import { Badge } from "@/components/ui";

/**
 * Products → a product → what one pack costs to make, before GST (Sharnya & Gaurav, 16 Dec 2026),
 * Admin only: the recipe's raw materials at their cost price (premixes / blends followed down to
 * what they're made of) plus the packing, each line shown, and how far the current selling
 * prices are above it. Anything without a cost price is listed, never guessed.
 */
export function ProductCostSection({
  cost: c,
  packQty,
  baseUnit,
  sell,
}: {
  cost: ProductCost;
  packQty: number;
  baseUnit: "L" | "kg" | "piece";
  /** Current pack prices (before GST), when set. */
  sell: { distributor: number | null; dealer: number | null } | null;
}) {
  const missing = [...c.materials, ...c.packing].filter((l) => l.problem && !l.problem.startsWith("no %"));
  const perUnit = baseUnit !== "piece" && packQty > 0 ? mulDivRound(c.totalPaise, 1000, Math.round(packQty * 1000)) : null;
  return (
    <section className="rounded-sheet border border-line bg-surface p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
          <Coins className="size-5" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-label font-semibold text-accent">Cost to make one pack (before GST)</p>
          <p className="num text-stat font-semibold text-ink">{formatINR(c.totalPaise)}</p>
          <p className="num mt-0.5 text-label text-ink-muted">
            Materials {formatINR(c.materialsPaise)} + packing {formatINR(c.packingPaise)}
            {perUnit !== null ? ` · ${formatINR(perUnit)} per ${baseUnit}` : ""}
          </p>
        </div>
        {c.complete ? <Badge tone="success">Complete</Badge> : <Badge tone="warning" title="Some costs are missing, so this is less than the real cost">Not complete yet</Badge>}
      </div>

      {sell && (sell.distributor !== null || sell.dealer !== null) ? (
        <div className="mt-3 grid grid-cols-2 gap-3">
          {(["distributor", "dealer"] as const).map((k) =>
            sell[k] === null ? null : (
              <div key={k} className="rounded-control border border-line bg-surface-alt px-3 py-2">
                <p className="text-caption text-ink-muted">{k === "distributor" ? "Distributor price" : "Dealer price"} now</p>
                <p className="num text-body font-medium text-ink">{formatINR(sell[k]!)}</p>
                <p className={clsx("num text-caption", sell[k]! < c.totalPaise ? "text-danger" : "text-ink-subtle")}>
                  {formatINR(sell[k]! - c.totalPaise)} over cost
                  {c.totalPaise > 0 ? ` (${(((sell[k]! - c.totalPaise) / c.totalPaise) * 100).toFixed(1)}%)` : ""}
                </p>
              </div>
            ),
          )}
        </div>
      ) : null}

      <div className="mt-4 overflow-hidden rounded-control border border-line">
        {c.materials.length ? <Head>Materials</Head> : null}
        {c.materials.map((l, i) => (
          <Row key={`m${i}`} line={l} />
        ))}
        {c.packing.length ? <Head>Packing</Head> : null}
        {c.packing.map((l, i) => (
          <Row key={`p${i}`} line={l} />
        ))}
        <div className="flex items-center justify-between gap-3 border-t-2 border-line bg-surface-alt px-3 py-2">
          <span className="text-body font-semibold text-ink">Cost of one pack</span>
          <span className="num text-title font-semibold text-ink">{formatINR(c.totalPaise)}</span>
        </div>
      </div>

      {missing.length || c.notes.length ? (
        <div className="mt-3 space-y-1">
          {missing.length ? (
            <p className="flex items-start gap-1.5 text-label text-warning">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Not counted yet: {missing.map((l) => `${l.itemName ?? l.label} (${l.problem})`).join(", ")}. Set cost prices on Stock → the item.
            </p>
          ) : null}
          {c.notes.map((n) => (
            <p key={n} className="text-label text-ink-muted">
              {n}
            </p>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function Head({ children }: { children: string }) {
  return <p className="border-t border-line-row bg-surface-alt px-3 py-1 text-caption font-medium text-ink-muted first:border-t-0">{children}</p>;
}

function Row({ line: l }: { line: CostLine }) {
  const qty = l.qtyMilli !== null && l.unit ? (l.unit === "piece" ? `${l.qtyMilli / 1000}` : formatQuantity(l.qtyMilli, l.unit)) : null;
  const warn = l.costPaise === null && !(l.problem ?? "").startsWith("no %");
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line-row px-3 py-2">
      <div className="min-w-0">
        <p className="text-body text-ink">
          {qty ? `${qty} × ` : ""}
          {l.itemName ?? l.label}
          {l.via.length ? <span className="text-caption text-ink-subtle"> via {l.via.join(" → ")}</span> : null}
        </p>
        <p className={clsx("text-caption", warn ? "text-warning" : "text-ink-subtle")}>
          {l.pricePaise !== null
            ? `${formatINR(l.pricePaise)} ${l.unit === "piece" ? "each" : `per ${l.unit}`} · ${l.priceFrom === "typed" ? "cost price" : "running average"}`
            : l.problem}
        </p>
      </div>
      <span className={clsx("num shrink-0 text-body font-medium whitespace-nowrap", warn ? "text-warning" : "text-ink")}>
        {l.costPaise === null ? "-" : formatINR(l.costPaise)}
      </span>
    </div>
  );
}
