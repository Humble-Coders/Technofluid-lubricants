import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type DocumentData,
  type QueryConstraint,
  type Unsubscribe,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { densityResolver, type BaseUnit, type Density } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";

/**
 * Stock: items (product pools, raw materials, consumables) and the append-only diary of
 * movements. The app only READS these directly (security rules); every change goes
 * through a Cloud Function, which checks the role and keeps on-hand and diary in step.
 * Quantities are whole milli base units (mL / g). No money here, ever.
 */

export type ItemKind = "product_pool" | "raw_material" | "consumable" | "premix" | "blend";

/** Premixes and blends: "half-made" oils with recipes of their own (Sharnya, 23 Oct 2026). */
export const isMix = (kind: ItemKind) => kind === "premix" || kind === "blend";

/** Mixed on the spot (making a product uses its raw materials) or kept in stock (taken as itself). */
export type StockMode = "breakDown" | "stocked";

const KINDS: ItemKind[] = ["product_pool", "raw_material", "consumable", "premix", "blend"];
const kindOf = (x: unknown): ItemKind => (KINDS.includes(x as ItemKind) ? (x as ItemKind) : "product_pool");

export interface StockItem {
  id: string;
  kind: ItemKind;
  name: string;
  /** Raw materials: the short name recipes use, e.g. "w150". */
  code: string | null;
  productKey: string | null;
  /** "L" when the unit isn't set yet — check `unitSet` first. */
  baseUnit: BaseUnit;
  /** false for an item imported without a unit: no stock until an Admin sets it. */
  unitSet: boolean;
  /** Premixes / blends: their own recipe ("code/percent") and Admin-set alternates. */
  recipe: string[];
  recipeAlternates: string[];
  /** Premixes / blends only; "stocked" (kept in stock, Gaurav 13 Dec) unless an Admin changed it. */
  stockMode: StockMode | null;
  /**
   * The density in use (Gaurav, 14 Dec 2026): measured → calculated from the recipe → as given.
   * Worked out by useStockItems (withDensities); raw materials just have theirs.
   */
  densityKgPerL: number | null;
  /** The density as stored (master / Sheet 2 / typed in) — what edit forms change. */
  givenDensityKgPerL: number | null;
  /** Premixes, blends, product stock: the actual density measured after a batch. */
  measuredDensityKgPerL: number | null;
  /** Where densityKgPerL came from (null until worked out, or when there's none). */
  density: Density | null;
  /** Consumables: empty weight in grams, set in the app (gross weight). null = not set here. */
  emptyWeightGrams: number | null;
  aliases: string[];
  /** The name printed on bills, invoices and reports (16 Dec 2026); null = its name. */
  printName: string | null;
  /** Product stock only: other names for the product (not recipe codes). */
  otherNames: string[];
  onHandMilli: number;
  lastMovementAt: Date | null;
}

export type MovementType =
  | "OPENING"
  | "IN"
  | "OUT"
  | "COUNT_ADJUSTMENT"
  | "REVERSAL"
  | "PRODUCTION_IN"
  | "PRODUCTION_CONSUME"
  /** Sold on an invoice / given back when it's cancelled — changed only through the invoice. */
  | "SALE"
  | "SALE_CANCEL"
  /** Bought on a supplier's bill / taken back out when it's cancelled — changed only through the purchase. */
  | "PURCHASE"
  | "PURCHASE_CANCEL"
  /** Sent to a distributor on a dispatch (stock leaves at dispatch, 30 Dec 2026). */
  | "DISPATCH";

export interface StockMovement {
  id: string;
  itemId: string;
  itemName: string;
  itemKind: ItemKind;
  baseUnit: BaseUnit;
  type: MovementType;
  /** Signed: + in, − out. */
  qtyMilli: number;
  onHandAfterMilli: number;
  countedMilli: number | null;
  note: string | null;
  journalDate: string;
  reversesId: string | null;
  reversedById: string | null;
  replacesId: string | null;
  /** Production: the "made" line this belongs to, and what was made (for "used" lines). */
  productionId: string | null;
  producedItemName: string | null;
  byName: string;
  createdAt: Date | null;
}

const unit = (u: unknown): BaseUnit => (u === "kg" || u === "piece" ? u : "L");
const date = (x: unknown): Date | null =>
  x && typeof (x as { toDate?: () => Date }).toDate === "function" ? (x as { toDate: () => Date }).toDate() : null;
const str = (x: unknown): string | null => (typeof x === "string" && x ? x : null);

export function toStockItem(id: string, d: DocumentData): StockItem {
  return {
    id,
    kind: kindOf(d.kind),
    name: typeof d.name === "string" ? d.name : id,
    code: str(d.code),
    productKey: str(d.productKey),
    baseUnit: unit(d.baseUnit),
    unitSet: d.baseUnit === "L" || d.baseUnit === "kg" || d.baseUnit === "piece",
    recipe: Array.isArray(d.recipe) ? d.recipe.filter((x: unknown): x is string => typeof x === "string") : [],
    recipeAlternates: Array.isArray(d.recipeAlternates)
      ? d.recipeAlternates.filter((x: unknown): x is string => typeof x === "string")
      : [],
    stockMode: d.kind === "premix" || d.kind === "blend" ? (d.stockMode === "breakDown" ? "breakDown" : "stocked") : null,
    densityKgPerL: typeof d.densityKgPerL === "number" ? d.densityKgPerL : null,
    givenDensityKgPerL: typeof d.densityKgPerL === "number" ? d.densityKgPerL : null,
    measuredDensityKgPerL: typeof d.measuredDensityKgPerL === "number" ? d.measuredDensityKgPerL : null,
    density: null,
    emptyWeightGrams: typeof d.emptyWeightGrams === "number" ? d.emptyWeightGrams : null,
    aliases: Array.isArray(d.aliases) ? d.aliases.filter((a: unknown): a is string => typeof a === "string") : [],
    printName: typeof d.printName === "string" && d.printName.trim() ? d.printName : null,
    otherNames: Array.isArray(d.otherNames) ? d.otherNames.filter((a: unknown): a is string => typeof a === "string") : [],
    onHandMilli: typeof d.onHandMilli === "number" ? d.onHandMilli : 0,
    lastMovementAt: date(d.lastMovementAt),
  };
}

function toMovement(id: string, d: DocumentData): StockMovement {
  return {
    id,
    itemId: String(d.itemId ?? ""),
    itemName: String(d.itemName ?? ""),
    itemKind: kindOf(d.itemKind),
    baseUnit: unit(d.baseUnit),
    type: d.type as MovementType,
    qtyMilli: typeof d.qtyMilli === "number" ? d.qtyMilli : 0,
    onHandAfterMilli: typeof d.onHandAfterMilli === "number" ? d.onHandAfterMilli : 0,
    countedMilli: typeof d.countedMilli === "number" ? d.countedMilli : null,
    note: str(d.note),
    journalDate: String(d.journalDate ?? ""),
    reversesId: str(d.reversesId),
    reversedById: str(d.reversedById),
    replacesId: str(d.replacesId),
    productionId: str(d.productionId),
    producedItemName: str(d.producedItemName),
    byName: typeof d.byName === "string" && d.byName ? d.byName : "Someone",
    createdAt: date(d.createdAt),
  };
}

/** Every stock item that isn't deleted, sorted by name. */
/**
 * Every item's density in use: premixes, blends and product stock measured → calculated (their
 * own recipe, or their product's) → given (density.ts). `productRecipes`: productKey → recipe.
 */
export function withDensities(items: StockItem[], productRecipes: ReadonlyMap<string, readonly string[]>): StockItem[] {
  const given = items.map((i) => ({ ...i, densityKgPerL: i.givenDensityKgPerL }));
  const r = densityResolver(given, (k) => productRecipes.get(k) ?? null);
  return given.map((i) => {
    const d = r.ofItem(i);
    return { ...i, densityKgPerL: d?.densityKgPerL ?? null, density: d };
  });
}

export function watchStockItems(onChange: (items: StockItem[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "stockItems"), where("deleted", "==", false)),
    (snap) => onChange(snap.docs.map((d) => toStockItem(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))),
    onError,
  );
}

export type MovementFilter =
  | { itemId: string }
  | { journalDate: string }
  | { latest: number }
  /** Business dates from–to, inclusive ("YYYY-MM-DD"). */
  | { from: string; to: string };

/**
 * Diary lines, newest first: for one item, one business date, a date range, or the
 * latest N. Each query filters on a single field (no composite index); sorting happens here.
 */
export function watchMovements(
  filter: MovementFilter,
  onChange: (movements: StockMovement[]) => void,
  onError: (e: Error) => void,
): Unsubscribe {
  const constraints: QueryConstraint[] =
    "itemId" in filter
      ? [where("itemId", "==", filter.itemId)]
      : "journalDate" in filter
        ? [where("journalDate", "==", filter.journalDate)]
        : "from" in filter
          ? [
              where("journalDate", ">=", filter.from),
              where("journalDate", "<=", filter.to),
              orderBy("journalDate", "desc"),
              limit(2000),
            ]
          : [orderBy("createdAt", "desc"), limit(filter.latest)];
  return onSnapshot(
    query(collection(db, "stockMovements"), ...constraints),
    (snap) =>
      onChange(
        snap.docs
          .map((d) => toMovement(d.id, d.data({ serverTimestamps: "estimate" })))
          .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)),
      ),
    onError,
  );
}

/* ─── Changes (Cloud Functions) ────────────────────────────────────────────────── */

export type JournalLine =
  | { itemId: string; kind: "OPENING"; qtyMilli: number; note?: string }
  | { itemId: string; kind: "IN" | "OUT"; qtyMilli: number; note: string }
  | { itemId: string; kind: "COUNT"; countedMilli: number; note: string }
  /** A product made in the factory. */
  | { itemId: string; kind: "MADE"; qtyMilli: number; note?: string }
  /** Something that production run used up; `forLine` = index of its MADE line. */
  | { itemId: string; kind: "USED"; qtyMilli: number; forLine: number; note?: string };

export interface RecordResult {
  recorded: number;
  alreadyRecorded: boolean;
  skipped: { line: number; why: string }[];
  belowZero: { itemId: string; name: string; onHandMilli: number }[];
}

async function call<Req, Res>(name: string, data: Req): Promise<Res> {
  try {
    return (await httpsCallable<Req, Res>(functions, name)(data)).data;
  } catch (error) {
    throw new Error(await friendlyError(error));
  }
}

/** A fresh id for one save — sending it again (a retry) records nothing twice. */
export function newRequestId(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

export function recordStockMovements(requestId: string, journalDate: string, lines: JournalLine[]): Promise<RecordResult> {
  return call("recordStockMovements", { requestId, journalDate, lines });
}

/** Undo a line; with `replacementQtyMilli` it's an edit (undo + corrected line). */
export function reverseStockMovement(
  movementId: string,
  note: string,
  replacementQtyMilli?: number,
): Promise<{ alreadyDone: boolean; onHandMilli: number | null; belowZero: boolean }> {
  return call("reverseStockMovement", {
    movementId,
    note,
    ...(replacementQtyMilli !== undefined ? { replacementQtyMilli } : {}),
  });
}

export interface StockItemInput {
  itemId?: string;
  kind?: "raw_material" | "consumable" | "premix" | "blend";
  /** Premixes / blends; only an Admin may change it. */
  stockMode?: StockMode;
  name: string;
  code?: string | null;
  /** null only to keep an imported item's unit unset. */
  baseUnit: BaseUnit | null;
  densityKgPerL?: number | null;
  aliases?: string[];
  /** Consumables only; left as it is when not sent. */
  emptyWeightGrams?: number | null;
  /** Premixes / blends: the measured density; left as it is when not sent, null clears it. */
  measuredDensityKgPerL?: number | null;
  /** One of its name / code / other names; null = its name; left as it is when not sent. */
  printName?: string | null;
}

export function saveStockItem(input: StockItemInput): Promise<{ itemId: string }> {
  return call("saveStockItem", input);
}

/**
 * Links recipe codes to a product's stock — a product that's also used in blending (e.g. TOY,
 * sold as it is and a base oil), so selling and blending share one stock.
 */
export function linkCodesToProductStock(poolId: string, aliases: string[], recipeUse: "sold" | "both"): Promise<{ itemId: string }> {
  return call("saveStockItem", { itemId: poolId, aliases, recipeUse });
}

/** A product's other names and print name (16 Dec 2026), kept on its stock (all its pack sizes). */
export function saveProductNames(poolId: string, otherNames: string[], printName: string | null): Promise<{ itemId: string }> {
  return call("saveStockItem", { itemId: poolId, otherNames, printName });
}

/** The name an item prints as. */
export const printNameOf = (i: { name: string; printName: string | null }) => i.printName ?? i.name;

/** A product's measured density (Gaurav, 14 Dec 2026), kept on its stock; null clears it. */
export function saveProductMeasuredDensity(poolId: string, measuredDensityKgPerL: number | null): Promise<{ itemId: string }> {
  return call("saveStockItem", { itemId: poolId, measuredDensityKgPerL });
}

export function deleteStockItem(itemId: string): Promise<{ itemId: string }> {
  return call("saveStockItem", { itemId, deleted: true });
}

/** Creates any missing product stock pools (one per product + grade). */
export function ensureProductPools(): Promise<{ created: number; updated: number; pools: number }> {
  return call("ensureProductPools", {});
}
