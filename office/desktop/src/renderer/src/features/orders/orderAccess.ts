import type { OrderStatus } from "@technofluid/core";
import { useStaff } from "@/features/auth/session";
import { canEditStock, canSeePrices } from "@/lib/access";
import type { WebsiteOrder } from "@/services/orderService";
import type { OrderReadiness } from "./useReadiness";

/** The order's status. Partly ready / Part dispatched follow the packs marked ready and sent. */
export function shownStatus(o: WebsiteOrder, _readiness?: OrderReadiness): OrderStatus {
  return o.status;
}

/** Who sees which distributor and the money: the office does; the factory sees products only. */
export function useOrderAccess() {
  const { access } = useStaff();
  const office = access.isAdmin || access.rights.has("orders") || access.rights.has("ordersChange");
  return { office, showMoney: office && canSeePrices(access), canEditStock: canEditStock(access) };
}
