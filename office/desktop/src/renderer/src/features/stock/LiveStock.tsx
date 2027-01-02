import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { AlertTriangle, Boxes, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { densityResolver, formatQuantity, indiaDate, parseQuantityToMilli, inOtherUnit } from "@technofluid/core";
import { DensityDetail } from "@/features/products/DensityDetail";
import { useStaff } from "@/features/auth/session";
import { useCostPrices } from "@/hooks/useCostPrices";
import { canSeeCosts } from "@/lib/access";
import { CostPriceSection } from "./CostPriceSection";
import {
  Badge,
  Banner,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  FilterPill,
  FilterSelect,
  IconButton,
  Input,
  LoadingState,
  Menu,
  SearchInput,
  Section,
  SidePanel,
} from "@/components/ui";
import { useMovements } from "@/hooks/useStock";
import type { LoadState } from "@/hooks/useProducts";
import type { Product } from "@/services/productService";
import {
  deleteStockItem,
  isMix,
  newRequestId,
  recordStockMovements,
  saveProductMeasuredDensity,
  saveStockItem,
  type ItemKind,
  type StockItem,
} from "@/services/stockService";
import { MovementList } from "./MovementList";
import { MixRecipeSection } from "./MixRecipeSection";
import { StockItemForm } from "./StockItemForm";
import { KIND_LABEL, packsSummary, searchText, unitWord } from "./stockFormat";
import { UnitQtyInput } from "./UnitQtyInput";
import { useDraft } from "@/lib/drafts";

type KindFilter = "all" | ItemKind;
const ROW_HEIGHT = 44;

/** Everything we count, how much is on hand now, and packs that could be filled. */
export function LiveStock({
  items,
  products,
  canEdit,
  allocated = null,
}: {
  items: LoadState<StockItem[]>;
  products: Product[];
  canEdit: boolean;
  /** Set aside for orders per product (milli), or null when not known / not shown. */
  allocated?: Map<string, number> | null;
}) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [belowZeroOnly, setBelowZeroOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const list = items.status === "ready" ? items.data : [];
  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return list.filter(
      (i) =>
        (kind === "all" || i.kind === kind) &&
        (!belowZeroOnly || i.onHandMilli < 0) &&
        words.every((w) => searchText(i).includes(w)),
    );
  }, [list, search, kind, belowZeroOnly]);
  const belowZeroCount = useMemo(() => list.filter((i) => i.onHandMilli < 0).length, [list]);
  const selected = list.find((i) => i.id === selectedId) ?? null;

  return (
    <>
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="mb-4 flex shrink-0 flex-wrap items-center gap-2">
          <SearchInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setSearch("")}
            onClear={() => setSearch("")}
            placeholder="Search"
            className="w-64"
            aria-label="Search stock"
          />
          <FilterSelect
            label="Kind"
            value={kind}
            onChange={(v) => setKind(v as KindFilter)}
            options={[
              ["all", "All"],
              ["product_pool", "Products"],
              ["raw_material", "Raw materials"],
              ["premix", "Premixes"],
              ["blend", "Blends"],
              ["consumable", "Consumables"],
            ]}
          />
          {belowZeroCount > 0 || belowZeroOnly ? (
            <FilterPill active={belowZeroOnly} onClick={() => setBelowZeroOnly((v) => !v)} icon={<AlertTriangle />}>
              Below zero ({belowZeroCount})
            </FilterPill>
          ) : null}
          <div className="flex-1" />
          {canEdit ? (
            <Button
              variant="primary"
              icon={<Plus />}
              onClick={() => {
                setSelectedId(null);
                setAdding(true);
              }}
            >
              Add item
            </Button>
          ) : null}
        </div>

        {items.status === "loading" ? (
          <LoadingState className="flex-1" />
        ) : items.status === "error" ? (
          <ErrorState title="Stock could not be loaded">{items.message}</ErrorState>
        ) : filtered.length === 0 ? (
          <EmptyState icon={<Boxes />} title={list.length === 0 ? "No stock items yet" : "Nothing matches"}>
            {list.length === 0 ? "Product stock pools are created from the products automatically." : "Try fewer words, or clear the filters."}
          </EmptyState>
        ) : (
          <StockTable
            rows={filtered}
            allocated={allocated}
            products={products}
            selectedId={selectedId}
            onSelect={(id) => {
              setAdding(false);
              setSelectedId(id);
            }}
          />
        )}
      </section>

      {adding ? (
        <Panel title="New raw material or consumable" onClose={() => setAdding(false)}>
          <StockItemForm
            item={null}
            onDone={(id) => {
              setAdding(false);
              if (id) setSelectedId(id);
            }}
          />
        </Panel>
      ) : selected ? (
        <ItemPanel
          key={selected.id}
          item={selected}
          items={list}
          products={products}
          canEdit={canEdit}
          onClose={() => setSelectedId(null)}
        />
      ) : null}
    </>
  );
}

function StockTable({
  rows,
  allocated,
  products,
  selectedId,
  onSelect,
}: {
  rows: StockItem[];
  allocated: Map<string, number> | null;
  products: Product[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });
  // Narrow window: keep item and on-hand, drop kind and packs.
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setCompact((entry?.contentRect.width ?? 1200) < 760));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Total = free + set aside (30 Dec 2026), when orders are known.
  const split = allocated !== null;
  const cols = compact
    ? "grid-cols-[minmax(160px,1fr)_128px]"
    : split
      ? "grid-cols-[minmax(200px,2fr)_104px_120px_112px_120px_minmax(160px,2fr)]"
      : "grid-cols-[minmax(200px,2fr)_112px_128px_minmax(180px,2fr)]";
  const setAside = (item: StockItem) => (allocated && item.kind === "product_pool" && item.productKey ? (allocated.get(item.productKey) ?? 0) : 0);

  return (
    <div ref={scrollRef} className="-ml-3 min-h-0 flex-1 overflow-auto pl-3">
      <div
        className={clsx(
          "sticky top-0 z-10 grid h-10 items-center gap-6 border-b border-line bg-surface text-label font-medium whitespace-nowrap text-ink-muted before:absolute before:inset-y-0 before:-left-3 before:w-3 before:bg-surface",
          cols,
        )}
      >
        <span>Item</span>
        {compact ? null : <span>Kind</span>}
        <span className="text-right">{split && !compact ? "Total" : "On hand"}</span>
        {split && !compact ? <span className="text-right">Set aside</span> : null}
        {split && !compact ? <span className="text-right">Free</span> : null}
        {compact ? null : <span>{split ? "Packs from free stock" : "Packs that could be filled"}</span>}
      </div>
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((v) => {
          const item = rows[v.index]!;
          const isSelected = item.id === selectedId;
          return (
            <div
              key={item.id}
              role="row"
              aria-selected={isSelected}
              onClick={() => onSelect(isSelected ? null : item.id)}
              className={clsx(
                "absolute inset-x-0 grid cursor-pointer items-center gap-6 border-b border-line-row text-body",
                cols,
                isSelected
                  ? "bg-accent-50 before:absolute before:inset-y-0 before:-left-3 before:w-3 before:bg-accent-50 before:shadow-[inset_2px_0_0_var(--color-accent)]"
                  : "hover:bg-surface-alt",
              )}
              style={{ height: ROW_HEIGHT, transform: `translateY(${v.start}px)` }}
            >
              <span className="min-w-0 truncate">
                <span className="font-medium text-ink">{item.name}</span>
                {item.code ? <span className="ml-2 font-mono text-caption text-ink-subtle">{item.code}</span> : null}
              </span>
              {compact ? null : <span className="truncate text-ink-muted">{KIND_LABEL[item.kind]}</span>}
              <span className={clsx("num text-right whitespace-nowrap", item.onHandMilli < 0 ? "text-danger" : "text-ink")}>
                {!item.unitSet ? (
                  <Badge tone="warning">Unit not set</Badge>
                ) : (
                  <>
                    {item.onHandMilli < 0 ? <AlertTriangle className="mr-1 inline size-4 align-[-3px]" aria-hidden /> : null}
                    {formatQuantity(item.onHandMilli, item.baseUnit)}
                    <OtherUnit milli={item.onHandMilli} item={item} />
                  </>
                )}
              </span>
              {split && !compact ? (
                <span className="num text-right whitespace-nowrap text-ink-muted">{setAside(item) > 0 ? formatQuantity(setAside(item), item.baseUnit) : "-"}</span>
              ) : null}
              {split && !compact ? (
                <span className={clsx("num text-right font-medium whitespace-nowrap", item.onHandMilli - setAside(item) < 0 ? "text-danger" : "text-ink")}>
                  {item.unitSet ? formatQuantity(item.onHandMilli - setAside(item), item.baseUnit) : "-"}
                </span>
              ) : null}
              {compact ? null : (
                <span className="truncate text-label text-ink-muted">{packsSummary(split ? { ...item, onHandMilli: item.onHandMilli - setAside(item) } : item, products).join(" · ") || "-"}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Panel({ title, subtitle, onClose, actions, children }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <SidePanel label={title} onClose={onClose}>
      <div className="flex shrink-0 items-start gap-2 px-6 pt-6 pb-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold break-words text-ink">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-label break-words text-ink-muted">{subtitle}</p> : null}
        </div>
        {actions}
        <IconButton label="Close" size="sm" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-6 pb-6">{children}</div>
    </SidePanel>
  );
}

export function ItemPanel({ item, items, products, canEdit, onClose }: {
  item: StockItem;
  /** The whole stock list — for a premix's / blend's / product's calculated density. */
  items: StockItem[];
  products: Product[];
  canEdit: boolean;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const history = useMovements({ itemId: item.id });
  const packs = packsSummary(item, products);
  const isPool = item.kind === "product_pool";
  const { role, access } = useStaff();
  const costed = canSeeCosts(access) && (item.kind === "raw_material" || item.kind === "consumable");
  const costData = useCostPrices(costed);

  if (editing) {
    return (
      <Panel title={`Edit ${item.name}`} onClose={() => setEditing(false)}>
        <StockItemForm item={item} onDone={() => setEditing(false)} />
      </Panel>
    );
  }

  return (
    <Panel
      title={item.name}
      subtitle={[KIND_LABEL[item.kind], item.code, item.densityKgPerL ? `${item.densityKgPerL} kg/L` : null, item.printName ? `prints as "${item.printName}"` : null].filter(Boolean).join(" · ")}
      onClose={onClose}
      actions={
        canEdit && !isPool ? (
          <>
            <Button size="sm" onClick={() => setEditing(true)} icon={<Pencil />}>
              Edit
            </Button>
            <Menu size="sm" items={[{ label: "Delete item", icon: <Trash2 />, danger: true, onSelect: () => setDeleting(true) }]} />
          </>
        ) : null
      }
    >
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        <section>
          <p className="text-label text-ink-muted">On hand</p>
          <OnHandCount item={item} canEdit={canEdit} />
          {item.onHandMilli < 0 ? (
            <p className="mt-1 flex items-center gap-1.5 text-label text-danger">
              <AlertTriangle className="size-4 shrink-0" /> Below zero. Count it and correct.
            </p>
          ) : null}
          {packs.length ? (
            <p className="num mt-2 text-label text-ink-muted" title="Packs this could fill">
              {packs.join(" · ")}
            </p>
          ) : null}
          {item.aliases.length ? <p className="mt-2 text-caption text-ink-subtle">Also called {item.aliases.join(", ")}</p> : null}
        </section>

        {/* Raw materials and packing: cost price and running average (Admin only, 16 Dec). */}
        {costed && costData?.status === "ready" ? (
          <CostPriceSection item={item} cost={costData.data.costs.get(item.id) ?? null} average={costData.data.averages.get(item.id) ?? null} />
        ) : null}

        {/* Premixes, blends, product stock: which density is used, and the measured one (Gaurav, 14 Dec). */}
        {(isMix(item.kind) || isPool) && item.unitSet && item.baseUnit !== "piece" ? (
          <section className="mt-4">
            <p className="text-label text-ink-muted">Density</p>
            <DensityDetail
              density={item.density}
              given={item.givenDensityKgPerL}
              calculated={calculatedOf(item, items, products)}
              measured={item.measuredDensityKgPerL}
              canMeasure={canEdit}
              onSaveMeasured={(v) =>
                isPool
                  ? saveProductMeasuredDensity(item.id, v)
                  : saveStockItem({
                      itemId: item.id,
                      name: item.name,
                      code: item.code,
                      baseUnit: item.baseUnit,
                      densityKgPerL: item.givenDensityKgPerL,
                      aliases: item.aliases,
                      ...(item.stockMode ? { stockMode: item.stockMode } : {}),
                      measuredDensityKgPerL: v,
                    })
              }
            />
          </section>
        ) : null}

        <Section title="History">
          <MovementList state={history} canEdit={canEdit} showItem={false} emptyText="No stock recorded for this item yet." />
        </Section>

        {isMix(item.kind) ? <MixRecipeSection item={item} /> : null}
      </div>
      {deleting ? <DeleteItemDialog item={item} onClose={() => setDeleting(false)} onDeleted={onClose} /> : null}
    </Panel>
  );
}

/** A premix's / blend's / product stock's density calculated from its recipe, or null. */
function calculatedOf(item: StockItem, items: StockItem[], products: Product[]): number | null {
  const recipe = isMix(item.kind) ? item.recipe : (products.find((p) => p.productKey === item.productKey && p.recipe.length > 0)?.recipe ?? []);
  return densityResolver(items).calculate(recipe)?.densityKgPerL ?? null;
}

/**
 * The on-hand amount with an Edit button beside it to correct the count — "feels directly
 * editable" (decision #23): type what's really there and the server records only the
 * difference. With no history yet it's the opening stock. Every save is a new diary line;
 * nothing is overwritten. Stock in / out and production are entered in the Daily journal
 * (Sharnya, 22 Oct 2026).
 */
function OnHandCount({ item, canEdit }: { item: StockItem; canEdit: boolean }) {
  const opening = !item.lastMovementAt && item.onHandMilli === 0;
  const [editing, setEditing] = useState(false);
  const [qty, setQty] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  const qtyId = useId();
  const whyId = useId();

  // Unsaved work is remembered when leaving the screen (3 Jan 2027).
  const draft = useDraft(canEdit && item.unitSet ? `stock-count:${item.id}` : null, { qty, why }, {
    what: opening ? "opening stock" : "stock count",
    restore: (d) => {
      setQty(d.qty);
      setWhy(d.why);
      setMessage(null);
      setEditing(true);
    },
  });
  const cancel = () => {
    draft.clear();
    setEditing(false);
  };

  const start = () => {
    setQty(opening ? "" : String(item.onHandMilli / 1000));
    setWhy("");
    setMessage(null);
    setEditing(true);
  };

  const save = async () => {
    setMessage(null);
    let milli: number;
    try {
      milli = parseQuantityToMilli(qty);
    } catch {
      return setMessage({ tone: "error", text: "Enter a quantity like 26 or 17.5." });
    }
    const note = why.trim();
    if (!opening && !note) return setMessage({ tone: "error", text: "Say why." });
    setBusy(true);
    try {
      const result = await recordStockMovements(newRequestId(), indiaDate(), [
        opening
          ? { itemId: item.id, kind: "OPENING", qtyMilli: milli, ...(note ? { note } : {}) }
          : { itemId: item.id, kind: "COUNT", countedMilli: milli, note },
      ]);
      draft.clear();
      setEditing(false);
      const below = result.belowZero.some((b) => b.itemId === item.id);
      setMessage(
        below
          ? { tone: "warn", text: "Saved, but it's below zero. Count it and correct." }
          : { tone: "ok", text: result.recorded === 0 ? "Already matches. Nothing to change." : opening ? "Opening stock saved." : "Count saved." },
      );
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  if (!item.unitSet) {
    return (
      <div className="mt-1 space-y-1.5">
        <Badge tone="warning">Unit not set</Badge>
        <p className="text-label text-ink-muted">
          An Admin sets it with Edit (top right): litres, kg or pieces. No stock can be recorded until then.
        </p>
      </div>
    );
  }

  const note = message ? (
    <Banner tone={message.tone === "ok" ? "success" : message.tone === "warn" ? "warning" : "danger"} className="mt-2">
      {message.text}
    </Banner>
  ) : null;

  if (!editing) {
    return (
      <>
        <div className="mt-1 flex items-center gap-2">
          <p className={clsx("num text-headline font-semibold", item.onHandMilli < 0 ? "text-danger" : "text-ink")}>
            {formatQuantity(item.onHandMilli, item.baseUnit)}
            <OtherUnit milli={item.onHandMilli} item={item} className="ml-2 text-body font-normal" />
          </p>
          {canEdit ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={start}
              icon={<Pencil />}
              title={opening ? "Enter the opening stock" : "Correct the count to what's really there"}
            >
              Edit
            </Button>
          ) : null}
        </div>
        {note}
        {draft.notice}
      </>
    );
  }

  return (
    <form
      ref={draft.ref}
      className="mt-2 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) {
          e.stopPropagation();
          cancel();
        }
      }}
    >
      {draft.notice}
      <Field label={opening ? "Opening quantity" : "Quantity actually there"} htmlFor={qtyId}>
        <UnitQtyInput
          id={qtyId}
          ariaLabel={opening ? "Opening quantity" : "Quantity actually there"}
          value={qty}
          onChange={setQty}
          baseUnit={item.baseUnit}
          densityKgPerL={item.densityKgPerL}
          placeholder={opening ? "How much is there?" : "What's really there?"}
          autoFocus
        />
      </Field>
      <Field label="Reason" htmlFor={whyId} optional={opening}>
        <Input
          id={whyId}
          aria-label="Reason"
          value={why}
          onChange={(e) => setWhy(e.target.value)}
          placeholder={opening ? "Note (optional)" : "Why? e.g. monthly count"}
          maxLength={200}
        />
      </Field>
      {note}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={cancel} disabled={busy}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" loading={busy} disabled={!qty.trim()}>
          {opening ? "Save" : "Save count"}
        </Button>
      </div>
    </form>
  );
}

function DeleteItemDialog({ item, onClose, onDeleted }: { item: StockItem; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteStockItem(item.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <Dialog
      danger
      title="Delete item"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => void remove()} loading={busy}>
            {busy ? "Deleting…" : "Delete item"}
          </Button>
        </>
      }
    >
      <p className="text-body text-ink">Delete {item.name}? It must have nothing on hand. Its history is kept.</p>
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}

/** The same stock in the other unit (kg ↔ L by density), quietly beside the main figure. */
function OtherUnit({ milli, item, className }: { milli: number; item: StockItem; className?: string }) {
  const o = item.unitSet && milli !== 0 ? inOtherUnit(milli, item.baseUnit, item.densityKgPerL) : null;
  return o ? <span className={clsx("block text-caption text-ink-subtle", className && "inline", className)}>{formatQuantity(o.milli, o.unit)}</span> : null;
}
