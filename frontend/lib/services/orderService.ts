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
    // One invoice per dispatch, made in the office app (29 Dec 2026).
    dispatchInvoices: Array.isArray(data.dispatches)
      ? (data.dispatches as { no?: unknown; invoice?: { invoiceNo?: unknown } | null }[])
          .filter((d) => d.invoice && typeof d.invoice.invoiceNo === "string")
          .map((d) => ({ dispatchNo: Number(d.no ?? 0), invoiceNo: String(d.invoice!.invoiceNo) }))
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
    (querySnap) => onChange(querySnap.docs.map(mapOrder)),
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
  return snap.docs.map(mapOrder);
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
    (querySnap) => onChange(querySnap.docs.map(mapOrder)),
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
    (querySnap) => onChange(querySnap.docs.map(mapOrder)),
    (error) => {
      if (onError) {
        onError(error);
      }
    },
  );
}
