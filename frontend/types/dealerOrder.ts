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
  lines: DealerOrderLine[];
  note: string;
  status: "sent" | "accepted" | "declined" | "cancelled";
  orderId?: string;
  declineReason?: string;
  createdAt?: FirestoreDateValue;
  updatedAt?: FirestoreDateValue;
};
