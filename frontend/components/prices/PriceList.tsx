"use client";

import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { TierPrice } from "@/lib/api/prices";
import { formatPaise } from "@/lib/format";
import { useMyPrices } from "@/lib/hooks/useMyPrices";

const SEGMENTS = ["All", "Automotive", "Industrial"] as const;

function PriceCell({ price }: { price: TierPrice | null | undefined }) {
  if (!price) return <span className="text-xs text-textSecondary">No price yet</span>;
  return (
    <div>
      <p className="font-semibold text-textPrimary">{formatPaise(price.packPricePaise)}</p>
      {price.pricePer && price.pricePer !== "per pack" ? (
        <p className="text-xs text-textSecondary">
          {formatPaise(price.listPricePaise)} {price.pricePer}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The Rate list: every product and pack size at the office app's prices, on the price lists
 * this login may see (dealer: Dealer prices; distributor: Distributor prices; Admin and
 * salesperson: both). Prices are changed only in the office app.
 */
export function PriceList() {
  const { data, error, isLoading, reload } = useMyPrices();
  const [search, setSearch] = useState("");
  const [segment, setSegment] = useState<(typeof SEGMENTS)[number]>("All");

  const showDealer = data?.tiers.includes("Dealer") ?? false;
  const showDistributor = data?.tiers.includes("Distributor") ?? false;
  const both = showDealer && showDistributor;

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.rows ?? []).filter(
      (r) =>
        (segment === "All" || r.segment === segment || r.segment === "Both") &&
        (!q || `${r.name} ${r.packLabel} ${r.sku}`.toLowerCase().includes(q)),
    );
  }, [data, search, segment]);

  return (
    <section className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 flex-1">
            <Input id="price-search" label="Search" placeholder="Product name, grade or pack size" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="flex gap-2">
            {SEGMENTS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSegment(s)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium ${segment === s ? "border-accent bg-accent/10 text-textPrimary" : "border-border text-textSecondary hover:bg-page"}`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-3 text-xs text-textSecondary">
          {both ? "Dealer and Distributor prices" : showDealer ? "Your dealer prices" : showDistributor ? "Your distributor prices" : "Prices"} from the office price list. Prices are before GST; freight is extra.
        </p>
      </Card>

      <Card>
        {isLoading ? (
          <div className="flex items-center gap-3 py-8 text-sm text-textSecondary" role="status">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent" aria-hidden />
            Loading prices…
          </div>
        ) : error ? (
          <div className="flex flex-wrap items-center gap-3 py-6">
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
            <Button size="sm" variant="secondary" onClick={reload}>
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="py-6 text-sm text-textSecondary">{data?.rows.length ? "No products match." : "No products yet."}</p>
        ) : (
          <div className="overflow-x-auto">
            <p className="mb-2 text-xs text-textSecondary">{rows.length} pack sizes</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-textSecondary">
                  <th className="py-2 pr-3 font-medium">Product</th>
                  <th className="py-2 pr-3 font-medium">Pack</th>
                  {showDealer ? <th className="py-2 pr-3 text-right font-medium">{both ? "Dealer price" : "Price per pack"}</th> : null}
                  {showDistributor ? <th className="py-2 text-right font-medium">{both ? "Distributor price" : "Price per pack"}</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.sku} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3">
                      <p className="text-textPrimary">
                        {r.name}
                        {r.canOrder === false ? <span className="ml-2 rounded-full bg-page px-2 py-0.5 text-xs font-medium text-textSecondary">Can&apos;t order</span> : null}
                      </p>
                      {r.segment ? <p className="text-xs text-textSecondary">{r.segment === "Both" ? "Automotive and Industrial" : r.segment}</p> : null}
                    </td>
                    <td className="py-2 pr-3 text-textSecondary">{r.packLabel}</td>
                    {showDealer ? (
                      <td className="py-2 pr-3 text-right">
                        <PriceCell price={r.dealer} />
                      </td>
                    ) : null}
                    {showDistributor ? (
                      <td className="py-2 text-right">
                        <PriceCell price={r.distributor} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </section>
  );
}
