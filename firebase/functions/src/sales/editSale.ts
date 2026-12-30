import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {assertWithinChangeWindow, requireRight} from "../auth/rights";
import {MAIN_COMPANY_ID} from "../companies/companyModel";
import {routeToCompany} from "../companies/companyStore";
import {MONEY_ENTRIES, REGISTERS} from "../money/moneyModel";
import {MOVEMENTS, requestId as parseRequestId} from "../stock/stockModel";
import {prepareSale, readForSale, writeSale, type CarriedPayment} from "./createSale";
import {SALES, SALE_REQUESTS, assertNoLiveEInvoice, bad} from "./saleModel";
import {linkRecord, linkRequest, readOrderForLink, savedLink, writeOrderLink} from "./orderLink";

/**
 * Change an invoice (Sharnya + Gaurav, 22 Dec 2026; the way Aromex does it — Ansh). Humble
 * Ledger can't edit a posted invoice and never reuses a number, so EVERY change — even a
 * printed detail or the note — is: the old invoice is cancelled ("replaced by …") and a new
 * one with the next number takes its place, in ONE transaction:
 *  - stock: the old lines come back and the new ones go out (one write per item);
 *  - money already received on the old invoice (at billing and later) moves to the new one:
 *    in the books it is refunded on the old invoice and received again on the new one, in the
 *    same cash / bank account, so the money itself doesn't move. If the new total is lower, the
 *    extra stays as the customer's credit (a walk-in buyer gets it back). Billed to another
 *    customer now → nothing moves: it stays as the old customer's credit. New payments can be
 *    added on top;
 *  - the new invoice can carry any past date (default the old one's, set in the app); the old
 *    one is cancelled on its own date, so the two net out in the same GST month.
 * Needs "Cancel sale invoices" and, for anyone but an Admin, the role's days limit (Accounts:
 * 3 days after the invoice was saved). The old invoice must be in the books, with every payment
 * on it too — so nothing half-posted gets moved. Retry-safe on requestId.
 */
export const editSale = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "salesChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const reqId = parseRequestId(data.requestId);
  const saleId = typeof data.saleId === "string" ? data.saleId.trim() : "";
  if (!saleId) bad("Which invoice?");
  const reason = typeof data.reason === "string" ? data.reason.replace(/\s+/g, " ").trim() : "";
  if (!reason) bad("Say why the invoice is being changed.");
  if (reason.length > 300) bad("Keep the reason under 300 characters.");
  const input = data.sale && typeof data.sale === "object" ? (data.sale as Record<string, unknown>) : null;
  if (!input) bad("The changed invoice is missing.");

  const db = admin.firestore();
  const oldRef = db.collection(SALES).doc(saleId);
  const reqRef = db.collection(SALE_REQUESTS).doc(reqId);
  const prev = await reqRef.get();
  if (prev.exists) return {...(prev.data()?.result as Record<string, unknown>), alreadyDone: true};

  const old = (await oldRef.get()).data();
  checkChangeable(old, saleId);
  assertWithinChangeWindow(caller, old!.createdAt, caller.saleChangeDays, "this invoice");
  // The old invoice's year must still be open (it is cancelled on its own date).
  await routeToCompany(db, MAIN_COMPANY_ID, String(old!.invoiceDate), "The old invoice's date");

  // Money received on it: with the bill, and later (linked money-in entries).
  const received = new Map<string, number>();
  for (const p of (old!.payments ?? []) as {registerId: string; amountPaise: number}[]) received.set(p.registerId, (received.get(p.registerId) ?? 0) + p.amountPaise);
  const linked = await db.collection(MONEY_ENTRIES).where("saleId", "==", saleId).get();
  for (const d of linked.docs) {
    const e = d.data();
    if (e.deleted === true || e.reversesEntryId) continue;
    if (e.syncStatus !== "SYNCED") bad(`A payment on ${old!.invoiceNo} isn't in the books yet. Wait a moment, or retry it in Money in & out, then change the invoice.`);
    if (e.reversedByEntryId) {
      const m = (await db.collection(MONEY_ENTRIES).doc(String(e.reversedByEntryId)).get()).data();
      if (m?.syncStatus !== "SYNCED") bad(`A payment on ${old!.invoiceNo} is being reversed. Wait until that's in the books.`);
      continue;
    }
    const reg = String(e.to?.registerId ?? "");
    if (reg) received.set(reg, (received.get(reg) ?? 0) + Number(e.amountPaise));
  }
  const regIds = [...received.keys()];
  const regSnaps = regIds.length ? await db.getAll(...regIds.map((id) => db.collection(REGISTERS).doc(id))) : [];
  const got: CarriedPayment[] = regIds.map((id, i) => {
    const r = regSnaps[i].data();
    if (!r || r.deleted === true) bad("A cash / bank account the invoice was paid into no longer exists. Ask an Admin.");
    return {registerId: id, kind: r!.kind === "BANK" ? "BANK" : "CASH", name: String(r!.name), amountPaise: received.get(id)!};
  });

  // An invoice made from an order's dispatch stays linked to it: the new one takes the link.
  const oldLink = savedLink(old!.fromOrder);
  const withLink = oldLink && !input!.fromOrder ? {...input!, fromOrder: linkRequest(oldLink)} : input!;
  // Price the new invoice once to know its total, then move up to that much across.
  const dry = await prepareSale(db, caller, {...withLink, payments: []}, [], saleId);
  // Billed to someone else now → their money doesn't follow: it stays as the old customer's credit.
  const sameCustomer = dry.customerId === String(old!.customer?.entityId ?? "");
  let room = sameCustomer ? dry.priced.totals.grandTotalPaise : 0;
  const carried: CarriedPayment[] = [];
  for (const g of got) {
    const take = Math.min(room, g.amountPaise);
    if (take > 0) carried.push({...g, amountPaise: take});
    room -= take;
  }
  const prepared = await prepareSale(db, caller, withLink, carried, saleId);
  // Given back on the old invoice: what moves across — and, for a walk-in buyer, the rest too
  // (they get it back); a customer's extra stays with them as credit.
  const refunds = (sameCustomer && prepared.isWalkIn ? got : carried).map((g) => ({...g, hlTxnId: null}));

  const newRef = db.collection(SALES).doc();
  return db.runTransaction(async (tx) => {
    const again = await tx.get(reqRef);
    if (again.exists) return {...(again.data()?.result as Record<string, unknown>), alreadyDone: true};
    const o = (await tx.get(oldRef)).data();
    checkChangeable(o, saleId);
    const moves = (await Promise.all(((o!.stockMovementIds ?? []) as string[]).map((id) => tx.get(db.collection(MOVEMENTS).doc(id))))).map((s) => s.data());
    const reads = await readForSale(tx, db, prepared, moves.map((m) => String(m?.itemId ?? "")).filter(Boolean));
    const link = prepared.orderLink ? await readOrderForLink(tx, db, linkRecord(prepared.orderLink), saleId) : null;

    // ── All reads done; now writes. ──
    const now = FieldValue.serverTimestamp();
    const by = {uid: caller.uid, name: caller.name};
    const result = writeSale(tx, db, prepared, reads, caller, newRef, {replaces: {saleId, invoiceNo: o!.invoiceNo, reason}, ...(prepared.orderLink ? {fromOrder: linkRecord(prepared.orderLink)} : {})});
    if (link && prepared.orderLink) writeOrderLink(tx, link, linkRecord(prepared.orderLink), {saleId: newRef.id, invoiceNo: result.invoiceNo});
    const day = String(o!.invoiceDate);
    moves.forEach((m, i) => {
      if (!m) return;
      const qty = Math.abs(Number(m.qtyMilli));
      const after = reads.tally.add(String(m.itemId), qty);
      tx.create(db.collection(MOVEMENTS).doc(`saleedit_${saleId}-${i}`), {
        itemId: m.itemId, itemName: m.itemName, itemKind: m.itemKind, baseUnit: m.baseUnit, type: "SALE_CANCEL",
        qtyMilli: qty, onHandAfterMilli: after, note: `Invoice changed · ${o!.invoiceNo} → ${result.invoiceNo}`,
        journalDate: day, requestId: `saleedit_${saleId}`, reversesId: null, reversedById: null,
        byUid: caller.uid, byName: caller.name, saleId, invoiceNo: o!.invoiceNo, createdAt: now,
      });
    });
    reads.tally.write(tx, db, now);
    tx.update(oldRef, {
      status: "CANCELLED",
      cancel: {reason: `Changed: ${reason}`, by, day, at: now, replacedBy: {saleId: newRef.id, invoiceNo: result.invoiceNo}},
      refunds,
      cancelSyncStatus: "PENDING",
      cancelSyncError: null,
      cancelSyncAttempts: 0,
      updatedAt: now,
    });
    const out = {...result, oldInvoiceNo: o!.invoiceNo, movedPaise: carried.reduce((s, c) => s + c.amountPaise, 0)};
    tx.create(reqRef, {fn: "editSale", result: out, at: now});
    return {...out, alreadyDone: false};
  });
});

function checkChangeable(s: admin.firestore.DocumentData | undefined, saleId: string) {
  if (!s || s.deleted === true) throw new HttpsError("not-found", "That invoice doesn't exist.");
  if (s.cancel?.replacedBy) throw new HttpsError("failed-precondition", `${s.invoiceNo} was already changed. Change ${s.cancel.replacedBy.invoiceNo} instead.`);
  if (s.status === "CANCELLED") throw new HttpsError("failed-precondition", `${s.invoiceNo} is cancelled.`);
  if (s.syncStatus !== "SYNCED" || !s.hlInvoiceId) {
    throw new HttpsError("failed-precondition", `${s.invoiceNo} isn't in the books yet. Wait a moment (or press Retry on it), then change it.`);
  }
  if (!Array.isArray(s.stockMovementIds)) throw new HttpsError("failed-precondition", `${saleId} has no stock lines.`);
  assertNoLiveEInvoice(s);
}
