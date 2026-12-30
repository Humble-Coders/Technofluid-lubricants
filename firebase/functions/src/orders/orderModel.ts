/** Small pure helpers shared by the order functions (29 Dec 2026). */

export interface ProgressLine {
  sku: string;
  productName: string;
  packLabel: string;
  packs: number;
}

/** What changed in packs ready, per product (for the order's history). */
export function readyChanges(lines: ProgressLine[], before: Record<string, number>, after: Record<string, number>) {
  return lines
    .filter((l) => (before[l.sku] ?? 0) !== (after[l.sku] ?? 0))
    .map((l) => ({sku: l.sku, productName: l.productName, packLabel: l.packLabel, from: before[l.sku] ?? 0, to: after[l.sku] ?? 0, of: l.packs}));
}
