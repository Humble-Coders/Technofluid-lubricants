/**
 * What one pack of a product costs to make (Sharnya, 16 Dec 2026): its recipe's raw materials
 * plus its packing, at each item's cost price. Pure — no Firebase, no UI.
 *
 *  - Cost prices are typed in by an Admin for raw materials and packing (consumables), per base
 *    unit (₹ per L / kg / piece, before GST). The typed price always wins over the supplier-bill
 *    average; an item with no typed price uses the bill average when there is one.
 *  - The recipe splits the pack in its own unit (L for oils, kg for grease — Gaurav, 10 Dec), and
 *    premixes / blends are followed down to the raw materials they're made of (their cost is
 *    what goes into them), whatever their stock mode.
 *  - Never guessed: a recipe line with no %, a code no stock item has, a missing density or a
 *    missing cost price is listed, and the total is marked incomplete.
 *  - Money in integer paise; each line rounded once (quantity × price ÷ 1000), then summed.
 */
import { explodeRecipe, leafUses, type ExplodedLine } from "./explode";
import { densityResolver, type DensityItem } from "./density";
import { packingFor, partItem, PACKING_PARTS, type WeightItem, type WeightProduct } from "./grossWeight";
import { parseRecipe, recipeTotalBp, type StockMaterial } from "./recipe";
import { mulDivRound } from "./reports";
import type { BaseUnit } from "./units";

export type CostItem = WeightItem & DensityItem & { baseUnit: BaseUnit };

export interface CostLine {
  /** Recipe code or packing part. */
  label: string;
  /** The stock item it is, when found. */
  itemId: string | null;
  itemName: string | null;
  /** How much one pack uses, in the item's own unit (milli), when known. */
  qtyMilli: number | null;
  unit: BaseUnit | null;
  /** Price per base unit used, and where it came from. */
  pricePaise: number | null;
  priceFrom: "typed" | "bills" | null;
  /** qty × price, when both are known. */
  costPaise: number | null;
  /** Premixes / blends it came through ("r5", "w150vi10kg"). */
  via: string[];
  /** Why it has no cost (null when it has one). */
  problem: string | null;
}

export interface ProductCost {
  materials: CostLine[];
  packing: CostLine[];
  materialsPaise: number;
  packingPaise: number;
  /** Σ of the lines that have a cost. Only the full cost when `complete`. */
  totalPaise: number;
  /** Every line has a cost and nothing is missing. */
  complete: boolean;
  notes: string[];
}

/** Cost prices for one stock list: typed (Admin) first, else the supplier-bill average. */
export interface CostPrices {
  typed: ReadonlyMap<string, number>;
  bills?: ReadonlyMap<string, number>;
}

const MIX = new Set(["premix", "blend"]);
const keyOf = (s: string) => s.toLowerCase().replace(/\s+/g, "");

const STATUS_TEXT: Record<string, string> = {
  no_percent: "no % in the recipe, not counted",
  not_in_stock: "not in the stock list",
  needs_density: "needs a density to go between kg and litres",
  unit_mismatch: "counted in pieces, can't be taken by %",
  cycle: "its recipe loops back on itself",
  too_deep: "recipe chain too deep",
};

export function priceOf(itemId: string, prices: CostPrices): { pricePaise: number; from: "typed" | "bills" } | null {
  const t = prices.typed.get(itemId);
  if (t !== undefined) return { pricePaise: t, from: "typed" };
  const b = prices.bills?.get(itemId);
  return b !== undefined ? { pricePaise: b, from: "bills" } : null;
}

/** Cost of making one pack of `p` from its recipe and packing. */
export function productCost(
  p: WeightProduct & { measuredDensityKgPerL?: number | null },
  items: readonly CostItem[],
  prices: CostPrices,
  productRecipe: (productKey: string) => readonly string[] | null = () => null,
): ProductCost {
  const notes: string[] = [];
  const densities = densityResolver(items, productRecipe);
  // Materials with the density in use (measured → calculated → given).
  const withDensity = items.map((i) => ({ ...i, densityKgPerL: densities.ofItem(i)?.densityKgPerL ?? null })) as (CostItem & StockMaterial)[];
  const materials = withDensity.filter((i) => i.kind !== "product_pool");
  const pools = withDensity.filter((i) => i.kind === "product_pool" && (i.aliases ?? []).length > 0);
  const find = (code: string) => {
    const c = keyOf(code);
    return (
      materials.find((i) => i.code && keyOf(i.code) === c) ??
      materials.find((i) => (i.aliases ?? []).some((a) => keyOf(a) === c)) ??
      materials.find((i) => keyOf(i.name) === c) ??
      pools.find((i) => (i.aliases ?? []).some((a) => keyOf(a) === c)) ??
      null
    );
  };

  // ── Recipe materials ──
  const recipe = parseRecipe(p.recipe ?? []);
  const lines: CostLine[] = [];
  if (p.baseUnit !== "piece" && recipe.length) {
    const total = recipeTotalBp(recipe);
    if (total !== 10_000) notes.push(`The recipe adds up to ${total / 100}%, not 100%.`);
    const tree = explodeRecipe<CostItem & StockMaterial>({
      madeMilli: Math.round(p.packQty * 1000),
      unit: p.baseUnit,
      splitIn: p.baseUnit,
      densityKgPerL: densities.ofProduct(p)?.densityKgPerL ?? null,
      ingredients: recipe,
      findMaterial: find,
      // For cost, every premix / blend is followed to what it's made of.
      breakDown: (m) => (MIX.has(m.kind) && (m.recipe ?? []).length ? parseRecipe(m.recipe ?? []) : null),
    });
    for (const use of leafUses(tree)) {
      const price = priceOf(use.material.id, prices);
      lines.push({
        label: use.material.code ?? use.material.name,
        itemId: use.material.id,
        itemName: use.material.name,
        qtyMilli: use.qtyMilli,
        unit: use.material.baseUnit,
        pricePaise: price?.pricePaise ?? null,
        priceFrom: price?.from ?? null,
        costPaise: price ? mulDivRound(use.qtyMilli, price.pricePaise, 1000) : null,
        via: use.via,
        problem: price ? null : "no cost price yet",
      });
    }
    // Lines that couldn't be worked out, anywhere in the tree, with the mixes they came through.
    const walk = (xs: readonly ExplodedLine<CostItem & StockMaterial>[], via: string[]) => {
      for (const x of xs) {
        if (x.parts) walk(x.parts, [...via, x.ingredient.code]);
        else if (x.status !== "ok") {
          lines.push({
            label: x.ingredient.code,
            itemId: x.material?.id ?? null,
            itemName: x.material?.name ?? null,
            qtyMilli: null,
            unit: x.material?.baseUnit ?? null,
            pricePaise: null,
            priceFrom: null,
            costPaise: null,
            via,
            problem: STATUS_TEXT[x.status] ?? x.status,
          });
        }
      }
    };
    walk(tree, []);
  } else if (p.baseUnit !== "piece") {
    notes.push("No recipe, so no material cost.");
  }

  // ── Packing ──
  const plan = packingFor(p);
  if (plan.problem) notes.push(plan.problem);
  const PART = new Map(PACKING_PARTS.map((x) => [x.key, x]));
  const packing: CostLine[] = plan.parts.map(({ key, count }) => {
    const part = PART.get(key)!;
    const item = partItem(part, items);
    const price = item ? priceOf(item.id, prices) : null;
    return {
      label: part.label,
      itemId: item?.id ?? null,
      itemName: item?.name ?? null,
      qtyMilli: count * 1000,
      unit: "piece",
      pricePaise: price?.pricePaise ?? null,
      priceFrom: price?.from ?? null,
      costPaise: price ? price.pricePaise * count : null,
      via: [],
      problem: !item ? "not in the stock list" : price ? null : "no cost price yet",
    };
  });

  const sum = (xs: CostLine[]) => xs.reduce((s, l) => s + (l.costPaise ?? 0), 0);
  const materialsPaise = sum(lines);
  const packingPaise = sum(packing);
  const blocking = [...lines, ...packing].filter((l) => l.problem && l.problem !== STATUS_TEXT.no_percent);
  return {
    materials: lines,
    packing,
    materialsPaise,
    packingPaise,
    totalPaise: materialsPaise + packingPaise,
    complete: blocking.length === 0 && !plan.problem && (p.baseUnit === "piece" || recipe.length > 0) && !notes.some((n) => n.startsWith("The recipe adds up")),
    notes,
  };
}
