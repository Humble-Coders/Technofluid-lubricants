/**
 * Running average cost of a raw material or packing item (Gaurav, 16 Dec 2026):
 *
 *   after each purchase: average = (stock in hand × average + purchase value) ÷ (stock in hand + quantity)
 *
 * worked out from the purchase lines in the stock diary, oldest first. It changes by itself on
 * every purchase (no approval); the cost price used for product costs only changes when an Admin
 * sets it (e.g. "use the average"). Pure — no Firebase, no UI.
 *
 *  - Starts from the first cost price ever typed (it values the stock already in hand before the
 *    first purchase); with none, the first purchase sets it.
 *  - Purchase value = the line's taxable amount (before GST). Cancelled bills are skipped.
 *  - Stock below zero counts as zero when averaging.
 *  - Paise per base unit (₹ per L / kg / piece), rounded once per purchase.
 */
import { mulDivRound } from "./reports";

export interface PurchaseMovementForAverage {
  itemId: string;
  purchaseId: string;
  /** Index of the line on the bill. */
  purchaseLine: number;
  qtyMilli: number;
  /** On hand right after this purchase. */
  onHandAfterMilli: number;
  /** For the order (oldest first). */
  at: number;
}

export interface PurchaseLinesForAverage {
  id: string;
  lines: readonly { itemId: string; qtyMilli: number; taxablePaise: number }[];
}

export interface AverageCost {
  avgPaise: number;
  /** When the last purchase changed it (ms), or null when it's still the starting price. */
  lastPurchaseAt: number | null;
  purchases: number;
}

export function averageCosts(
  movements: readonly PurchaseMovementForAverage[],
  activePurchases: readonly PurchaseLinesForAverage[],
  startPaise: ReadonlyMap<string, number>,
): Map<string, AverageCost> {
  const bills = new Map(activePurchases.map((p) => [p.id, p]));
  const out = new Map<string, AverageCost>();
  for (const [id, p] of startPaise) out.set(id, { avgPaise: p, lastPurchaseAt: null, purchases: 0 });
  const sorted = [...movements].sort((a, b) => a.at - b.at || a.purchaseId.localeCompare(b.purchaseId) || a.purchaseLine - b.purchaseLine);
  for (const m of sorted) {
    const line = bills.get(m.purchaseId)?.lines[m.purchaseLine];
    if (!line || line.itemId !== m.itemId || m.qtyMilli <= 0) continue; // cancelled bill, or not this item
    const before = Math.max(0, m.onHandAfterMilli - m.qtyMilli);
    const cur = out.get(m.itemId);
    // value before (paise) × 1000 = before × avg; new avg = (before × avg + taxable × 1000) ÷ (before + qty)
    const avgPaise =
      cur && before > 0
        ? mulDivRound(before * cur.avgPaise + line.taxablePaise * 1000, 1, before + m.qtyMilli)
        : mulDivRound(line.taxablePaise, 1000, m.qtyMilli);
    out.set(m.itemId, { avgPaise, lastPurchaseAt: m.at, purchases: (cur?.purchases ?? 0) + 1 });
  }
  return out;
}
