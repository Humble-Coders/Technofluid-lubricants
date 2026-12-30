import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";

/**
 * Dealers see how their list's order is going (Sharnya, 30 Dec 2026). A dealer can't read the
 * order itself (it carries Distributor prices), so whenever the order's status changes, just the
 * status is copied onto each dealer list it was made from (dealerOrders/{id}.orderStatus).
 * Written by the Cloud Functions only, inside the same transaction as the order.
 */
export function mirrorToDealerLists(tx: admin.firestore.Transaction, order: FirebaseFirestore.DocumentData, status: string): void {
  const ids = (Array.isArray(order.fromDealerOrders) ? order.fromDealerOrders : [])
    .map((x: {id?: unknown}) => (typeof x?.id === "string" ? x.id : ""))
    .filter((id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id));
  for (const id of ids) {
    tx.set(admin.firestore().collection("dealerOrders").doc(id), {orderStatus: status, orderStatusAt: FieldValue.serverTimestamp()}, {merge: true});
  }
}
