import type { WebsiteOrder } from "@/services/orderService";

/** The order's number as people read it out (the website shows the same id). */
export const orderNo = (o: WebsiteOrder): string => o.id.slice(0, 10).toUpperCase();

export const orderDate = (d: Date | null): string =>
  d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";

export const orderTime = (d: Date | null): string =>
  d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";

/** "2T Engine Oil 500 ml × 10, Chain Oil 20L bucket × 3" (older orders: their summary). */
export function orderItemsText(o: WebsiteOrder): string {
  if (!o.lines.length) return o.itemsSummary || "No products listed";
  return o.lines.map((l) => `${l.productName} ${l.packLabel} × ${l.packs}`).join(", ");
}

/** Who placed it: the distributor, a salesperson, or the distributor from dealers' lists. */
export function placedByText(o: WebsiteOrder): string {
  if (o.fromDealerLists.length) {
    const names = o.fromDealerLists.map((d) => d.dealerName).filter(Boolean);
    return `From ${names.length ? names.join(", ") : `${o.fromDealerLists.length} dealer list${o.fromDealerLists.length === 1 ? "" : "s"}`}`;
  }
  if (o.placedBy?.role === "salesperson") return `By salesperson ${o.placedBy.name}`;
  if (o.placedBy?.role === "distributor") return "By the distributor";
  return "";
}
