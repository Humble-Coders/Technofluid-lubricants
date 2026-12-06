import clsx from "clsx";
import { Boxes, Search } from "lucide-react";
import { formatGrams, formatQuantity, PACKING_PARTS, partItem } from "@technofluid/core";
import { Badge, EmptyState, ErrorState, LoadingState, TableFooter, tableClass } from "@/components/ui";
import type { LoadState } from "@/hooks/useProducts";
import type { ItemKind, StockItem } from "@/services/stockService";
import { KIND_LABEL, searchText, unitWord } from "@/features/stock/stockFormat";
import { OtherUnitText } from "@/features/stock/OtherUnitText";

/** What Products → Show can list besides the products themselves (Gaurav's Sheet1–3). */
export type MaterialKind = Exclude<ItemKind, "product_pool">;
export const MATERIAL_KINDS: MaterialKind[] = ["raw_material", "premix", "blend", "consumable"];

/** Raw materials, premixes, blends and packing, filtered by kind and the search words. */
export function filterMaterials(items: StockItem[], kind: MaterialKind | "materials", search: string): StockItem[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items
    .filter((i) => i.kind !== "product_pool" && (kind === "materials" || i.kind === kind) && words.every((w) => searchText(i).includes(w)))
    .sort((a, b) => MATERIAL_KINDS.indexOf(a.kind as MaterialKind) - MATERIAL_KINDS.indexOf(b.kind as MaterialKind) || a.name.localeCompare(b.name));
}

/**
 * Products → Show: Raw materials / Premixes / Blends / Packing. The same items as on Stock,
 * listed with what they are (code, other names, unit, density, recipe); clicking one opens
 * its details, recipe and stock.
 */
/** A packing item's empty weight: set in the app, else Gaurav's Sheet1 value, else not known. */
function emptyWeight(item: StockItem): { grams: number; sheet: boolean } | null {
  if (item.emptyWeightGrams !== null) return { grams: item.emptyWeightGrams, sheet: false };
  const sheet = PACKING_PARTS.find((p) => partItem(p, [item])?.id === item.id)?.sheetGrams ?? null;
  return sheet === null ? null : { grams: sheet, sheet: true };
}

export function MaterialsList({
  state,
  rows,
  total,
  showKind,
  selectedId,
  onSelect,
}: {
  state: LoadState<StockItem[]>;
  rows: StockItem[];
  total: number;
  showKind: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const packing = rows.some((i) => i.kind === "consumable");
  if (state.status === "loading") return <LoadingState className="flex-1" />;
  if (state.status === "error")
    return (
      <div className="min-h-0 flex-1">
        <ErrorState title="Could not load these">{state.message}</ErrorState>
      </div>
    );
  if (rows.length === 0)
    return (
      <div className="min-h-0 flex-1">
        {total === 0 ? (
          <EmptyState icon={<Boxes />} title="None yet">
            Add them on Stock → Add item.
          </EmptyState>
        ) : (
          <EmptyState icon={<Search />} title="Nothing matches">
            Try fewer words, or pick another kind.
          </EmptyState>
        )}
      </div>
    );

  return (
    <>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className={tableClass.table}>
          <thead>
            <tr>
              <th className={clsx(tableClass.th, "text-left")}>Item</th>
              {showKind ? <th className={clsx(tableClass.th, "text-left")}>Kind</th> : null}
              <th className={clsx(tableClass.th, "text-left")}>Also called</th>
              <th className={clsx(tableClass.th, "text-left")}>Unit</th>
              <th className={clsx(tableClass.th, tableClass.right)}>Density</th>
              {packing ? <th className={clsx(tableClass.th, tableClass.right)}>Empty weight</th> : null}
              <th className={clsx(tableClass.th, tableClass.right)}>On hand</th>
              <th className={clsx(tableClass.th, "text-left")}>Recipe</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => {
              const selected = i.id === selectedId;
              const wantsDensity = i.unitSet && (i.baseUnit === "L" || i.baseUnit === "kg");
              return (
                <tr
                  key={i.id}
                  aria-selected={selected}
                  onClick={() => onSelect(selected ? null : i.id)}
                  className={clsx(tableClass.tr, tableClass.trOpen, selected && tableClass.trSelected)}
                >
                  <td className={clsx(tableClass.td, "max-w-72")}>
                    <span className="block truncate font-medium text-ink">{i.name}</span>
                    {i.code && i.code !== i.name.toLowerCase() ? <span className="block font-mono text-caption text-ink-subtle">{i.code}</span> : null}
                  </td>
                  {showKind ? <td className={clsx(tableClass.td, "whitespace-nowrap text-ink-muted")}>{KIND_LABEL[i.kind]}</td> : null}
                  <td className={clsx(tableClass.td, "max-w-56 truncate text-label text-ink-muted")} title={i.aliases.join(", ")}>
                    {i.aliases.join(", ") || "-"}
                  </td>
                  <td className={clsx(tableClass.td, "whitespace-nowrap text-ink-muted")}>
                    {i.unitSet ? unitWord(i.baseUnit) : <Badge tone="warning">Not set</Badge>}
                  </td>
                  <td className={clsx(tableClass.td, tableClass.num)}>
                    {i.densityKgPerL ? `${i.densityKgPerL} kg/L` : wantsDensity ? <span className="text-label text-warning">Missing</span> : "-"}
                  </td>
                  {packing ? <EmptyWeightCell item={i} /> : null}
                  <td className={clsx(tableClass.td, tableClass.num, i.onHandMilli < 0 ? "text-danger" : "text-ink")}>
                    {i.unitSet ? (
                      <>
                        {formatQuantity(i.onHandMilli, i.baseUnit)}
                        <OtherUnitText milli={i.onHandMilli} unit={i.baseUnit} density={i.densityKgPerL} />
                      </>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td className={clsx(tableClass.td, "max-w-80 truncate font-mono text-caption text-ink-muted")} title={i.recipe.join("  ")}>
                    {i.recipe.length ? i.recipe.join("  ") : "-"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TableFooter shown={rows.length} total={total} noun={total === 1 ? "item" : "items"} />
    </>
  );
}

function EmptyWeightCell({ item }: { item: StockItem }) {
  if (item.kind !== "consumable") return <td className={clsx(tableClass.td, tableClass.num, "text-ink-muted")}>-</td>;
  const w = emptyWeight(item);
  return (
    <td className={clsx(tableClass.td, tableClass.num)} title={w?.sheet ? "From Sheet1" : undefined}>
      {w ? (
        <>
          {formatGrams(w.grams)}
          {w.sheet ? <span className="ml-1 text-caption text-ink-subtle">Sheet1</span> : null}
        </>
      ) : (
        <span className="text-label text-warning">Not known</span>
      )}
    </td>
  );
}
