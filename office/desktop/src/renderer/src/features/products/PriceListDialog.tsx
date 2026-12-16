import { useMemo, useState } from "react";
import { formatINR, markupFor, productCost, suggestedPrices, type CostPrices, type PricingSettings } from "@technofluid/core";
import { Banner, Button, Dialog, FilterPill, Input, Table, Td, Th, Tr } from "@/components/ui";
import type { Product } from "@/services/productService";
import { editProduct } from "@/services/productEditService";
import { savePricingDefaults } from "@/services/pricingService";
import type { StockItem } from "@/services/stockService";

const pct = (bp: number) => (bp / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const unitOf = (pricePer: string) => pricePer.replace(/^per\s+/i, "");

/**
 * Products → "Price list from cost" (Gaurav & Sharnya, 16 Dec 2026), Admin only: every product's
 * cost, the distributor and dealer prices it gives (cost + X%, then + Y%, rounded off to the
 * rupee) next to today's, the default % to change, and "Apply" for the ones ticked. Products
 * whose cost isn't complete are left out of applying, so a price is never set too low.
 */
export function PriceListDialog({
  products,
  items,
  prices,
  settings,
  recipeOf,
  measuredOf,
  onClose,
}: {
  products: Product[];
  items: StockItem[];
  prices: CostPrices;
  settings: PricingSettings;
  recipeOf: (productKey: string) => readonly string[] | null;
  measuredOf: (productKey: string | null) => number | null;
  onClose: () => void;
}) {
  const [dist, setDist] = useState(pct(settings.distributorBp));
  const [deal, setDeal] = useState(pct(settings.dealerBp));
  const [onlyChanged, setOnlyChanged] = useState(true);
  const [showIncomplete, setShowIncomplete] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      products.flatMap((p) => {
        const cost = productCost({ ...p, measuredDensityKgPerL: measuredOf(p.productKey ?? null) }, items, prices, recipeOf);
        const m = markupFor(settings, p.sku, p.productKey ?? null);
        const s = suggestedPrices(cost.totalPaise, p, m);
        if (!s) return [];
        const changed = p.distributorPricePaise !== s.distributorPaise || p.dealerPricePaise !== s.dealerPaise || p.pricePer !== s.pricePer;
        return [{ p, cost, m, s, changed, own: m.distributorFrom !== "default" || m.dealerFrom !== "default" }];
      }),
    [products, items, prices, settings, recipeOf, measuredOf],
  );
  const shown = rows.filter((r) => (showIncomplete || r.cost.complete) && (!onlyChanged || r.changed));
  const incomplete = rows.filter((r) => !r.cost.complete).length;
  const applicable = shown.filter((r) => r.cost.complete && r.changed);
  const chosen = applicable.filter((r) => ticked.has(r.p.sku));

  const toBp = (t: string) => {
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 && n <= 1000 && Math.round(n * 100) === n * 100 ? Math.round(n * 100) : null;
  };
  const saveDefaults = async () => {
    const d = toBp(dist);
    const e = toBp(deal);
    if (d === null || e === null) return setNotice("Enter the % like 10 or 12.5.");
    setBusy(true);
    setNotice(null);
    try {
      await savePricingDefaults(d, e);
      setNotice("Default % saved. The list below now uses it.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    setBusy(true);
    setErrors([]);
    const failed: string[] = [];
    for (const [i, r] of chosen.entries()) {
      setProgress(`Applying ${i + 1} of ${chosen.length}…`);
      try {
        await editProduct(
          r.p.sku,
          { distributorPrice: r.s.distributorPaise, dealerPrice: r.s.dealerPaise, ...(r.p.pricePer === r.s.pricePer ? {} : { pricePer: r.s.pricePer }) },
          `From cost ${formatINR(r.s.costPaise)} + ${pct(r.m.distributorBp)}% / + ${pct(r.m.dealerBp)}%`,
        );
      } catch (err) {
        failed.push(`${r.p.name} ${r.p.packLabel}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setErrors(failed);
    setProgress(`Applied ${chosen.length - failed.length} of ${chosen.length}.`);
    setTicked(new Set());
    setBusy(false);
  };
  const allTicked = applicable.length > 0 && applicable.every((r) => ticked.has(r.p.sku));

  return (
    <Dialog
      title="Price list from cost"
      subtitle="Distributor = cost + X%, dealer = distributor + Y%, rounded off to the rupee. Nothing changes until you apply."
      size="lg"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          {progress ? <span className="mr-auto text-label text-ink-muted">{progress}</span> : null}
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Close
          </Button>
          <Button variant="primary" loading={busy && chosen.length > 0} disabled={busy || chosen.length === 0} onClick={() => void apply()}>
            Apply {chosen.length || ""} {chosen.length === 1 ? "price" : "prices"}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-end gap-3 rounded-control border border-line bg-surface-alt p-3">
        <label className="text-label text-ink-muted">
          Distributor: cost +
          <Input value={dist} onChange={(e) => setDist(e.target.value)} inputMode="decimal" className="num ml-1 inline-block w-20" aria-label="Default distributor %" />%
        </label>
        <label className="text-label text-ink-muted">
          Dealer: distributor +
          <Input value={deal} onChange={(e) => setDeal(e.target.value)} inputMode="decimal" className="num ml-1 inline-block w-20" aria-label="Default dealer %" />%
        </label>
        <Button size="sm" disabled={busy || (toBp(dist) === settings.distributorBp && toBp(deal) === settings.dealerBp)} onClick={() => void saveDefaults()}>
          Save default %
        </Button>
        <span className="text-caption text-ink-subtle">For every product without its own % (set on the product).</span>
      </div>
      {notice ? <p className="mt-2 text-label text-ink-muted">{notice}</p> : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <FilterPill active={onlyChanged} onClick={() => setOnlyChanged(!onlyChanged)}>
          Only where the price changes
        </FilterPill>
        <FilterPill active={showIncomplete} onClick={() => setShowIncomplete(!showIncomplete)}>
          Show cost not complete ({incomplete})
        </FilterPill>
        <span className="ml-auto text-label text-ink-muted">{shown.length} shown</span>
      </div>
      {errors.length ? (
        <Banner tone="warning" title="Some prices weren't applied" className="mt-2">
          {errors.join(" · ")}
        </Banner>
      ) : null}

      <div className="mt-2 max-h-[55vh] overflow-y-auto">
        <Table>
          <thead>
            <tr>
              <Th className="w-8">
                <input
                  type="checkbox"
                  aria-label="Tick all"
                  checked={allTicked}
                  onChange={() => setTicked(allTicked ? new Set() : new Set(applicable.map((r) => r.p.sku)))}
                />
              </Th>
              <Th>Product</Th>
              <Th align="right">Cost</Th>
              <Th align="right">Distributor</Th>
              <Th align="right">Dealer</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const unit = unitOf(r.s.pricePer);
              const can = r.cost.complete && r.changed;
              return (
                <Tr key={r.p.sku}>
                  <Td>
                    <input
                      type="checkbox"
                      aria-label={`Apply ${r.p.name} ${r.p.packLabel}`}
                      disabled={!can}
                      checked={ticked.has(r.p.sku)}
                      onChange={() =>
                        setTicked((t) => {
                          const n = new Set(t);
                          if (n.has(r.p.sku)) n.delete(r.p.sku);
                          else n.add(r.p.sku);
                          return n;
                        })
                      }
                    />
                  </Td>
                  <Td>
                    <span className="block text-body text-ink">
                      {r.p.name} {r.p.grade}
                    </span>
                    <span className="block text-caption text-ink-subtle">
                      {r.p.packLabel}
                      {r.own ? ` · own % (+${pct(r.m.distributorBp)}% / +${pct(r.m.dealerBp)}%)` : ""}
                      {!r.cost.complete ? " · cost not complete" : ""}
                    </span>
                  </Td>
                  <Td num className="whitespace-nowrap">
                    {formatINR(r.s.costPaise)}
                    <span className="block text-caption text-ink-subtle">per {unit}</span>
                  </Td>
                  <Td num className="whitespace-nowrap">
                    {formatINR(r.s.distributorPaise)}
                    <span className="block text-caption text-ink-subtle">now {r.p.distributorPricePaise === null ? "-" : formatINR(r.p.distributorPricePaise)}</span>
                  </Td>
                  <Td num className="whitespace-nowrap">
                    {formatINR(r.s.dealerPaise)}
                    <span className="block text-caption text-ink-subtle">now {r.p.dealerPricePaise === null ? "-" : formatINR(r.p.dealerPricePaise)}</span>
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </div>
    </Dialog>
  );
}
