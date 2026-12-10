/**
 * A recipe as amounts, in litres and in kg side by side (Gaurav, 10 Dec 2026): change a figure
 * in either unit and the other follows (kg = litres × the material's density).
 *
 * Recipe percentages are by volume (see recipe.ts), so the litres ARE the recipe: for a batch of
 * B litres a line at p% is B × p / 100 litres. Going back, amounts in litres give the percentages.
 * Pure maths — no Firebase, no UI. Recipe amounts are plain numbers (not money).
 */

/** Litres of each line for a batch of `batchLitres`; a line with no percent gets 0. */
export function litresFromPercents(percents: readonly (number | null)[], batchLitres: number): number[] {
  return percents.map((p) => (p === null || !Number.isFinite(p) ? 0 : round3((batchLitres * p) / 100)));
}

/**
 * The percentages that amounts in litres make, to 0.01%, adding up to exactly 100% (the
 * leftover hundredths go to the lines that lost most in the rounding). All zero → all null.
 */
export function percentsFromLitres(litres: readonly number[]): (number | null)[] {
  const total = litres.reduce((s, l) => s + Math.max(0, l), 0);
  if (total <= 0) return litres.map(() => null);
  const exact = litres.map((l) => (Math.max(0, l) / total) * 10_000);
  const bp = exact.map((x) => Math.floor(x));
  let left = 10_000 - bp.reduce((s, x) => s + x, 0);
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (litres[i]! <= 0) continue;
    bp[i]! += 1;
    left -= 1;
  }
  return bp.map((x, i) => (litres[i]! > 0 ? x / 100 : null));
}

/** kg of `litres` of a material, or null without a density. */
export const kgOf = (litres: number, densityKgPerL: number | null): number | null =>
  densityKgPerL && densityKgPerL > 0 ? round3(litres * densityKgPerL) : null;

/** Litres of `kg` of a material, or null without a density. */
export const litresOf = (kg: number, densityKgPerL: number | null): number | null =>
  densityKgPerL && densityKgPerL > 0 ? round3(kg / densityKgPerL) : null;

/** The batch in kg: the lines' kg added up, or null when a line in use has no density. */
export function batchKg(litres: readonly number[], densities: readonly (number | null)[]): number | null {
  let kg = 0;
  for (let i = 0; i < litres.length; i++) {
    const l = litres[i]!;
    if (l <= 0) continue;
    const k = kgOf(l, densities[i] ?? null);
    if (k === null) return null;
    kg += k;
  }
  return round3(kg);
}

/** Every line scaled so the batch becomes `to` (in litres, or in kg with densities). */
export function scaleBatch(litres: readonly number[], from: number, to: number): number[] {
  if (!(from > 0) || !(to >= 0)) return [...litres];
  return litres.map((l) => round3((l * to) / from));
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
