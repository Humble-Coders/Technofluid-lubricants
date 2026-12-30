import { orderStatusLabel, orderStatusTone } from "@/lib/orderStatus";
import type { DealerOrder } from "@/types/dealerOrder";

type Tone = ReturnType<typeof orderStatusTone>;

/**
 * How a dealer list's status reads, for the dealer and for the distributor. Once it became an
 * order, the order's own progress shows (Accepted, Ready to dispatch, Dispatched, Delivered …).
 */
export function dealerOrderStatus(d: DealerOrder, viewer: "dealer" | "distributor"): { label: string; tone: Tone } {
  if (d.status === "sent") return { label: viewer === "dealer" ? "Waiting for your distributor" : "Waiting for you", tone: "pending" };
  if (d.status === "accepted") {
    if (d.sentToDealer) return { label: viewer === "dealer" ? "On its way to you" : "Sent to dealer", tone: "approved" };
    if (!d.orderStatus || d.orderStatus === "pending") return { label: "Order placed", tone: "approved" };
    return { label: `Order: ${orderStatusLabel(d.orderStatus)}`, tone: orderStatusTone(d.orderStatus) };
  }
  if (d.status === "declined") return { label: "Declined", tone: "danger" };
  return { label: "Cancelled by the dealer", tone: "secondary" };
}
