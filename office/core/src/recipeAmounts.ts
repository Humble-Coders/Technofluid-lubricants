/**
 * A recipe as amounts, in litres and in kg side by side (Gaurav, 10 Dec 2026): change a figure
 * in either unit and the other follows (kg = litres × the material's density).
 *
 * The batch is split by the recipe's percentages IN THE UNIT IT'S TYPED IN (Gaurav's example):
 * 100 kg of Warping Oil 22 (w150 44%, w70 44%, wbt100 12%) uses 44 kg + 44 kg + 12 kg, and the
 * litres are worked out from each material's density (44 / 0.816 = 53.921 L of w150…); 100 L
 * uses 44 L + 44 L + 12 L, with the kg worked out the same way. So the amounts are kept in one
 * unit at a time (the "basis": the unit the batch was last typed in).
 * Pure maths — no Firebase, no UI. Recipe amounts are plain numbers (not money).
 */

export type RecipeUnit = "L" | "kg";

/** Amounts of each line for a batch of `batch` (in any unit); a line with no percent gets 0. */
export function amountsFromPercents(percents: readonly (number | null)[], batch: number): number[] {
  return percents.map((p) => (p === null || !Number.isFinite(p) ? 0 : round3((batch * p) / 100)));
}

/**
 * The share of each line, to 0.01%, adding up to exactly 100% (the leftover hundredths go to
 * the lines that lost most in the rounding). A line with nothing in it → null; all zero → all null.
 */
export function percentsFromAmounts(amounts: readonly number[]): (number | null)[] {
  const total = amounts.reduce((s, a) => s + Math.max(0, a), 0);
  if (total <= 0) return amounts.map(() => null);
  const exact = amounts.map((a) => (Math.max(0, a) / total) * 10_000);
  const bp = exact.map((x) => Math.floor(x));
  let left = 10_000 - bp.reduce((s, x) => s + x, 0);
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (amounts[i]! <= 0) continue;
    bp[i]! += 1;
    left -= 1;
  }
  return bp.map((x, i) => (amounts[i]! > 0 ? x / 100 : null));
}

/** An amount in the other unit (litres × density = kg), or null without a density. */
export function convert(qty: number, from: RecipeUnit, to: RecipeUnit, densityKgPerL: number | null): number | null {
  if (from === to) return qty;
  if (qty === 0) return 0;
  if (!densityKgPerL || densityKgPerL <= 0) return null;
  return round3(from === "L" ? qty * densityKgPerL : qty / densityKgPerL);
}

/** Each line in `to`; a line without a density (and something in it) is null. */
export function amountsIn(qty: readonly number[], from: RecipeUnit, to: RecipeUnit, densities: readonly (number | null)[]): (number | null)[] {
  return qty.map((q, i) => convert(q, from, to, densities[i] ?? null));
}

/** The batch in `to`: the lines added up, or null when a line in use can't be converted. */
export function batchIn(qty: readonly number[], from: RecipeUnit, to: RecipeUnit, densities: readonly (number | null)[]): number | null {
  let total = 0;
  for (const a of amountsIn(qty, from, to, densities)) {
    if (a === null) return null;
    total += a;
  }
  return round3(total);
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
