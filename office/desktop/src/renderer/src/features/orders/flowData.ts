import { ORDER_STATUSES_NEEDING_STOCK, type WaitingLine } from "@technofluid/core";
import type { OrderLine, WebsiteOrder } from "@/services/orderService";

/** Open orders still waiting for stock (accepted, not closed). */
export const isWorking = (o: WebsiteOrder) => ORDER_STATUSES_NEEDING_STOCK.includes(o.status) && !o.deletedBy;

/** Lines that still need stock set aside, most urgent / oldest decided by the caller. */
export function waitingLines(orders: readonly WebsiteOrder[]): (WaitingLine & { order: WebsiteOrder; line: OrderLine })[] {
  const out: (WaitingLine & { order: WebsiteOrder; line: OrderLine })[] = [];
  for (const o of orders) {
    if (!isWorking(o)) continue;
    for (const l of o.lines) {
      const packsLeft = l.packs - Math.max(l.readyPacks, l.sentPacks);
      if (packsLeft <= 0 || !l.productKey || l.packQtyMilli <= 0) continue;
      out.push({ orderId: o.id, sku: l.sku, productKey: l.productKey, packQtyMilli: l.packQtyMilli, urgency: l.urgency, placedAtMs: o.placedAt?.getTime() ?? 0, packsLeft, order: o, line: l });
    }
  }
  return out;
}

/** Packs set aside and not sent yet, per order line (what can go on a truck). */
export function readyToSend(orders: readonly WebsiteOrder[]) {
  const out: { order: WebsiteOrder; line: OrderLine; packs: number }[] = [];
  for (const o of orders) {
    if (!isWorking(o)) continue;
    for (const l of o.lines) {
      const packs = Math.min(l.readyPacks, l.packs) - l.sentPacks;
      if (packs > 0) out.push({ order: o, line: l, packs });
    }
  }
  return out;
}

export const unitOf = (u: string) => (u === "kg" || u === "piece" ? u : "L") as "L" | "kg" | "piece";
