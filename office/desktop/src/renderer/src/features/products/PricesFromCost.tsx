import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import { formatINR, markupFor, suggestedPrices, type MarkupFrom, type PricingSettings, type ProductCost } from "@technofluid/core";
import { Button, Input } from "@/components/ui";
import type { Product } from "@/services/productService";
import { editProduct } from "@/services/productEditService";
import { saveOwnMarkup } from "@/services/pricingService";

const FROM: Record<MarkupFrom, string> = { default: "default", product: "this product's own", pack: "this pack's own" };
const pct = (bp: number) => `${(bp / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;
const unitOf = (pricePer: string) => pricePer.replace(/^per\s+/i, "");

/**
 * Products → a product → prices worked out from its cost (Gaurav & Sharnya, 16 Dec 2026), Admin
 * only: distributor = cost + X%, dealer = distributor + Y%, rounded off to the rupee, next to the
 * current prices. "Apply" saves them through editProduct (logged like any price change). The %
 * can be changed for this product — all its pack sizes or this pack only.
 */
export function PricesFromCost({ product: p, cost, settings }: { product: Product; cost: ProductCost; settings: PricingSettings }) {
  const m = markupFor(settings, p.sku, p.productKey ?? null);
  const s = suggestedPrices(cost.totalPaise, p, m);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [dist, setDist] = useState("");
  const [deal, setDeal] = useState("");
  const [scope, setScope] = useState<"product" | "pack">("product");

  if (!s) return null;
  const unit = unitOf(s.pricePer);
  const same = p.distributorPricePaise === s.distributorPaise && p.dealerPricePaise === s.dealerPaise && p.pricePer === s.pricePer;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      return true;
    } catch (err) {
      setMsg({ tone: "error", text: err instanceof Error ? err.message : String(err) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const apply = () =>
    run(
      () =>
        editProduct(
          p.sku,
          { distributorPrice: s.distributorPaise, dealerPrice: s.dealerPaise, ...(p.pricePer === s.pricePer ? {} : { pricePer: s.pricePer }) },
          `From cost ${formatINR(s.costPaise)} + ${pct(m.distributorBp)} / + ${pct(m.dealerBp)}`,
        ),
      "Prices applied.",
    );
  const toBp = (t: string): number | null | "bad" => {
    if (!t.trim()) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 && n <= 1000 && Math.round(n * 100) === n * 100 ? Math.round(n * 100) : "bad";
  };
  const target = scope === "product" && p.productKey ? { productKey: p.productKey } : { sku: p.sku };
  const saveOwn = async () => {
    const d = toBp(dist);
    const e = toBp(deal);
    if (d === "bad" || e === "bad") return setMsg({ tone: "error", text: "Enter a % like 10 or 12.5." });
    if (d === null && e === null) return setMsg({ tone: "error", text: "Enter at least one %." });
    if (await run(() => saveOwnMarkup(target, d, e), "Own % saved.")) setEditing(false);
  };

  return (
    <section className="rounded-sheet border border-line bg-surface p-4">
      <p className="text-label font-semibold text-ink">Prices from cost</p>
      <p className="mt-0.5 text-caption text-ink-muted">
        Distributor = cost + {pct(m.distributorBp)} ({FROM[m.distributorFrom]}) · Dealer = distributor + {pct(m.dealerBp)} ({FROM[m.dealerFrom]}). Rounded off to
        the rupee.
      </p>

      <div className="mt-3 overflow-hidden rounded-control border border-line">
        <Row label={`Cost per ${unit}`} value={formatINR(s.costPaise)} />
        <Row label={`Distributor price per ${unit}`} value={formatINR(s.distributorPaise)} now={p.distributorPricePaise} />
        <Row label={`Dealer price per ${unit}`} value={formatINR(s.dealerPaise)} now={p.dealerPricePaise} />
      </div>
      {!p.pricePer ? <p className="mt-1 text-caption text-ink-subtle">No "price per" yet: these are {s.pricePer}, and applying sets it.</p> : null}

      {!cost.complete ? (
        <p className="mt-2 flex items-start gap-1.5 text-label text-warning">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          The cost isn't complete yet, so these prices would be too low. Fill in the missing cost prices first.
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" loading={busy && !editing} disabled={!cost.complete || same || busy} onClick={() => void apply()}>
          {same ? "Prices match" : "Apply these prices"}
        </Button>
        {!editing ? (
          <button
            type="button"
            className="text-label font-medium text-accent hover:underline"
            onClick={() => {
              setDist(m.distributorFrom === "default" ? "" : String(m.distributorBp / 100));
              setDeal(m.dealerFrom === "default" ? "" : String(m.dealerBp / 100));
              setScope(m.distributorFrom === "pack" || m.dealerFrom === "pack" ? "pack" : "product");
              setMsg(null);
              setEditing(true);
            }}
          >
            Change % for this product
          </button>
        ) : null}
      </div>

      {editing ? (
        <div className="mt-3 space-y-2 rounded-control border border-line bg-surface-alt p-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-label text-ink-muted">
              Distributor +
              <Input value={dist} onChange={(e) => setDist(e.target.value)} placeholder={pct(settings.distributorBp).replace("%", "")} inputMode="decimal" className="num ml-1 inline-block w-20" aria-label="Distributor %" />
              %
            </label>
            <label className="text-label text-ink-muted">
              Dealer +
              <Input value={deal} onChange={(e) => setDeal(e.target.value)} placeholder={pct(settings.dealerBp).replace("%", "")} inputMode="decimal" className="num ml-1 inline-block w-20" aria-label="Dealer %" />
              %
            </label>
          </div>
          <p className="text-caption text-ink-subtle">Leave one empty to keep the default for it.</p>
          <div className="space-y-1">
            {p.productKey ? (
              <label className="flex items-center gap-2 text-label text-ink">
                <input type="radio" name={`scope-${p.sku}`} checked={scope === "product"} onChange={() => setScope("product")} />
                All pack sizes of {p.name}
              </label>
            ) : null}
            <label className="flex items-center gap-2 text-label text-ink">
              <input type="radio" name={`scope-${p.sku}`} checked={scope === "pack"} onChange={() => setScope("pack")} />
              Only this pack ({p.packLabel})
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" loading={busy} onClick={() => void saveOwn()}>
              Save %
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => saveOwnMarkup(target, null, null), "Back to the default %.").then((ok) => ok && setEditing(false))}>
              Use the default %
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {msg ? <p className={msg.tone === "ok" ? "mt-2 text-label text-success" : "mt-2 text-label text-danger"}>{msg.text}</p> : null}
    </section>
  );
}

function Row({ label, value, now }: { label: string; value: string; now?: number | null }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line-row px-3 py-2 first:border-t-0">
      <span className="text-body text-ink">{label}</span>
      <span className="num text-right">
        <span className="text-body font-semibold text-ink">{value}</span>
        {now !== undefined ? <span className="block text-caption text-ink-subtle">now {now === null ? "not set" : formatINR(now)}</span> : null}
      </span>
    </div>
  );
}
