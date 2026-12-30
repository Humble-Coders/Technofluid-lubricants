import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue, Timestamp} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
import {ORDERS} from "./placeOrder";
import {statusOf, type OrderStatus} from "./setOrderStatus";
import {readyChanges} from "./orderModel";
import {requireFreeStockMany} from "./stockCheck";
import {consumeProductionRequests} from "./production";
import {mirrorToDealerLists} from "./dealerListStatus";

/**
 * Part readiness and part dispatch of a website order (Sharnya, 29 Dec 2026: one product may be
 * very urgent and another regular, so an order goes out in parts).
 *
 *  - markOrderReady (factory or office): how many packs of each product are ready, splitting a
 *    product allowed ("6 of 10 cases ready"). Kept on the order as readyBySku (a total per
 *    product, never below what was already dispatched).
 *  - createDispatch (office): picks ready packs to send now, numbered Dispatch 1, 2, … and kept
 *    on the order (dispatches); dispatchedBySku adds up what has gone. Each dispatch gets its own
 *    invoice later.
 *  - Every change of packs ready is kept in readyLog (who, when, and per product: ready before,
 *    ready now, out of how many), so the history shows how much was ready and how much was left.
 *  - The order's status follows by itself and is added to its history: some packs ready →
 *    Partly ready; all ready → Ready to dispatch; some sent → Part dispatched; all sent →
 *    Dispatched. The distributor sees it on the website.
 */

const WORKING: readonly OrderStatus[] = ["accepted", "in_production", "partly_ready", "ready_to_dispatch", "invoice_raised", "part_dispatched"];
export const MAX_DISPATCHES = 30;

export interface Line {
  sku: string;
  productName: string;
  packLabel: string;
  packs: number;
}

export const bad = (message: string, reason: string): never => {
  throw new HttpsError("invalid-argument", message, {reason});
};

export const linesOf = (order: admin.firestore.DocumentData): Line[] =>
  (Array.isArray(order.lines) ? order.lines : []).map((l: Record<string, unknown>) => ({
    sku: String(l.sku ?? ""),
    productName: String(l.productName ?? l.sku ?? ""),
    packLabel: String(l.packLabel ?? ""),
    packs: Number.isInteger(l.packs) ? Number(l.packs) : 0,
  }));

/**
 * Packs ready per product. An order marked Ready to dispatch before packs were counted
 * (29 Dec 2026) has every pack ready.
 */
export function readyOf(order: admin.firestore.DocumentData, status: OrderStatus, lines: Line[]): Record<string, number> {
  if (order.readyBySku === undefined && (status === "ready_to_dispatch" || status === "invoice_raised")) return Object.fromEntries(lines.map((l) => [l.sku, l.packs]));
  // Sent packs were ready, whatever an older record says.
  const ready = countMap(order.readyBySku);
  for (const [sku, n] of Object.entries(countMap(order.dispatchedBySku))) ready[sku] = Math.max(ready[sku] ?? 0, n);
  return ready;
}

export const countMap = (x: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) if (Number.isInteger(v) && (v as number) > 0) out[k] = v as number;
  return out;
};

/** A {sku: packs} input: whole numbers 0 or more, only this order's products. */
export function packsInput(raw: unknown, lines: Line[]): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) bad("Say how many packs of each product.", "NO_PACKS");
  const skus = new Set(lines.map((l) => l.sku));
  const out: Record<string, number> = {};
  for (const [sku, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!skus.has(sku)) bad("That product isn't in this order.", "BAD_SKU");
    if (!Number.isInteger(v) || (v as number) < 0) bad("Packs must be whole numbers, 0 or more.", "BAD_PACKS");
    out[sku] = v as number;
  }
  return out;
}

/** The status the packs ready and sent add up to. */
export function progressStatus(lines: Line[], ready: Record<string, number>, sent: Record<string, number>, current: OrderStatus): OrderStatus {
  const total = lines.reduce((s, l) => s + l.packs, 0);
  const sentAll = lines.reduce((s, l) => s + Math.min(sent[l.sku] ?? 0, l.packs), 0);
  const readyAll = lines.reduce((s, l) => s + Math.min(ready[l.sku] ?? 0, l.packs), 0);
  if (total > 0 && sentAll >= total) return "dispatched";
  if (sentAll > 0) return "part_dispatched";
  if (total > 0 && readyAll >= total) return current === "invoice_raised" ? "invoice_raised" : "ready_to_dispatch";
  if (readyAll > 0) return "partly_ready";
  return current === "partly_ready" || current === "ready_to_dispatch" ? "in_production" : current;
}

export async function loadWorking(tx: admin.firestore.Transaction, ref: admin.firestore.DocumentReference) {
  const snap = await tx.get(ref);
  const order = snap.data();
  if (!snap.exists || !order || order.deleted === true) throw new HttpsError("not-found", "That order doesn't exist.");
  const status = statusOf(order.status);
  if (status === "pending") throw new HttpsError("failed-precondition", "Accept this order first.");
  if (!WORKING.includes(status)) throw new HttpsError("failed-precondition", "This order is closed or already dispatched in full.");
  const lines = linesOf(order);
  if (!lines.length) throw new HttpsError("failed-precondition", "This older order has no product lines to mark.");
  return {order, status, lines};
}

export const orderIdOf = (data: Record<string, unknown>) => {
  const id = typeof data.orderId === "string" ? data.orderId.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) bad("Choose the order.", "NO_ORDER");
  return id;
};

/**
 * Sets stock aside for orders (allocated). Input {orderId, ready: {sku: packsSetAsideInTotal}},
 * or several at once: {orders: [{orderId, ready}]} (the office's Set aside screen, 30 Dec 2026).
 * Office only ("Change website orders"): the factory sees product totals, not orders.
 * Everything is checked and saved together, or nothing is. Returns {results: [{orderId, status,
 * readyBySku, unchanged}]} (and, for one order, its {status, readyBySku} as before).
 */
export const markOrderReady = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "ordersChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const raw = Array.isArray(data.orders) ? (data.orders as Record<string, unknown>[]) : [{orderId: data.orderId, ready: data.ready}];
  if (!raw.length) bad("Choose what to set aside.", "NOTHING");
  if (raw.length > 50) bad("At most 50 orders at once.", "TOO_MANY_ORDERS");
  const ids = raw.map((x) => orderIdOf((x ?? {}) as Record<string, unknown>));
  if (new Set(ids).size !== ids.length) bad("The same order is there twice.", "DUPLICATE_ORDER");
  const db = admin.firestore();
  return db.runTransaction(async (tx) => {
    const work = [];
    for (let i = 0; i < ids.length; i++) {
      const ref = db.collection(ORDERS).doc(ids[i]);
      const {order, status, lines} = await loadWorking(tx, ref);
      const input = packsInput((raw[i] as Record<string, unknown>).ready, lines);
      const sent = countMap(order.dispatchedBySku);
      const ready = readyOf(order, status, lines);
      const before = {...ready};
      for (const l of lines) {
        if (!(l.sku in input)) continue;
        const want = input[l.sku];
        if (want > l.packs) bad(`${l.productName} ${l.packLabel}: only ${l.packs} ordered.`, "TOO_MANY");
        if (want < (sent[l.sku] ?? 0)) bad(`${l.productName} ${l.packLabel}: ${sent[l.sku]} already sent, so at least that many are set aside.`, "BELOW_SENT");
        ready[l.sku] = want;
      }
      work.push({ref, order, status, lines, sent, ready, before});
    }
    // Strict (29 Dec 2026): only as much as there's free stock for, all orders together.
    await requireFreeStockMany(tx, work.map((w) => ({orderId: w.ref.id, order: w.order, after: w.ready})));
    // Stock newly set aside uses up what was sent to production for it (30 Dec 2026).
    const more = new Map<string, number>();
    for (const w of work) {
      for (const raw of (Array.isArray(w.order.lines) ? w.order.lines : []) as Record<string, unknown>[]) {
        const sku = String(raw.sku ?? "");
        const add = (w.ready[sku] ?? 0) - (w.before[sku] ?? 0);
        const key = typeof raw.productKey === "string" ? raw.productKey : "";
        const per = typeof raw.packQtyMilli === "number" ? raw.packQtyMilli : 0;
        if (add > 0 && key && per > 0) more.set(key, (more.get(key) ?? 0) + add * per);
      }
    }
    const writeProduction = await consumeProductionRequests(tx, more);

    const by = {uid: caller.uid, name: caller.name};
    const results = work.map((w) => {
      const next = progressStatus(w.lines, w.ready, w.sent, w.status);
      const cleanReady = Object.fromEntries(Object.entries(w.ready).filter(([, v]) => v > 0));
      const changes = readyChanges(w.lines, w.before, w.ready);
      if (!changes.length) return {orderId: w.ref.id, status: w.status, readyBySku: cleanReady, unchanged: true};
      tx.update(w.ref, {
        readyBySku: cleanReady,
        readyUpdatedAt: FieldValue.serverTimestamp(),
        readyUpdatedBy: by,
        readyLog: FieldValue.arrayUnion({by, at: Timestamp.now(), changes}),
        ...(next !== w.status ? {
          status: next,
          statusUpdatedAt: FieldValue.serverTimestamp(),
          statusUpdatedBy: by,
          statusHistory: FieldValue.arrayUnion({from: w.status, to: next, by, at: Timestamp.now(), note: null}),
        } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (next !== w.status) mirrorToDealerLists(tx, w.order, next);
      return {orderId: w.ref.id, status: next, readyBySku: cleanReady, unchanged: false};
    });
    writeProduction();
    const one = results.length === 1 ? results[0] : null;
    return {results, ...(one ? {status: one.status, readyBySku: one.readyBySku, ...(one.unchanged ? {unchanged: true} : {})} : {})};
  });
});
