import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError, type CallableRequest} from "firebase-functions/v2/https";

import {assertWithinChangeWindow, requireRight} from "../auth/rights";
import {ITEMS, MOVEMENTS, requestId as parseRequestId} from "../stock/stockModel";
import {SALES, SALE_REQUESTS, SALE_SYNC, assertNoLiveEInvoice, bad} from "./saleModel";
import {readOrderForLink, writeOrderLink} from "./orderLink";

/**
 * Cancel an invoice (Admin or Accounts), with a reason. GST doesn't allow editing an
 * issued invoice: a mistake is a cancellation and a new sale. In ONE transaction the
 * stock comes back ("Sale cancelled" lines, today) and the sale is marked CANCELLED — its
 * number stays used. The books follow: onSaleWritten cancels the invoice in HL (which
 * posts the mirror of the sale; anything already paid stays as the customer's credit).
 * A sale not yet in the books is first posted, then cancelled, so money taken at billing
 * is never lost from the books. Retry-safe on requestId.
 */

const today = () => new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata"}).format(new Date());

export const cancelSale = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "salesChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const reqId = parseRequestId(data.requestId);
  const saleId = typeof data.saleId === "string" ? data.saleId.trim() : "";
  if (!saleId) bad("Which sale?");
  const reason = typeof data.reason === "string" ? data.reason.replace(/\s+/g, " ").trim() : "";
  if (!reason) bad("Give a reason for cancelling.");
  if (reason.length > 300) bad("Keep the reason under 300 characters.");
  const db = admin.firestore();
  const saleRef = db.collection(SALES).doc(saleId);
  const reqRef = db.collection(SALE_REQUESTS).doc(reqId);
  const day = today();

  return db.runTransaction(async (tx) => {
    const prev = await tx.get(reqRef);
    if (prev.exists) return {...(prev.data()?.result as Record<string, unknown>), alreadyDone: true};
    const sale = (await tx.get(saleRef)).data();
    if (!sale || sale.deleted === true) throw new HttpsError("not-found", "That sale doesn't exist.");
    if (sale.status === "CANCELLED") throw new HttpsError("failed-precondition", `${sale.invoiceNo} is already cancelled.`);
    assertWithinChangeWindow(caller, sale.createdAt, caller.saleChangeDays, "this invoice");
    assertNoLiveEInvoice(sale);
    // The invoice's own posting may be in the books even when a later payment failed.
    const progress = (await tx.get(db.collection(SALE_SYNC).doc(saleId))).data();
    const invoiceInBooks = sale.syncStatus === "SYNCED" || !!sale.hlInvoiceId || !!(progress?.hlSaleTxnId && progress?.hlInvoiceId);
    const movements = (await Promise.all((sale.stockMovementIds as string[]).map((id) => tx.get(db.collection(MOVEMENTS).doc(id))))).map((s) => s.data());
    const itemIds = [...new Set(movements.map((m) => String(m?.itemId ?? "")).filter(Boolean))];
    const itemSnaps = await Promise.all(itemIds.map((id) => tx.get(db.collection(ITEMS).doc(id))));
    const onHand = new Map(itemSnaps.map((s, i) => [itemIds[i], typeof s.data()?.onHandMilli === "number" ? (s.data()!.onHandMilli as number) : 0]));
    // Made from an order's dispatch: the dispatch has no invoice again (one can be made anew).
    const link = sale.fromOrder ? await readOrderForLink(tx, db, sale.fromOrder, saleId).catch(() => null) : null;

    // ── Writes. ──
    const now = FieldValue.serverTimestamp();
    const by = {uid: caller.uid, name: caller.name};
    movements.forEach((m, i) => {
      if (!m) return;
      const after = (onHand.get(m.itemId) ?? 0) + Math.abs(Number(m.qtyMilli));
      onHand.set(m.itemId, after);
      tx.create(db.collection(MOVEMENTS).doc(`salecancel_${saleId}-${i}`), {
        itemId: m.itemId, itemName: m.itemName, itemKind: m.itemKind, baseUnit: m.baseUnit, type: "SALE_CANCEL",
        qtyMilli: Math.abs(Number(m.qtyMilli)), onHandAfterMilli: after, note: `Sale cancelled · ${sale.invoiceNo}`,
        journalDate: day, requestId: `salecancel_${saleId}`, reversesId: null, reversedById: null,
        byUid: caller.uid, byName: caller.name, saleId, invoiceNo: sale.invoiceNo, createdAt: now,
      });
    });
    for (const id of itemIds) tx.update(db.collection(ITEMS).doc(id), {onHandMilli: onHand.get(id), lastMovementAt: now, updatedAt: now});
    if (link) writeOrderLink(tx, link, sale.fromOrder, null);
    tx.update(saleRef, {
      status: "CANCELLED",
      cancel: {reason, by, day, at: now},
      // The invoice in the books already → cancel it there; not yet → the sale's own posting does it after.
      cancelSyncStatus: invoiceInBooks ? "PENDING" : null,
      cancelSyncError: null,
      cancelSyncAttempts: 0,
      updatedAt: now,
    });
    const result = {saleId, invoiceNo: sale.invoiceNo};
    tx.create(reqRef, {fn: "cancelSale", result, at: now});
    return {...result, alreadyDone: false};
  });
});

/** "Retry" on a sale (or its cancellation) that couldn't be saved to the books. */
/** Called by retrySync (kind decides which); the four retry functions were merged (30 Dec 2026). */
export async function retrySale(request: CallableRequest) {
  await requireRight(request, "sales", "salesChange");
  const saleId = typeof request.data?.saleId === "string" ? request.data.saleId.trim() : "";
  if (!saleId) bad("Which sale?");
  const db = admin.firestore();
  const ref = db.collection(SALES).doc(saleId);
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data();
    if (!d || d.deleted === true) throw new HttpsError("not-found", "That sale doesn't exist.");
    const now = FieldValue.serverTimestamp();
    if (d.syncStatus === "FAILED") {
      tx.update(ref, {syncStatus: "PENDING", syncAttempts: 0, hlSyncError: null, updatedAt: now});
      return {saleId, retrying: "sale"};
    }
    if (d.cancelSyncStatus === "FAILED") {
      tx.update(ref, {cancelSyncStatus: "PENDING", cancelSyncAttempts: 0, cancelSyncError: null, updatedAt: now});
      return {saleId, retrying: "cancel"};
    }
    return {saleId, retrying: null};
  });
}
