import * as admin from "firebase-admin";
import {HttpsError} from "firebase-functions/v2/https";

import {ITEMS} from "../stock/stockModel";
import {ORDERS} from "./placeOrder";

/**
 * Packs can be set aside (marked ready) only if there's stock to fill them (Sharnya, 29 Dec
 * 2026: strict). Total stock = free + allocated (30 Dec 2026):
 *  - allocated = packs set aside on open orders and not sent yet;
 *  - free = the pool's on-hand minus allocated.
 * Stock leaves at dispatch now, so sent packs are out of on-hand already. Older dispatches
 * (before 30 Dec 2026) still leave with their invoice, so until invoiced they count too.
 * Packs made just now are logged as production first, then set aside.
 */

/** Orders whose ready or uninvoiced packs still hold stock. */
const HOLDING = ["accepted", "in_production", "partly_ready", "ready_to_dispatch", "invoice_raised", "part_dispatched", "dispatched", "delivered", "approved", "processing"];

interface StockLine {sku: string; productName: string; productKey: string; packQtyMilli: number; baseUnit: string; packs: number}

const stockLines = (order: FirebaseFirestore.DocumentData): StockLine[] =>
  (Array.isArray(order.lines) ? order.lines : [])
    .map((l: Record<string, unknown>) => ({
      sku: String(l.sku ?? ""),
      productName: String(l.productName ?? l.sku ?? ""),
      productKey: typeof l.productKey === "string" ? l.productKey : "",
      packQtyMilli: typeof l.packQtyMilli === "number" ? l.packQtyMilli : 0,
      baseUnit: typeof l.baseUnit === "string" ? l.baseUnit : "L",
      packs: Number.isInteger(l.packs) ? Number(l.packs) : 0,
    }))
    .filter((l: StockLine) => l.productKey && l.packQtyMilli > 0);

const counts = (x: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) if (Number.isInteger(v) && (v as number) > 0) out[k] = v as number;
  return out;
};

/** Packs marked ready per product (an older Ready to dispatch order without counts: all of them). */
export function savedReady(order: FirebaseFirestore.DocumentData): Record<string, number> {
  const status = String(order.status ?? "");
  if (order.readyBySku === undefined && (status === "ready_to_dispatch" || status === "invoice_raised")) {
    return Object.fromEntries(stockLines(order).map((l) => [l.sku, l.packs]));
  }
  const ready = counts(order.readyBySku);
  for (const [sku, n] of Object.entries(counts(order.dispatchedBySku))) ready[sku] = Math.max(ready[sku] ?? 0, n);
  return ready;
}

/** Stock one order holds per product (milli base units): set aside not sent (+ older dispatches not invoiced). */
export function heldBy(order: FirebaseFirestore.DocumentData): Map<string, number> {
  const held = new Map<string, number>();
  const lines = stockLines(order);
  const ready = savedReady(order);
  const sent = counts(order.dispatchedBySku);
  const add = (key: string, milli: number) => milli > 0 && held.set(key, (held.get(key) ?? 0) + milli);
  for (const l of lines) add(l.productKey, Math.max(0, (ready[l.sku] ?? 0) - (sent[l.sku] ?? 0)) * l.packQtyMilli);
  for (const d of Array.isArray(order.dispatches) ? order.dispatches : []) {
    if (d?.invoice || d?.stockOut === true) continue;
    for (const dl of Array.isArray(d?.lines) ? d.lines : []) {
      const l = lines.find((x) => x.sku === dl.sku);
      if (l && Number.isInteger(dl.packs)) add(l.productKey, dl.packs * l.packQtyMilli);
    }
  }
  return held;
}

const amount = (milli: number, unit: string) => `${Math.round(milli) / 1000} ${unit === "piece" ? "pcs" : unit}`;

/**
 * Refuses when the packs newly set aside on this order (`after` against what's saved now)
 * need more than the free stock. Call inside the transaction, before writing.
 */
export async function requireFreeStock(tx: admin.firestore.Transaction, orderId: string, order: FirebaseFirestore.DocumentData, after: Record<string, number>): Promise<void> {
  return requireFreeStockMany(tx, [{orderId, order, after}]);
}

/** The same check for several orders set aside together: their extra packs are added up per product. */
export async function requireFreeStockMany(tx: admin.firestore.Transaction, changes: {orderId: string; order: FirebaseFirestore.DocumentData; after: Record<string, number>}[]): Promise<void> {
  const db = admin.firestore();
  const need = new Map<string, {milli: number; name: string; unit: string}>();
  for (const c of changes) {
    const before = savedReady(c.order);
    for (const l of stockLines(c.order)) {
      const more = (c.after[l.sku] ?? 0) - (before[l.sku] ?? 0);
      if (more <= 0) continue;
      const n = need.get(l.productKey) ?? {milli: 0, name: l.productName, unit: l.baseUnit};
      n.milli += more * l.packQtyMilli;
      need.set(l.productKey, n);
    }
  }
  if (need.size === 0) return;

  const keys = [...need.keys()];
  const [pools, holding] = await Promise.all([
    Promise.all(chunks(keys, 30).map((k) => tx.get(db.collection(ITEMS).where("productKey", "in", k)))),
    tx.get(db.collection(ORDERS).where("status", "in", HOLDING)),
  ]);
  const onHand = new Map<string, number>();
  for (const p of pools.flatMap((q) => q.docs)) {
    const d = p.data();
    if (d.kind !== "product_pool" || d.deleted === true) continue;
    onHand.set(String(d.productKey), (onHand.get(String(d.productKey)) ?? 0) + (typeof d.onHandMilli === "number" ? d.onHandMilli : 0));
  }
  // Each order counts as it's saved now (the new packs set aside are what's being checked).
  const asSaved = new Map(changes.map((c) => [c.orderId, c.order]));
  const held = new Map<string, number>();
  for (const o of holding.docs) {
    if (o.data().deleted === true) continue;
    for (const [k, v] of heldBy(asSaved.get(o.id) ?? o.data())) held.set(k, (held.get(k) ?? 0) + v);
  }
  for (const [key, n] of need) {
    const free = (onHand.get(key) ?? 0) - (held.get(key) ?? 0);
    if (n.milli > free) {
      throw new HttpsError(
        "failed-precondition",
        `Not enough ${n.name} in stock: ${amount(n.milli, n.unit)} needed, only ${amount(Math.max(0, free), n.unit)} free. If it was made just now, log the production first (Stock → Daily journal).`,
        {reason: "NOT_ENOUGH_STOCK", productKey: key, needMilli: n.milli, freeMilli: Math.max(0, free)},
      );
    }
  }
}

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}
