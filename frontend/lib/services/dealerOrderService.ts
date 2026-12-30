// File: frontend/lib/services/dealerOrderService.ts
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";

import { db } from "@/lib/firebase";
import { asUrgency } from "@/lib/urgency";
import type { DealerOrder, DealerOrderLine } from "@/types/dealerOrder";

export const DEALER_ORDERS = "dealerOrders";

function mapDealerOrder(d: QueryDocumentSnapshot): DealerOrder {
  const x = d.data();
  return {
    id: d.id,
    dealerId: String(x.dealerId ?? ""),
    dealerName: String(x.dealerName ?? ""),
    distributorId: String(x.distributorId ?? ""),
    distributorName: String(x.distributorName ?? ""),
    salespersonId: String(x.salespersonId ?? ""),
    madeBy: x.madeBy && typeof x.madeBy === "object" && typeof x.madeBy.name === "string" ? { uid: String(x.madeBy.uid ?? ""), name: String(x.madeBy.name) } : undefined,
    lines: Array.isArray(x.lines)
      ? x.lines.map((l: Record<string, unknown>) => ({
          sku: String(l.sku ?? ""),
          name: String(l.name ?? ""),
          packLabel: String(l.packLabel ?? ""),
          packs: Number(l.packs ?? 0),
          urgency: asUrgency(l.urgency),
        }))
      : [],
    note: String(x.note ?? ""),
    status: (["accepted", "declined", "cancelled"].includes(x.status) ? x.status : "sent") as DealerOrder["status"],
    orderId: x.orderId ? String(x.orderId) : undefined,
    orderStatus: typeof x.orderStatus === "string" ? x.orderStatus : undefined,
    declineReason: x.declineReason ? String(x.declineReason) : undefined,
    sentToDealer: x.sentToDealer && typeof x.sentToDealer === "object" ? { onBehalf: x.sentToDealer.onBehalf === true } : null,
    createdAt: x.createdAt ?? null,
    updatedAt: x.updatedAt ?? null,
  };
}

export type DealerOrderScope = { dealerId: string } | { distributorId: string } | { salespersonId: string };

/** A dealer's own lists, or the lists sent to a distributor: newest first. */
export function subscribeDealerOrders(scope: DealerOrderScope, onChange: (rows: DealerOrder[]) => void, onError?: (e: Error) => void): Unsubscribe {
  const field = "dealerId" in scope ? "dealerId" : "distributorId" in scope ? "distributorId" : "salespersonId";
  const value = "dealerId" in scope ? scope.dealerId : "distributorId" in scope ? scope.distributorId : scope.salespersonId;
  return onSnapshot(
    query(collection(db, DEALER_ORDERS), where(field, "==", value)),
    (snap) => {
      const ms = (v: unknown) => (v && typeof v === "object" && "toMillis" in v ? (v as { toMillis: () => number }).toMillis() : 0);
      onChange(snap.docs.map(mapDealerOrder).sort((a, b) => ms(b.createdAt) - ms(a.createdAt)));
    },
    (e) => onError?.(e),
  );
}

const cleanLines = (lines: DealerOrderLine[]) => lines.map((l) => ({ sku: l.sku, name: l.name, packLabel: l.packLabel, packs: l.packs, urgency: l.urgency }));

/** A dealer sends a new list to their distributor. */
export async function sendDealerOrder(input: {
  dealerId: string;
  dealerName: string;
  distributorId: string;
  distributorName: string;
  salespersonId: string;
  lines: DealerOrderLine[];
  note: string;
  /** A salesperson making the list for the dealer (30 Dec 2026). */
  madeBy?: { uid: string; name: string };
}): Promise<string> {
  const ref = doc(collection(db, DEALER_ORDERS));
  await setDoc(ref, {
    dealerId: input.dealerId,
    dealerName: input.dealerName,
    distributorId: input.distributorId,
    distributorName: input.distributorName,
    salespersonId: input.salespersonId,
    ...(input.madeBy ? { madeBy: { uid: input.madeBy.uid, name: input.madeBy.name.slice(0, 120), role: "salesperson" } } : {}),
    lines: cleanLines(input.lines),
    note: input.note.trim(),
    status: "sent",
    deleted: false,
    sentAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/** The dealer changes a list that is still waiting for the distributor. */
export async function changeDealerOrder(id: string, lines: DealerOrderLine[], note: string): Promise<void> {
  await updateDoc(doc(db, DEALER_ORDERS, id), { lines: cleanLines(lines), note: note.trim(), updatedAt: serverTimestamp() });
}

/** The dealer takes back a list that is still waiting. */
export async function cancelDealerOrder(id: string): Promise<void> {
  await updateDoc(doc(db, DEALER_ORDERS, id), { status: "cancelled", cancelledAt: serverTimestamp(), updatedAt: serverTimestamp() });
}

/** The distributor declines a list (with an optional reason the dealer sees). */
export async function declineDealerOrder(id: string, reason: string, by: { uid: string; name: string }): Promise<void> {
  await updateDoc(doc(db, DEALER_ORDERS, id), {
    status: "declined",
    declineReason: reason.trim(),
    decidedBy: { uid: by.uid, name: by.name, role: "distributor" },
    decidedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}
