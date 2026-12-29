import type { OrderStatus } from "@technofluid/core";
import { useStaff } from "@/features/auth/session";
import { canEditStock, canSeePrices } from "@/lib/access";
import type { WebsiteOrder } from "@/services/orderService";
import type { OrderReadiness } from "./useReadiness";

/** "Partly ready" isn't stored: an order in production whose stock is partly there shows it. */
export function shownStatus(o: WebsiteOrder, readiness: OrderReadiness): OrderStatus {
  const s = o.status === "partly_ready" ? "in_production" : o.status;
  return s === "in_production" && readiness.byOrder.get(o.id) === "partly" ? "partly_ready" : s;
}

/** Who sees which distributor and the money: the office does; the factory sees products only. */
export function useOrderAccess() {
  const { access } = useStaff();
  const office = access.isAdmin || access.rights.has("orders") || access.rights.has("ordersChange");
  return { office, showMoney: office && canSeePrices(access), canEditStock: canEditStock(access) };
}
