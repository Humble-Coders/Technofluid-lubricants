import { collection, doc, limit, onSnapshot, orderBy, query, where, type DocumentData, type Unsubscribe } from "firebase/firestore";
import { db } from "@/lib/firebase";

/**
 * Dispatches as their own records (30 Dec 2026): one truck to one distributor, maybe several
 * of their orders. Written only by the createDispatch Cloud Function.
 */
export interface ShipmentLine {
  orderId: string;
  sku: string;
  productName: string;
  packLabel: string;
  productKey: string;
  packQtyMilli: number;
  baseUnit: string;
  packs: number;
  urgency: string;
  pricePer: string;
  listPricePaise: number;
  packPricePaise: number;
}

export interface Shipment {
  id: string;
  no: number;
  distributorId: string;
  distributorName: string;
  orders: { orderId: string; dispatchNo: number }[];
  lines: ShipmentLine[];
  note: string | null;
  by: string;
  at: Date | null;
  invoice: { saleId: string; invoiceNo: string } | null;
  received: { by: string; at: Date | null; onBehalf: boolean } | null;
}

const date = (x: unknown): Date | null => (x && typeof x === "object" && "toDate" in x ? (x as { toDate: () => Date }).toDate() : null);
const list = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? (x as Record<string, unknown>[]) : []);
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

export function shipmentOf(id: string, d: DocumentData): Shipment {
  const inv = d.invoice as Record<string, unknown> | null | undefined;
  const rec = d.received as Record<string, unknown> | null | undefined;
  return {
    id,
    no: num(d.no),
    distributorId: String(d.distributorId ?? ""),
    distributorName: String(d.distributorName ?? ""),
    orders: list(d.orders).map((o) => ({ orderId: String(o.orderId ?? ""), dispatchNo: num(o.dispatchNo) })),
    lines: list(d.lines).map((l) => ({
      orderId: String(l.orderId ?? ""),
      sku: String(l.sku ?? ""),
      productName: String(l.productName ?? ""),
      packLabel: String(l.packLabel ?? ""),
      productKey: String(l.productKey ?? ""),
      packQtyMilli: num(l.packQtyMilli),
      baseUnit: String(l.baseUnit ?? "L"),
      packs: num(l.packs),
      urgency: String(l.urgency ?? "regular"),
      pricePer: String(l.pricePer ?? "per pack"),
      listPricePaise: num(l.listPricePaise),
      packPricePaise: num(l.packPricePaise),
    })),
    note: typeof d.note === "string" && d.note ? d.note : null,
    by: typeof (d.by as { name?: unknown } | undefined)?.name === "string" ? String((d.by as { name: string }).name) : "Someone",
    at: date(d.at),
    invoice: inv && typeof inv.saleId === "string" ? { saleId: inv.saleId, invoiceNo: String(inv.invoiceNo ?? "") } : null,
    received: rec ? { by: typeof (rec.by as { name?: unknown } | undefined)?.name === "string" ? String((rec.by as { name: string }).name) : "Someone", at: date(rec.at), onBehalf: rec.onBehalf === true } : null,
  };
}

export function watchShipment(id: string, onData: (s: Shipment | null) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "shipments", id),
    (snap) => onData(snap.exists() ? shipmentOf(snap.id, snap.data()) : null),
    onError,
  );
}

/** The latest dispatches (newest first), optionally of one distributor. */
export function watchShipments(onData: (rows: Shipment[]) => void, onError: (e: Error) => void, distributorId?: string): Unsubscribe {
  const q = distributorId
    ? query(collection(db, "shipments"), where("distributorId", "==", distributorId), orderBy("no", "desc"), limit(100))
    : query(collection(db, "shipments"), orderBy("no", "desc"), limit(200));
  return onSnapshot(q, (snap) => onData(snap.docs.map((d) => shipmentOf(d.id, d.data()))), onError);
}
