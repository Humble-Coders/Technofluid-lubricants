// File: frontend/lib/services/orderService.ts
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";

import { COLLECTIONS } from "@/lib/constants";
import { db } from "@/lib/firebase";
import type { OrderStatusKey } from "@/lib/orderStatus";
import type { Urgency } from "@/lib/urgency";
import type { Order, OrderLine } from "@/types/order";

const STATUS_WORDS: Record<string, string> = {
  pending: "Order placed", accepted: "Accepted", in_production: "In production", partly_ready: "Partly ready",
  ready_to_dispatch: "Ready to dispatch", invoice_raised: "Invoice raised", part_dispatched: "Part dispatched",
  dispatched: "Dispatched", delivered: "Received", cancelled: "Cancelled", approved: "Accepted", processing: "In production",
};
const toDate = (x: unknown): Date | null =>
  x && typeof (x as { toDate?: () => Date }).toDate === "function" ? (x as { toDate: () => Date }).toDate() : null;

/** Status changes and the placer's changes, oldest first, in words. */
function orderHistory(data: Record<string, unknown>): Order["history"] {
  type Entry = NonNullable<Order["history"]>[number];
  const out: Entry[] = [{ at: toDate(data.createdAt), by: String((data.placedBy as { name?: unknown } | undefined)?.name ?? ""), text: "Order placed" }];
  for (const h of Array.isArray(data.statusHistory) ? (data.statusHistory as Record<string, unknown>[]) : []) {
    out.push({
      at: toDate(h.at),
      by: String((h.by as { name?: unknown } | undefined)?.name ?? ""),
      text: `${STATUS_WORDS[String(h.from)] ?? h.from} → ${STATUS_WORDS[String(h.to)] ?? h.to}`,
      ...(typeof h.note === "string" && h.note ? { note: h.note } : {}),
    });
  }
  for (const c of Array.isArray(data.changeLog) ? (data.changeLog as Record<string, unknown>[]) : []) {
    if (c.action !== "changed") continue;
    out.push({ at: toDate(c.at), by: String((c.by as { name?: unknown } | undefined)?.name ?? ""), text: "Order changed", note: `Now: ${String(c.after ?? "")}` });
  }
  return out.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
}

/** Orders the placer deleted before they were accepted are kept for the office, never listed here. */
const listed = (docs: QueryDocumentSnapshot[]) => docs.filter((d) => d.data().deleted !== true).map(mapOrder);

function mapOrder(docSnap: QueryDocumentSnapshot): Order {
  const data = docSnap.data();

  return {
    id: docSnap.id,
    salespersonId: String(data.salespersonId ?? ""),
    distributorId: data.distributorId ? String(data.distributorId) : undefined,
    distributorName: String(data.distributorName ?? ""),
    itemsSummary: String(data.itemsSummary ?? ""),
    totalQty: Number(data.totalQty ?? 0),
    totalAmount: Number(data.totalAmount ?? 0),
    discount: data.discount ? Number(data.discount) : undefined,
    status: String(data.status ?? "pending"),
    createdAt: data.createdAt ?? null,
    lines: Array.isArray(data.lines) ? (data.lines as OrderLine[]) : undefined,
    totalPaise: typeof data.totalPaise === "number" ? data.totalPaise : undefined,
    urgencyBySku: data.urgencyBySku && typeof data.urgencyBySku === "object" ? (data.urgencyBySku as Record<string, string>) : undefined,
    placedBy:
      data.placedBy && typeof data.placedBy === "object" && typeof (data.placedBy as { uid?: unknown }).uid === "string"
        ? { uid: String(data.placedBy.uid), name: String(data.placedBy.name ?? ""), role: String(data.placedBy.role ?? "") }
        : null,
    history: orderHistory(data),
    // One invoice per dispatch, made in the office app (29 Dec 2026).
    dispatchInvoices: Array.isArray(data.dispatches)
      ? (data.dispatches as { no?: unknown; invoice?: { invoiceNo?: unknown } | null }[])
          .filter((d) => d.invoice && typeof d.invoice.invoiceNo === "string")
          .map((d) => ({ dispatchNo: Number(d.no ?? 0), invoiceNo: String(d.invoice!.invoiceNo) }))
      : [],
    dispatches: Array.isArray(data.dispatches)
      ? (data.dispatches as Record<string, unknown>[])
          .map((d) => ({
            id: String(d.id ?? ""),
            no: Number(d.no ?? 0),
            shipmentNo: typeof d.shipmentNo === "number" ? d.shipmentNo : null,
            packs: (Array.isArray(d.lines) ? (d.lines as { packs?: unknown }[]) : []).reduce((s, l) => s + Number(l.packs ?? 0), 0),
            invoiceNo: d.invoice && typeof (d.invoice as { invoiceNo?: unknown }).invoiceNo === "string" ? String((d.invoice as { invoiceNo: string }).invoiceNo) : null,
            received: d.received && typeof d.received === "object" ? { onBehalf: (d.received as { onBehalf?: unknown }).onBehalf === true } : null,
          }))
          .sort((a, b) => a.no - b.no)
      : [],
  };
}

/** A product that can be put on an order (no prices: those come from the server). */
export type OrderableProduct = {
  sku: string;
  name: string;
  packLabel: string;
  segment: string;
};

/**
 * Products that can be ordered, from the product master (approved users may read it;
 * prices are never in it). Hidden and deleted products are left out.
 */
export function subscribeOrderableProducts(
  onChange: (products: OrderableProduct[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, COLLECTIONS.PRODUCTS), where("deleted", "!=", true)),
    (snap) =>
      onChange(
        snap.docs
          .filter((d) => d.data().active !== false)
          .map((d) => {
            const x = d.data();
            return {
              sku: d.id,
              name: [x.product, x.grade].filter((v) => typeof v === "string" && v.trim()).join(" "),
              packLabel: String(x.orderableUnit ?? ""),
              segment: String(x.segment ?? ""),
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name) || a.packLabel.localeCompare(b.packLabel)),
      ),
    (error) => onError?.(error),
  );
}

export async function getAllOrders(): Promise<Order[]> {
  const snap = await getDocs(collection(db, COLLECTIONS.ORDERS));
  return snap.docs.map(mapOrder);
}

/**
 * Changes how soon each product on an order is needed (allowed until dispatch for the
 * distributor it is for, the salesperson who placed it, or an Admin; see firestore.rules).
 */
export async function setOrderUrgency(orderId: string, urgencyBySku: Record<string, Urgency>, by: { uid: string; name: string; role: string }): Promise<void> {
  await updateDoc(doc(db, COLLECTIONS.ORDERS, orderId), {
    urgencyBySku,
    urgencyUpdatedBy: { uid: by.uid, name: by.name, role: by.role },
    urgencyUpdatedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

/** An Admin moves an order to another status (the rules allow only an Admin to change orders). */
export async function updateOrderStatus(orderId: string, status: OrderStatusKey, by: { uid: string; name: string }): Promise<void> {
  await updateDoc(doc(db, COLLECTIONS.ORDERS, orderId), {
    status,
    statusUpdatedAt: serverTimestamp(),
    statusUpdatedBy: { uid: by.uid, name: by.name },
    updatedAt: serverTimestamp(),
  });
}

export function subscribeOrders(
  onChange: (rows: Order[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    collection(db, COLLECTIONS.ORDERS),
    (querySnap) => onChange(listed(querySnap.docs)),
    (error) => {
      if (onError) {
        onError(error);
      }
    },
  );
}

export async function getOrdersBySalesperson(
  salespersonId: string,
): Promise<Order[]> {
  const q = query(
    collection(db, COLLECTIONS.ORDERS),
    where("salespersonId", "==", salespersonId),
  );

  const snap = await getDocs(q);
  return listed(snap.docs);
}

export function subscribeOrdersBySalesperson(
  salespersonId: string,
  onChange: (rows: Order[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      collection(db, COLLECTIONS.ORDERS),
      where("salespersonId", "==", salespersonId),
    ),
    (querySnap) => onChange(listed(querySnap.docs)),
    (error) => {
      if (onError) {
        onError(error);
      }
    },
  );
}

export function subscribeOrdersByDistributor(
  distributorId: string,
  onChange: (rows: Order[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    query(
      collection(db, COLLECTIONS.ORDERS),
      where("distributorId", "==", distributorId),
    ),
    (querySnap) => onChange(listed(querySnap.docs)),
    (error) => {
      if (onError) {
        onError(error);
      }
    },
  );
}
