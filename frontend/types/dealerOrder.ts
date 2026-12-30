// File: frontend/types/dealerOrder.ts
import type { FirestoreDateValue } from "@/types/order";
import type { Urgency } from "@/lib/urgency";

export type DealerOrderLine = { sku: string; name: string; packLabel: string; packs: number; urgency: Urgency };

/**
 * A dealer's order list, sent to their distributor (26 Dec 2026). The distributor gives
 * permission by turning it (alone or with others) into an order, or declines it.
 */
export type DealerOrder = {
  id: string;
  dealerId: string;
  dealerName: string;
  distributorId: string;
  distributorName: string;
  salespersonId: string;
  /** Set when a salesperson made the list for the dealer (30 Dec 2026). */
  madeBy?: { uid: string; name: string };
  lines: DealerOrderLine[];
  note: string;
  status: "sent" | "accepted" | "declined" | "cancelled";
  orderId?: string;
  /** The order's own status, copied by the server so the dealer sees its progress (30 Dec 2026). */
  orderStatus?: string;
  declineReason?: string;
  /** The distributor sent the goods on to the dealer (30 Dec 2026); onBehalf = the office marked it. */
  sentToDealer?: { onBehalf: boolean } | null;
  createdAt?: FirestoreDateValue;
  updatedAt?: FirestoreDateValue;
};
