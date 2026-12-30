import { useMemo } from "react";
import { ORDER_STATUSES_NEEDING_STOCK, readinessLineKey, stockReadiness, type ProductDemand, type Readiness } from "@technofluid/core";
import { useStockItems } from "@/hooks/useStock";
import type { WebsiteOrder } from "@/services/orderService";

export interface OrderReadiness {
  /** False while stock is loading, or when this person can't see stock. */
  known: boolean;
  byOrder: Map<string, Readiness>;
  byLine: Map<string, boolean | null>;
  demand: ProductDemand[];
  /** The name the factory knows each product stock by (its pool's print name). */
  poolName: Map<string, string>;
  /**
   * Stock free to set aside, per product (milli base units): on hand minus allocated. The
   * server checks the same (strict).
   */
  free: Map<string, number>;
  /** Allocated per product: set aside for open orders, not dispatched yet (milli base units). */
  allocated: Map<string, number>;
}

/** Which orders are in stock, partly ready or waiting, and what to make: from live stock. */
export function useReadiness(orders: WebsiteOrder[]): OrderReadiness {
  const items = useStockItems();
  return useMemo(() => {
    const pools = items.status === "ready" ? items.data.filter((i) => i.kind === "product_pool" && i.productKey) : [];
    const onHand = new Map(pools.map((p) => [p.productKey!, p.onHandMilli]));
    const allocated = new Map<string, number>();
    const allocate = (key: string, milli: number) => allocated.set(key, (allocated.get(key) ?? 0) + milli);
    // Older dispatches (before 30 Dec 2026) leave stock only with their invoice: until then
    // they're out of the factory, so they count as allocated. Newer ones left at dispatch.
    for (const o of orders) {
      for (const d of o.dispatches) {
        if (d.invoice || d.stockOut) continue;
        for (const dl of d.lines) {
          const line = o.lines.find((l) => l.sku === dl.sku);
          if (!line?.productKey || line.packQtyMilli <= 0) continue;
          onHand.set(line.productKey, (onHand.get(line.productKey) ?? 0) - dl.packs * line.packQtyMilli);
          allocate(line.productKey, dl.packs * line.packQtyMilli);
        }
      }
    }
    // Packs the factory marked ready (made and packed, not sent yet) are set aside for their
    // order: they don't count again as stock for other orders.
    const working = new Set(ORDER_STATUSES_NEEDING_STOCK);
    for (const o of orders) {
      if (!working.has(o.status)) continue;
      for (const l of o.lines) {
        const set = Math.max(0, l.readyPacks - l.sentPacks);
        if (!l.productKey || l.packQtyMilli <= 0 || set === 0) continue;
        onHand.set(l.productKey, (onHand.get(l.productKey) ?? 0) - set * l.packQtyMilli);
        allocate(l.productKey, set * l.packQtyMilli);
      }
    }
    const free = new Map(onHand);
    const poolName = new Map(pools.map((p) => [p.productKey!, p.printName ?? p.name]));
    const r = stockReadiness(
      // Only packs not marked ready yet still need stock (ready ones are made already).
      orders.map((o) => ({
        id: o.id,
        status: o.status,
        urgency: o.urgency,
        placedAtMs: o.placedAt?.getTime() ?? 0,
        lines: o.lines.map((l) => ({ ...l, packs: l.packs - Math.max(l.readyPacks, l.sentPacks) })).filter((l) => l.packs > 0),
      })),
      onHand,
    );
    // An order whose packs are all ready (or sent) needs nothing more from stock.
    for (const o of orders) {
      if (!working.has(o.status) || !o.lines.length) continue;
      const left = o.lines.filter((l) => Math.max(l.readyPacks, l.sentPacks) < l.packs);
      for (const l of o.lines) if (!left.includes(l)) r.byLine.set(readinessLineKey(o.id, l.sku), true);
      if (left.length === 0) r.byOrder.set(o.id, "ready");
      else if (left.length < o.lines.length && r.byOrder.get(o.id) === "waiting") r.byOrder.set(o.id, "partly");
    }
    return { known: items.status === "ready", ...r, poolName, free, allocated };
  }, [items, orders]);
}

export const READINESS_INFO: Record<Readiness, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  ready: { label: "All in stock or ready", tone: "success" },
  partly: { label: "Some in stock", tone: "warning" },
  waiting: { label: "Waiting for stock", tone: "danger" },
  unknown: { label: "Stock not known", tone: "neutral" },
};
