import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue, Timestamp} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRole, type Caller} from "../auth/requireRole";
import {DEALER_ORDERS, ORDERS, orderSummaryFields, parseLines, priceOrderLines} from "./placeOrder";
import {requireAllowed} from "./allowedProducts";

/**
 * The person who placed a website order changes or deletes it while it waits to be accepted
 * (Sharnya, 29 Dec 2026). Input {orderId, action: "edit", lines} or {orderId, action: "delete"}.
 *
 *  - Only the placer (placedBy.uid; for older orders the distributor or salesperson it is for),
 *    and only while the status is "Order placed" (pending). Once the office accepts it, it's
 *    theirs to change.
 *  - edit: the new lines are priced again from the product master at the Distributor price,
 *    exactly like placing an order; every change is kept in changeLog (who, when, before/after).
 *  - delete: the order is hidden from every list but kept: deleted, cancelled, "Deleted by …
 *    before it was accepted". Dealer lists it was made from go back to waiting for the
 *    distributor.
 */

const bad = (message: string, code?: string): never => {
  throw new HttpsError("invalid-argument", message, code ? {code} : undefined);
};

function isPlacer(order: FirebaseFirestore.DocumentData, caller: Caller): boolean {
  const placer = order.placedBy && typeof order.placedBy === "object" ? (order.placedBy as {uid?: unknown}).uid : null;
  if (typeof placer === "string" && placer) return placer === caller.uid;
  // Older orders didn't record who placed them.
  return caller.role === "distributor" ? order.distributorId === caller.uid : order.salespersonId === caller.uid;
}

export const changeOrder = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["distributor", "salesperson"]);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const orderId = typeof data.orderId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(data.orderId) ? data.orderId : "";
  if (!orderId) bad("Choose the order.", "NO_ORDER");
  const action = data.action === "edit" || data.action === "delete" ? data.action : null;
  if (!action) bad("Say whether to change or delete the order.", "NO_ACTION");
  const db = admin.firestore();
  const ref = db.collection(ORDERS).doc(orderId);
  // Edits are priced before the transaction (reads the product master).
  const editLines = action === "edit" ? parseLines(data.lines) : null;
  if (editLines) {
    // The same product limits as placing (30 Dec 2026).
    const current = (await ref.get()).data();
    if (current && typeof current.distributorId === "string") await requireAllowed(db, current.distributorId, editLines.map((l) => l.sku));
  }
  const quote = editLines ? await priceOrderLines(db, editLines) : null;
  const by = {uid: caller.uid, name: caller.name, role: caller.role};

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const order = snap.data();
    if (!snap.exists || !order || order.deleted === true) throw new HttpsError("not-found", "That order doesn't exist.");
    if (!isPlacer(order, caller)) throw new HttpsError("permission-denied", "Only the person who placed this order can change or delete it.");
    if (String(order.status ?? "pending") !== "pending") throw new HttpsError("failed-precondition", "The office has accepted this order, so it can't be changed here now. Ask the office.");
    const now = FieldValue.serverTimestamp();
    const before = String(order.itemsSummary ?? "");

    if (action === "edit") {
      const q = quote!;
      const summary = orderSummaryFields(q);
      tx.update(ref, {
        ...q,
        ...summary,
        changeLog: FieldValue.arrayUnion({by, at: Timestamp.now(), action: "changed", before, after: summary.itemsSummary}),
        updatedAt: now,
      });
      return {orderId, action, totalPaise: q.totalPaise};
    }

    // Delete: hidden but kept; dealer lists it was made from wait for the distributor again.
    const lists = Array.isArray(order.fromDealerOrders) ? (order.fromDealerOrders as {id?: unknown}[]).map((x) => (typeof x.id === "string" ? x.id : "")).filter(Boolean) : [];
    const listSnaps = await Promise.all(lists.map((id) => tx.get(db.collection(DEALER_ORDERS).doc(id))));
    const reason = `Deleted by ${caller.name} before it was accepted`;
    tx.update(ref, {
      deleted: true,
      deletedBy: by,
      deletedAt: now,
      status: "cancelled",
      cancelReason: reason,
      statusHistory: FieldValue.arrayUnion({from: "pending", to: "cancelled", by, at: Timestamp.now(), note: reason}),
      changeLog: FieldValue.arrayUnion({by, at: Timestamp.now(), action: "deleted", before, after: ""}),
      updatedAt: now,
    });
    for (const l of listSnaps) {
      if (l.exists && l.data()?.orderId === orderId) {
        tx.update(l.ref, {status: "sent", orderId: FieldValue.delete(), orderStatus: FieldValue.delete(), orderStatusAt: FieldValue.delete(), decidedBy: FieldValue.delete(), decidedAt: FieldValue.delete(), updatedAt: now});
      }
    }
    return {orderId, action, totalPaise: 0};
  });
});
