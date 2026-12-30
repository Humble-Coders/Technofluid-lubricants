import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue, Timestamp} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
import {ORDERS} from "./placeOrder";
import {readyChanges} from "./orderModel";
import {requireFreeStock} from "./stockCheck";
import {mirrorToDealerLists} from "./dealerListStatus";

/**
 * Moves a website order along, from the office app (Sharnya, 29 Dec 2026: the website's
 * Admin side moves into the office app). Needs the "Change website orders" right; Admin has it.
 * "Move orders through production" (Stock & Production, 29 Dec 2026) allows only the factory
 * steps: an accepted order → In production → Ready to dispatch.
 *  - Partly ready, Part dispatched and Dispatched are never set by hand: they follow the packs
 *    marked ready and the dispatches made (orderProgress.ts). Ready to dispatch marks every pack
 *    ready.
 *
 *  - The statuses are the ones agreed with Gaurav (26 Dec 2026), the same list as
 *    office/core/src/orders.ts and frontend/lib/orderStatus.ts.
 *  - Cancelling needs a reason.
 *  - A delivered or cancelled order is closed: only an Admin can open it again.
 *  - Every change is added to the order's statusHistory (from, to, who, when, note), so the
 *    trail of an order is never lost.
 *
 * Input: {orderId, status, note?}. Returns {status, unchanged}.
 */

export const ORDER_STATUSES = [
  "pending", "accepted", "in_production", "partly_ready", "ready_to_dispatch",
  "invoice_raised", "part_dispatched", "dispatched", "delivered", "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

const LABEL: Record<OrderStatus, string> = {
  pending: "Order placed", accepted: "Accepted", in_production: "In production", partly_ready: "Partly ready",
  ready_to_dispatch: "Ready to dispatch", invoice_raised: "Invoice raised", part_dispatched: "Part dispatched",
  dispatched: "Dispatched", delivered: "Delivered", cancelled: "Cancelled",
};

/** Older orders used these words. */
const LEGACY: Record<string, OrderStatus> = {approved: "accepted", processing: "in_production", rejected: "cancelled"};

export function statusOf(raw: unknown): OrderStatus {
  const s = typeof raw === "string" ? raw : "pending";
  const legacy = LEGACY[s];
  if (legacy) return legacy;
  return (ORDER_STATUSES as readonly string[]).includes(s) ? (s as OrderStatus) : "pending";
}

const isStatus = (s: unknown): s is OrderStatus => typeof s === "string" && (ORDER_STATUSES as readonly string[]).includes(s);
const CLOSED: readonly OrderStatus[] = ["delivered", "cancelled"];
/** The factory's steps (Move orders through production): from these, to these. */
const FACTORY_FROM: readonly OrderStatus[] = ["accepted", "in_production", "partly_ready"];
const FACTORY_TO: readonly OrderStatus[] = ["in_production", "ready_to_dispatch"];
export const MAX_NOTE = 300;

function bad(message: string, reason: string): never {
  throw new HttpsError("invalid-argument", message, {reason});
}

export const setOrderStatus = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "ordersChange", "ordersProduction");
  const factoryOnly = !caller.rights.has("ordersChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const orderId = typeof data.orderId === "string" ? data.orderId.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(orderId)) bad("Choose the order.", "NO_ORDER");
  if (!isStatus(data.status)) bad("Choose a status from the list.", "BAD_STATUS");
  const to = data.status;
  const note = typeof data.note === "string" ? data.note.trim() : "";
  if (note.length > MAX_NOTE) bad(`Keep the note under ${MAX_NOTE} characters.`, "NOTE_TOO_LONG");
  if (to === "cancelled" && !note) bad("Say why the order is cancelled.", "NO_REASON");
  if (to === "partly_ready") bad("Partly ready shows by itself when some packs are marked ready.", "AUTO_STATUS");
  if (to === "part_dispatched" || to === "dispatched") bad("Make a dispatch instead: the order shows Part dispatched or Dispatched by itself.", "AUTO_STATUS");
  if (factoryOnly && !FACTORY_TO.includes(to)) throw new HttpsError("permission-denied", "You can mark orders In production or Ready to dispatch only.");

  const db = admin.firestore();
  const ref = db.collection(ORDERS).doc(orderId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const order = snap.data();
    if (!snap.exists || !order || order.deleted === true) throw new HttpsError("not-found", "That order doesn't exist.");
    const from = statusOf(order.status);
    if (from === to && order.status === to) return {status: to, unchanged: true};
    if (factoryOnly && !FACTORY_FROM.includes(from)) {
      throw new HttpsError("permission-denied", `This order is ${LABEL[from].toLowerCase()}. Only the office can change it now.`);
    }
    if (CLOSED.includes(from) && !caller.isAdmin) {
      throw new HttpsError("permission-denied", `This order is ${LABEL[from].toLowerCase()}. Only an Admin can change it now.`);
    }
    const by = {uid: caller.uid, name: caller.name};
    // Ready to dispatch = every pack ready.
    let allReady: Record<string, unknown> = {};
    if (to === "ready_to_dispatch" && Array.isArray(order.lines)) {
      const lines = (order.lines as Record<string, unknown>[])
        .filter((l) => typeof l.sku === "string" && Number.isInteger(l.packs) && (l.packs as number) > 0)
        .map((l) => ({sku: String(l.sku), productName: String(l.productName ?? l.sku), packLabel: String(l.packLabel ?? ""), packs: Number(l.packs)}));
      const full = Object.fromEntries(lines.map((l) => [l.sku, l.packs]));
      const before: Record<string, number> = {};
      if (order.readyBySku && typeof order.readyBySku === "object") for (const [k, v] of Object.entries(order.readyBySku)) if (Number.isInteger(v)) before[k] = v as number;
      const changes = readyChanges(lines, before, full);
      // Every pack ready needs free stock for the ones not ready yet (strict, 29 Dec 2026).
      await requireFreeStock(tx, ref.id, order, full);
      allReady = {
        readyBySku: full, readyUpdatedAt: FieldValue.serverTimestamp(), readyUpdatedBy: by,
        ...(changes.length ? {readyLog: FieldValue.arrayUnion({by, at: Timestamp.now(), changes})} : {}),
      };
    }
    tx.update(ref, {
      ...allReady,
      status: to,
      statusUpdatedAt: FieldValue.serverTimestamp(),
      statusUpdatedBy: by,
      // A history entry can't hold a server timestamp (it sits in a list): the server's clock now.
      statusHistory: FieldValue.arrayUnion({from, to, by, at: Timestamp.now(), note: note || null}),
      ...(to === "cancelled" ? {cancelReason: note} : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    mirrorToDealerLists(tx, order, to);
    return {status: to, unchanged: false};
  });
});
