import { Boxes, CircleHelp, TriangleAlert } from "lucide-react";
import { SummaryCard } from "@/components/SummaryCard";
import { useMemo, useState } from "react";
import { formatINR, formatQuantity, milliCsv, paiseCsv, toCsv, inOtherUnit } from "@technofluid/core";
import { Badge, EmptyState, FilterPill, FilterSelect, SearchInput, StatTiles, Table, Td, Th, Tr } from "@/components/ui";
import { KIND_LABEL } from "@/features/stock/stockFormat";
import { useStockValueReport } from "@/hooks/useReports";
import type { ItemKind } from "@/services/stockService";
import { otherUnitPrice } from "@/features/stock/OtherUnitText";
import { printNameOf } from "@/services/stockService";
import { fileDay, NotReady, PER_UNIT, ReportBar, Stat } from "./reportParts";
import { useStaff } from "@/features/auth/session";
import { canSeeCosts } from "@/lib/access";

const COST_FROM = { typed: "cost price", average: "running average", bills: "average of bills" } as const;

const STATE_TEXT = { valued: "", noCost: "No cost yet", belowZero: "Below zero" } as const;

/**
 * Stock value (as of now): on hand × the weighted average purchase price (ex-GST) over
 * every active bill. Items never bought (made in-house, or not yet billed) show their
 * quantity with "no cost yet"; below-zero items are flagged; neither is in the total.
 */
export function StockValueReportView() {
  const { role, access } = useStaff();
  const { state, refresh } = useStockValueReport(canSeeCosts(access));
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<ItemKind | "">("");
  const [showEmpty, setShowEmpty] = useState(false);
  const r = state.status === "ready" ? state.data : null;

  // Reports print each item's print name (16 Dec 2026), else its name.
  const printed = (x: { id: string; name: string }) => {
    const it = r?.items.get(x.id);
    return it ? printNameOf(it) : x.name;
  };
  const rows = useMemo(() => {
    if (!r) return [];
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return r.rows.filter((x) => (showEmpty || x.onHandMilli !== 0) && (!kind || x.kind === kind) && words.every((w) => `${x.name} ${printed(x)}`.toLowerCase().includes(w)));
  }, [r, search, kind, showEmpty]);
  const emptyCount = r ? r.rows.filter((x) => x.onHandMilli === 0).length : 0;
  const noCostInStock = r ? r.rows.filter((x) => x.state === "noCost" && x.onHandMilli > 0).length : 0;

  const csv = r
    ? () => {
        const out: (string | number | null)[][] = [["Item", "Kind", "Unit", "On hand", "Cost per unit (ex-GST)", "Cost from", "Value", "Note"]];
        for (const x of r.rows) out.push([printed(x), KIND_LABEL[x.kind as ItemKind] ?? x.kind, x.baseUnit, milliCsv(x.onHandMilli), x.costPaise === null ? null : paiseCsv(x.costPaise), x.costFrom ? COST_FROM[x.costFrom] : null, x.valuePaise === null ? null : paiseCsv(x.valuePaise), STATE_TEXT[x.state] || null]);
        out.push(["Total", null, null, null, null, null, paiseCsv(r.totalPaise), `${r.noCostCount} with no cost yet, ${r.belowZeroCount} below zero (not counted)`]);
        return { fileName: `Stock value ${fileDay(state.status === "ready" ? state.asOf : new Date())}`, text: toCsv(out) };
      }
    : null;

  return (
    <>
      <ReportBar asOf={state.status === "ready" ? state.asOf : null} loading={state.status === "loading"} onRefresh={refresh} csv={csv}>
        {r ? (
          <>
            <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder="Item name" className="w-64" aria-label="Search" />
            <FilterSelect label="Kind" value={kind} onChange={(v) => setKind(v as ItemKind | "")} options={[["", "All kinds"], ...(Object.keys(KIND_LABEL) as ItemKind[]).map((k): [string, string] => [k, KIND_LABEL[k]])]} />
            <FilterPill active={showEmpty} onClick={() => setShowEmpty(!showEmpty)}>
              Show items with nothing in stock ({emptyCount})
            </FilterPill>
          </>
        ) : null}
      </ReportBar>
      <NotReady state={state} onRetry={refresh} />
      {r ? (
        <>
          <div className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SummaryCard icon={<Boxes />} tone="brand" label="Stock is worth (before GST)" value={formatINR(r.totalPaise)} sub={canSeeCosts(access) ? "Cost price × what's in stock" : "Average purchase price × what's in stock"} />
            <SummaryCard icon={<CircleHelp />} tone={noCostInStock ? "warning" : "neutral"} label="Items with no cost yet" value={String(noCostInStock)} sub="Not counted in the worth" />
            <SummaryCard icon={<TriangleAlert />} tone={r.belowZeroCount ? "danger" : "neutral"} label="Items below zero" value={String(r.belowZeroCount)} sub="Sold more than recorded. Not counted" />
          </div>

          {rows.length === 0 ? (
            <EmptyState icon={<Boxes />} title="No item matches">
              Try other words, another kind, or show items with nothing in stock.
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Item</Th>
                  <Th>Kind</Th>
                  <Th align="right">On hand</Th>
                  <Th align="right">{canSeeCosts(access) ? "Cost" : "Average price"}</Th>
                  <Th align="right">Value</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <Tr key={x.id}>
                    <Td>
                      {printed(x)}
                      {printed(x) !== x.name ? <span className="block text-caption text-ink-subtle">{x.name}</span> : null}
                    </Td>
                    <Td muted>{KIND_LABEL[x.kind as ItemKind] ?? x.kind}</Td>
                    <Td num className="whitespace-nowrap">
                      {formatQuantity(x.onHandMilli, x.baseUnit)}
                      {(() => {
                        const o = inOtherUnit(x.onHandMilli, x.baseUnit, r?.items.get(x.id)?.densityKgPerL ?? null);
                        return o ? <span className="block text-caption text-ink-subtle">{formatQuantity(o.milli, o.unit)}</span> : null;
                      })()}
                    </Td>
                    <Td num className="whitespace-nowrap">
                      {x.costPaise === null ? "-" : `${formatINR(x.costPaise)}${PER_UNIT[x.baseUnit]}`}
                      {x.costPaise !== null && otherUnitPrice(x.costPaise, x.baseUnit, r.items.get(x.id)?.densityKgPerL) ? (
                        <span className="block text-caption text-ink-subtle">{otherUnitPrice(x.costPaise, x.baseUnit, r.items.get(x.id)?.densityKgPerL)}</span>
                      ) : null}
                      {x.costFrom && canSeeCosts(access) ? <span className="block text-caption text-ink-subtle">{COST_FROM[x.costFrom]}</span> : null}
                    </Td>
                    <Td num className="whitespace-nowrap">
                      {x.state === "valued" ? formatINR(x.valuePaise ?? 0) : <Badge tone={x.state === "belowZero" ? "danger" : "warning"}>{STATE_TEXT[x.state]}</Badge>}
                    </Td>
                  </Tr>
                ))}
                <Tr>
                  <Td colSpan={4} className="border-b-0 font-semibold">
                    {search || kind ? "Total of these items" : "Total"}
                  </Td>
                  <Td num className="border-b-0 font-semibold">
                    {formatINR(rows.reduce((sum, x) => sum + (x.valuePaise ?? 0), 0))}
                  </Td>
                </Tr>
              </tbody>
            </Table>
          )}
          <p className="mt-4 max-w-4xl text-caption text-ink-subtle">
            Cost is the bill's value before GST; freight isn't spread over items yet. Items made in-house get a value once production costing exists. As of now only, not as of a past date.
          </p>
        </>
      ) : null}
    </>
  );
}
