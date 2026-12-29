import { useMemo } from "react";
import { stockReadiness, type ProductDemand, type Readiness } from "@technofluid/core";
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
}

/** Which orders are in stock, partly ready or waiting, and what to make: from live stock. */
export function useReadiness(orders: WebsiteOrder[]): OrderReadiness {
  const items = useStockItems();
  return useMemo(() => {
    const pools = items.status === "ready" ? items.data.filter((i) => i.kind === "product_pool" && i.productKey) : [];
    const onHand = new Map(pools.map((p) => [p.productKey!, p.onHandMilli]));
    const poolName = new Map(pools.map((p) => [p.productKey!, p.printName ?? p.name]));
    const r = stockReadiness(
      // Only packs not yet sent still need stock.
      orders.map((o) => ({
        id: o.id,
        status: o.status,
        urgency: o.urgency,
        placedAtMs: o.placedAt?.getTime() ?? 0,
        lines: o.lines.map((l) => ({ ...l, packs: l.packs - l.sentPacks })).filter((l) => l.packs > 0),
      })),
      onHand,
    );
    return { known: items.status === "ready", ...r, poolName };
  }, [items, orders]);
}

export const READINESS_INFO: Record<Readiness, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  ready: { label: "All in stock", tone: "success" },
  partly: { label: "Some in stock", tone: "warning" },
  waiting: { label: "Waiting for stock", tone: "danger" },
  unknown: { label: "Stock not known", tone: "neutral" },
};
