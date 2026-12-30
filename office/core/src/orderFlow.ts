import { URGENCIES, type Urgency } from "./orders";

/**
 * The order flow after acceptance (Sharnya, 30 Dec 2026), as pure sums the screens share:
 *
 *   accepted → sent to production (product totals by urgency) → made → set aside for orders
 *   (free → allocated) → dispatched (stock leaves) → invoiced → received (points)
 *
 * All quantities are whole milli base units (mL / g); packs are whole numbers.
 */

const RANK: Record<Urgency, number> = { very_urgent: 0, urgent: 1, regular: 2 };
export type ByUrgency = Record<Urgency, number>;
const zero = (): ByUrgency => ({ very_urgent: 0, urgent: 0, regular: 0 });

/** One product line of an open order that still needs stock set aside. */
export interface WaitingLine {
  orderId: string;
  sku: string;
  productKey: string;
  packQtyMilli: number;
  urgency: Urgency;
  placedAtMs: number;
  /** Packs not set aside (or sent) yet. */
  packsLeft: number;
}

/**
 * What the factory has to make, per product and urgency: the open production requests, less
 * the free stock (which goes to the most urgent first: made but not set aside yet).
 */
export function toMake(leftByUrgency: ByUrgency, freeMilli: number): ByUrgency {
  let free = Math.max(0, freeMilli);
  const out = zero();
  for (const u of URGENCIES) {
    const covered = Math.min(free, leftByUrgency[u]);
    out[u] = leftByUrgency[u] - covered;
    free -= covered;
  }
  return out;
}

/**
 * What the office could still send to production, per urgency: what open orders still need
 * (packs not set aside), less free stock and what's already been sent and is still to make.
 * Both go to the most urgent need first.
 */
export function toSend(needByUrgency: ByUrgency, freeMilli: number, sentLeftMilli: number): ByUrgency {
  let have = Math.max(0, freeMilli) + Math.max(0, sentLeftMilli);
  const out = zero();
  for (const u of URGENCIES) {
    const covered = Math.min(have, needByUrgency[u]);
    out[u] = needByUrgency[u] - covered;
    have -= covered;
  }
  return out;
}

/** The waiting lines' need per product and urgency (milli). */
export function needByProduct(lines: readonly WaitingLine[]): Map<string, ByUrgency> {
  const out = new Map<string, ByUrgency>();
  for (const l of lines) {
    if (l.packsLeft <= 0 || l.packQtyMilli <= 0 || !l.productKey) continue;
    const row = out.get(l.productKey) ?? zero();
    row[l.urgency] += l.packsLeft * l.packQtyMilli;
    out.set(l.productKey, row);
  }
  return out;
}

/**
 * How to share free stock among waiting orders (the office confirms or changes it): per
 * product, most urgent first, then oldest; whole packs only, never more than is free.
 * Returns packs to set aside per line, keyed `${orderId}|${sku}`.
 */
export function suggestAllocation(lines: readonly WaitingLine[], freeByProduct: ReadonlyMap<string, number>): Map<string, number> {
  const free = new Map(freeByProduct);
  const out = new Map<string, number>();
  const sorted = [...lines].filter((l) => l.packsLeft > 0 && l.packQtyMilli > 0).sort((a, b) => RANK[a.urgency] - RANK[b.urgency] || a.placedAtMs - b.placedAtMs);
  for (const l of sorted) {
    const f = free.get(l.productKey) ?? 0;
    const packs = Math.min(l.packsLeft, Math.floor(Math.max(0, f) / l.packQtyMilli));
    if (packs <= 0) continue;
    out.set(`${l.orderId}|${l.sku}`, packs);
    free.set(l.productKey, f - packs * l.packQtyMilli);
  }
  return out;
}

/**
 * Points for being patient (Sharnya, 30 Dec 2026): per pack received, by the urgency chosen
 * when ordering. Very urgent 0, Urgent 1, Regular 2.
 */
export const POINTS_PER_PACK: Record<Urgency, number> = { very_urgent: 0, urgent: 1, regular: 2 };

export function pointsFor(lines: readonly { urgency: Urgency; packs: number }[]): number {
  return lines.reduce((s, l) => s + POINTS_PER_PACK[l.urgency] * Math.max(0, Math.floor(l.packs)), 0);
}
