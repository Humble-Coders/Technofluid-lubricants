/**
 * Which density a product, premix or blend uses (Gaurav, 13–14 Dec 2026):
 *
 *   1. measured   — the actual density, typed in after testing a batch. Always wins.
 *   2. calculated — worked out from its recipe: Σ % × each material's density (by volume, as
 *                   Gaurav gave it: Warping Oil 22 = 44×0.816 + 44×0.822 + 12×0.956 → 0.83544).
 *                   A premix/blend in the recipe uses its own density, worked out the same way.
 *   3. given      — the density written in the product master / Sheet 2. Only until 1 or 2 exist.
 *
 * Raw materials (base oils, additives) just have their density. A calculation needs the recipe's
 * percentages to add up to 100% and every material in it to have a density — one missing
 * density (even a 0.2% additive) leaves the calculation for later, and the given density is used
 * meanwhile. Pure — no Firebase, no UI.
 */
import { parseRecipe } from "./recipe";

export type DensitySource = "measured" | "calculated" | "given";

export interface Density {
  densityKgPerL: number;
  source: DensitySource;
  /** How it was got: "w150 44% (0.816) + w70 44% (0.822)…", "measured", "from the master". */
  text: string;
}

/** What the resolver needs of a stock item. */
export interface DensityItem {
  id: string;
  kind: string;
  name: string;
  code?: string | null;
  aliases?: readonly string[];
  /** As typed in the master / Sheet 2 / the app ("given"). For raw materials, just their density. */
  densityKgPerL?: number | null;
  /** Premixes, blends and product stock: the actual density, measured after a batch. */
  measuredDensityKgPerL?: number | null;
  /** Premixes / blends: their own recipe. */
  recipe?: readonly string[];
  /** Product stock: the product it holds (its recipe comes from the product). */
  productKey?: string | null;
}

const MIX_KINDS = new Set(["premix", "blend"]);
const keyOf = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const ok = (d: number | null | undefined): d is number => typeof d === "number" && Number.isFinite(d) && d > 0;

/**
 * Works out densities over one stock list. `productRecipe` gives a product's recipe by its
 * productKey (for product stock used in a recipe, e.g. TOY, or when product stock is made).
 */
export function densityResolver(items: readonly DensityItem[], productRecipe: (productKey: string) => readonly string[] | null = () => null) {
  const materials = items.filter((i) => i.kind !== "product_pool");
  const pools = items.filter((i) => i.kind === "product_pool" && (i.aliases ?? []).length > 0);
  const find = (code: string): DensityItem | null => {
    const c = keyOf(code);
    return (
      materials.find((i) => i.code && keyOf(i.code) === c) ??
      materials.find((i) => (i.aliases ?? []).some((a) => keyOf(a) === c)) ??
      materials.find((i) => keyOf(i.name) === c) ??
      pools.find((i) => (i.aliases ?? []).some((a) => keyOf(a) === c)) ??
      null
    );
  };

  const memo = new Map<string, Density | null>();
  const visiting = new Set<string>();

  /** Σ % × density over a recipe, or null when it can't be worked out yet. */
  function calculate(recipe: readonly string[]): { densityKgPerL: number; text: string } | null {
    const used = parseRecipe(recipe).filter((i) => i.percentBp !== null && i.percentBp > 0);
    if (!used.length || used.reduce((s, i) => s + i.percentBp!, 0) !== 10_000) return null;
    let density = 0;
    const parts: string[] = [];
    for (const ing of used) {
      const m = find(ing.code);
      const d = m ? ofItem(m)?.densityKgPerL : null;
      if (!ok(d)) return null;
      density += (d * ing.percentBp!) / 10_000;
      parts.push(`${ing.code} ${ing.percentBp! / 100}% (${d})`);
    }
    return { densityKgPerL: round4(density), text: parts.join(" + ") };
  }

  /** measured → calculated → given, for anything with a recipe. */
  function pick(measured: number | null | undefined, recipe: readonly string[], given: number | null | undefined): Density | null {
    if (ok(measured)) return { densityKgPerL: measured, source: "measured", text: "measured" };
    const calc = calculate(recipe);
    if (calc) return { ...calc, source: "calculated" };
    if (ok(given)) return { densityKgPerL: given, source: "given", text: "from the master" };
    return null;
  }

  function ofItem(item: DensityItem): Density | null {
    const hasRecipe = MIX_KINDS.has(item.kind) || item.kind === "product_pool";
    if (!hasRecipe) return ok(item.densityKgPerL) ? { densityKgPerL: item.densityKgPerL, source: "given", text: "" } : null;
    if (memo.has(item.id)) return memo.get(item.id)!;
    if (visiting.has(item.id)) return null; // a loop (A → B → A) can't be worked out
    visiting.add(item.id);
    const recipe = MIX_KINDS.has(item.kind) ? (item.recipe ?? []) : item.productKey ? (productRecipe(item.productKey) ?? []) : [];
    const d = pick(item.measuredDensityKgPerL, recipe, item.densityKgPerL);
    visiting.delete(item.id);
    memo.set(item.id, d);
    return d;
  }

  return {
    /** A stock item's density (premix/blend/product stock: measured → calculated → given). */
    ofItem,
    /** A recipe's calculated density, or null. */
    calculate,
    /** A product's density from its own measured / recipe / master figures. */
    ofProduct: (p: { recipe?: readonly string[]; densityKgPerL?: number | null; measuredDensityKgPerL?: number | null }) =>
      pick(p.measuredDensityKgPerL, p.recipe ?? [], p.densityKgPerL),
  };
}

/** Short label for where a density came from. */
export const DENSITY_SOURCE_LABEL: Record<DensitySource, string> = {
  measured: "measured",
  calculated: "calculated from the recipe",
  given: "from the master",
};
