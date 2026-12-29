import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue, Timestamp} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
import {ORDERS} from "./placeOrder";
import {MAX_NOTE, statusOf, type OrderStatus} from "./setOrderStatus";
import {readyChanges} from "./orderModel";
import {requireFreeStock} from "./stockCheck";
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

interface Line {
  sku: string;
  productName: string;
  packLabel: string;
  packs: number;
}

const bad = (message: string, reason: string): never => {
  throw new HttpsError("invalid-argument", message, {reason});
};

const linesOf = (order: admin.firestore.DocumentData): Line[] =>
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
function readyOf(order: admin.firestore.DocumentData, status: OrderStatus, lines: Line[]): Record<string, number> {
  if (order.readyBySku === undefined && (status === "ready_to_dispatch" || status === "invoice_raised")) return Object.fromEntries(lines.map((l) => [l.sku, l.packs]));
  // Sent packs were ready, whatever an older record says.
  const ready = countMap(order.readyBySku);
  for (const [sku, n] of Object.entries(countMap(order.dispatchedBySku))) ready[sku] = Math.max(ready[sku] ?? 0, n);
  return ready;
}

const countMap = (x: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) if (Number.isInteger(v) && (v as number) > 0) out[k] = v as number;
  return out;
};

/** A {sku: packs} input: whole numbers 0 or more, only this order's products. */
function packsInput(raw: unknown, lines: Line[]): Record<string, number> {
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

async function loadWorking(tx: admin.firestore.Transaction, ref: admin.firestore.DocumentReference) {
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

const orderIdOf = (data: Record<string, unknown>) => {
  const id = typeof data.orderId === "string" ? data.orderId.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) bad("Choose the order.", "NO_ORDER");
  return id;
};

/** Input: {orderId, ready: {sku: packsReadyInTotal}}. Returns {status, readyBySku}. */
export const markOrderReady = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "ordersChange", "ordersProduction");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const ref = admin.firestore().collection(ORDERS).doc(orderIdOf(data));
  return admin.firestore().runTransaction(async (tx) => {
    const {order, status, lines} = await loadWorking(tx, ref);
    const input = packsInput(data.ready, lines);
    const sent = countMap(order.dispatchedBySku);
    const ready = readyOf(order, status, lines);
    const before = {...ready};
    // The factory's part ends once every pack still to send is ready (Sharnya, 29 Dec 2026):
    // after that only the office can change the counts.
    const allLeftReady = lines.some((l) => l.packs > (sent[l.sku] ?? 0)) && lines.every((l) => (ready[l.sku] ?? 0) >= l.packs || (sent[l.sku] ?? 0) >= l.packs);
    if (allLeftReady && !caller.rights.has("ordersChange")) {
      throw new HttpsError("failed-precondition", "Every pack left on this order is already ready. Ask the office to change it.");
    }
    for (const l of lines) {
      if (!(l.sku in input)) continue;
      const want = input[l.sku];
      if (want > l.packs) bad(`${l.productName} ${l.packLabel}: only ${l.packs} ordered.`, "TOO_MANY");
      if (want < (sent[l.sku] ?? 0)) bad(`${l.productName} ${l.packLabel}: ${sent[l.sku]} already sent, so at least that many are ready.`, "BELOW_SENT");
      ready[l.sku] = want;
    }
    // Strict (29 Dec 2026): only as many packs as there's free stock for.
    await requireFreeStock(tx, ref.id, order, ready);
    const next = progressStatus(lines, ready, sent, status);
    const by = {uid: caller.uid, name: caller.name};
    const cleanReady = Object.fromEntries(Object.entries(ready).filter(([, v]) => v > 0));
    const changes = readyChanges(lines, before, ready);
    if (!changes.length) return {status, readyBySku: cleanReady, unchanged: true};
    tx.update(ref, {
      readyBySku: cleanReady,
      readyUpdatedAt: FieldValue.serverTimestamp(),
      readyUpdatedBy: by,
      readyLog: FieldValue.arrayUnion({by, at: Timestamp.now(), changes}),
      ...(next !== status ? {
        status: next,
        statusUpdatedAt: FieldValue.serverTimestamp(),
        statusUpdatedBy: by,
        statusHistory: FieldValue.arrayUnion({from: status, to: next, by, at: Timestamp.now(), note: null}),
      } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (next !== status) mirrorToDealerLists(tx, order, next);
    return {status: next, readyBySku: cleanReady};
  });
});

/** Input: {orderId, requestId, send: {sku: packs}, note?}. Returns {dispatchNo, status}. */
export const createDispatch = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "ordersChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const requestId = typeof data.requestId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(data.requestId) ? data.requestId : null;
  if (!requestId) bad("Missing request id.", "NO_REQUEST_ID");
  const note = typeof data.note === "string" ? data.note.trim() : "";
  if (note.length > MAX_NOTE) bad(`Keep the note under ${MAX_NOTE} characters.`, "NOTE_TOO_LONG");
  const ref = admin.firestore().collection(ORDERS).doc(orderIdOf(data));
  return admin.firestore().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const before = snap.data();
    const done = Array.isArray(before?.dispatches) ? before!.dispatches.find((d: {id?: string}) => d.id === requestId) : null;
    // A retry of the same request: already made.
    if (done) return {dispatchNo: Number(done.no), status: statusOf(before!.status), alreadyDone: true};
    const {order, status, lines} = await loadWorking(tx, ref);
    const send = packsInput(data.send, lines);
    const ready = readyOf(order, status, lines);
    const sent = countMap(order.dispatchedBySku);
    const dispatchLines: {sku: string; productName: string; packLabel: string; packs: number}[] = [];
    for (const l of lines) {
      const n = send[l.sku] ?? 0;
      if (n === 0) continue;
      const free = Math.min(ready[l.sku] ?? 0, l.packs) - (sent[l.sku] ?? 0);
      if (n > free) bad(`${l.productName} ${l.packLabel}: only ${Math.max(free, 0)} ready to send.`, "NOT_READY");
      sent[l.sku] = (sent[l.sku] ?? 0) + n;
      dispatchLines.push({sku: l.sku, productName: l.productName, packLabel: l.packLabel, packs: n});
    }
    if (!dispatchLines.length) bad("Choose at least one pack to send.", "NOTHING_TO_SEND");
    const dispatches = Array.isArray(order.dispatches) ? order.dispatches : [];
    if (dispatches.length >= MAX_DISPATCHES) bad(`An order can have at most ${MAX_DISPATCHES} dispatches.`, "TOO_MANY_DISPATCHES");
    const no = dispatches.length + 1;
    const by = {uid: caller.uid, name: caller.name};
    const next = progressStatus(lines, ready, sent, status);
    tx.update(ref, {
      // Saved too, so an older order's "every pack ready" is kept once its first part has gone.
      readyBySku: Object.fromEntries(Object.entries(ready).filter(([, v]) => v > 0)),
      dispatchedBySku: sent,
      dispatches: FieldValue.arrayUnion({id: requestId, no, lines: dispatchLines, by, at: Timestamp.now(), note: note || null, invoice: null}),
      ...(next !== status ? {
        status: next,
        statusUpdatedAt: FieldValue.serverTimestamp(),
        statusUpdatedBy: by,
        statusHistory: FieldValue.arrayUnion({from: status, to: next, by, at: Timestamp.now(), note: `Dispatch ${no}`}),
      } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (next !== status) mirrorToDealerLists(tx, order, next);
    return {dispatchNo: no, status: next, alreadyDone: false};
  });
});
