import type { DealerOrder } from "@/types/dealerOrder";

/** How a dealer list's status reads, for the dealer and for the distributor. */
export function dealerOrderStatus(d: DealerOrder, viewer: "dealer" | "distributor"): { label: string; tone: "pending" | "approved" | "danger" | "secondary" } {
  if (d.status === "sent") return { label: viewer === "dealer" ? "Waiting for your distributor" : "Waiting for you", tone: "pending" };
  if (d.status === "accepted") return { label: "Accepted: order placed", tone: "approved" };
  if (d.status === "declined") return { label: "Declined", tone: "danger" };
  return { label: "Cancelled by the dealer", tone: "secondary" };
}
