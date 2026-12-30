import * as admin from "firebase-admin";
import {FieldValue, Timestamp} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
import type {CallableRequest} from "firebase-functions/v2/https";
import {onCall} from "../logging/log";
import {mirrorToDealerLists} from "./dealerListStatus";
import {DEALER_ORDERS, ORDERS} from "./placeOrder";
import {statusOf} from "./setOrderStatus";
import {SHIPMENTS} from "./shipmentModel";

/**
 * After a dispatch (Sharnya, 30 Dec 2026): the distributor marks it Received, then marks each
 * dealer's goods Sent to dealer. The office may mark either on their behalf; the distributor
 * then gets a notification.
 *
 *   orderDeliveryStep {action: "received", shipmentId}
 *   orderDeliveryStep {action: "sent_to_dealer", dealerListId}
 *
 *  - Received adds the distributor's points for the packs on that dispatch, by the urgency
 *    chosen when ordering: Very urgent 0, Urgent 1, Regular 2 a pack (pointEntries/{shipmentId},
 *    total in pointBalances/{distributorId}). Each dispatch counts once.
 *  - An order whose packs have all gone and whose dispatches are all received becomes Received
 *    (status "delivered"), copied to the dealer lists it came from.
 *  - Sent to dealer needs the dealer's order to have goods received first.
 */

export const POINT_ENTRIES = "pointEntries";
export const POINT_BALANCES = "pointBalances";
export const NOTIFICATIONS = "notifications";
const POINTS: Record<string, number> = {very_urgent: 0, urgent: 1, regular: 2};

const bad = (message: string, reason: string): never => {
  throw new HttpsError("invalid-argument", message, {reason});
};
const idOf = (x: unknown, what: string) => (typeof x === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(x) ? x : bad(`Choose the ${what}.`, "NO_ID"));

/** Who is asking: the distributor themself, or the office acting for them. */
async function whoFor(request: CallableRequest, distributorId: string) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in again.");
  const uid = request.auth.uid;
  if (uid === distributorId) {
    const u = (await admin.firestore().collection("users").doc(uid).get()).data();
    if (u?.role !== "distributor" || u?.isActive !== true) throw new HttpsError("permission-denied", "Your account isn't active.");
    return {by: {uid, name: String(u.name ?? "Distributor"), role: "distributor"}, onBehalf: false};
  }
  const caller = await requireRight(request, "ordersChange");
  return {by: {uid, name: caller.name, role: "office"}, onBehalf: true};
}

function notify(tx: admin.firestore.Transaction, userId: string, title: string, body: string, link: string) {
  const db = admin.firestore();
  tx.create(db.collection(NOTIFICATIONS).doc(), {userId, title, body, link, read: false, readAt: null, createdAt: FieldValue.serverTimestamp()});
}

export const orderDeliveryStep = onCall({region: "us-central1"}, async (request) => {
  const data = (request.data ?? {}) as Record<string, unknown>;
  const db = admin.firestore();

  if (data.action === "received") {
    const shipRef = db.collection(SHIPMENTS).doc(idOf(data.shipmentId, "dispatch"));
    const first = (await shipRef.get()).data();
    if (!first || first.deleted === true) throw new HttpsError("not-found", "That dispatch doesn't exist.");
    const who = await whoFor(request, String(first.distributorId ?? ""));
    return db.runTransaction(async (tx) => {
      const ship = (await tx.get(shipRef)).data()!;
      if (ship.received) return {shipmentId: shipRef.id, points: 0, alreadyDone: true};
      const orderIds = ((ship.orders ?? []) as {orderId: string}[]).map((o) => o.orderId);
      const orderSnaps = await Promise.all(orderIds.map((id) => tx.get(db.collection(ORDERS).doc(id))));
      const balanceRef = db.collection(POINT_BALANCES).doc(String(ship.distributorId));
      const balance = (await tx.get(balanceRef)).data();

      const packs = {very_urgent: 0, urgent: 0, regular: 0} as Record<string, number>;
      for (const l of (ship.lines ?? []) as {urgency?: string; packs?: number}[]) {
        const u = l.urgency === "very_urgent" || l.urgency === "urgent" ? l.urgency : "regular";
        packs[u] += Number.isInteger(l.packs) ? Number(l.packs) : 0;
      }
      const points = Object.entries(packs).reduce((s, [u, n]) => s + POINTS[u] * n, 0);
      const now = FieldValue.serverTimestamp();
      const at = Timestamp.now();
      const received = {by: who.by, at, onBehalf: who.onBehalf};

      tx.update(shipRef, {received, updatedAt: now});
      tx.create(db.collection(POINT_ENTRIES).doc(shipRef.id), {
        distributorId: ship.distributorId, distributorName: ship.distributorName ?? "", shipmentId: shipRef.id, shipmentNo: ship.no ?? null,
        points, packs, at: now, by: who.by,
      });
      tx.set(balanceRef, {
        distributorId: ship.distributorId, distributorName: ship.distributorName ?? "",
        points: Number(balance?.points ?? 0) + points,
        packs: {
          very_urgent: Number(balance?.packs?.very_urgent ?? 0) + packs.very_urgent,
          urgent: Number(balance?.packs?.urgent ?? 0) + packs.urgent,
          regular: Number(balance?.packs?.regular ?? 0) + packs.regular,
        },
        updatedAt: now,
      }, {merge: true});

      for (const snap of orderSnaps) {
        const order = snap.data();
        if (!order) continue;
        const dispatches = (Array.isArray(order.dispatches) ? order.dispatches : []).map((d: Record<string, unknown>) => (d.id === shipRef.id ? {...d, received} : d));
        const status = statusOf(order.status);
        const allReceived = dispatches.length > 0 && dispatches.every((d: Record<string, unknown>) => Boolean(d.received));
        const done = status === "dispatched" && allReceived;
        tx.update(snap.ref, {
          dispatches,
          ...(done ? {
            status: "delivered",
            statusUpdatedAt: now,
            statusUpdatedBy: {uid: who.by.uid, name: who.by.name},
            statusHistory: FieldValue.arrayUnion({from: status, to: "delivered", by: {uid: who.by.uid, name: who.by.name}, at, note: who.onBehalf ? "Received (marked by the office)" : "Received"}),
          } : {}),
          updatedAt: now,
        });
        if (done) mirrorToDealerLists(tx, order, "delivered");
      }
      if (who.onBehalf) notify(tx, String(ship.distributorId), `Dispatch #${ship.no} marked received`, `${who.by.name} marked it received for you.`, "/distributor/orders");
      return {shipmentId: shipRef.id, points, alreadyDone: false};
    });
  }

  if (data.action === "sent_to_dealer") {
    const listRef = db.collection(DEALER_ORDERS).doc(idOf(data.dealerListId, "dealer's list"));
    const first = (await listRef.get()).data();
    if (!first) throw new HttpsError("not-found", "That dealer's list doesn't exist.");
    const who = await whoFor(request, String(first.distributorId ?? ""));
    return db.runTransaction(async (tx) => {
      const list = (await tx.get(listRef)).data()!;
      if (list.status !== "accepted" || typeof list.orderId !== "string") throw new HttpsError("failed-precondition", "This list isn't an order yet.");
      if (list.sentToDealer) return {dealerListId: listRef.id, alreadyDone: true};
      const order = (await tx.get(db.collection(ORDERS).doc(list.orderId))).data();
      const anyReceived = Array.isArray(order?.dispatches) && order!.dispatches.some((d: Record<string, unknown>) => Boolean(d.received));
      if (!anyReceived) throw new HttpsError("failed-precondition", "Mark the goods received first.");
      const at = Timestamp.now();
      tx.update(listRef, {sentToDealer: {by: who.by, at, onBehalf: who.onBehalf}, updatedAt: FieldValue.serverTimestamp()});
      notify(tx, String(list.dealerId), "Your order is on its way", `${String(list.distributorName ?? "Your distributor")} has sent your goods.`, "/dealer/lists");
      if (who.onBehalf) notify(tx, String(list.distributorId), `${String(list.dealerName ?? "Dealer")}: marked sent`, `${who.by.name} marked it sent to the dealer for you.`, "/distributor/dealer-orders");
      return {dealerListId: listRef.id, alreadyDone: false};
    });
  }

  return bad("Say what to mark.", "NO_ACTION");
});
