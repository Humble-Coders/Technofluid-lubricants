import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {assertWithinChangeWindow, requireRight} from "../auth/rights";
import {MAIN_COMPANY_ID} from "../companies/companyModel";
import {routeToCompany} from "../companies/companyStore";
import {MONEY_ENTRIES, REGISTERS} from "../money/moneyModel";
import {MOVEMENTS, requestId as parseRequestId} from "../stock/stockModel";
import {preparePurchase, readForPurchase, writePurchase, type CarriedPayout} from "./createPurchase";
import {PURCHASES, PURCHASE_REQUESTS, bad} from "./purchaseModel";

/**
 * Change a purchase bill (Sharnya + Gaurav, 22 Dec 2026; as Aromex does — Ansh). Like a sale:
 * every change is the old bill cancelled ("replaced by …") and a new one with the next PB/…
 * number, in ONE transaction:
 *  - stock: the old lines go back out and the new ones come in (one write per item);
 *  - money already paid on the old bill (with it and later) moves to the new one: in the books
 *    each payment is reversed on the old bill and paid again on the new one from the same cash /
 *    bank account (HL has no supplier refund). If the new total is lower, the extra stays with
 *    the supplier as an advance. Another supplier now → nothing moves;
 *  - any past bill date; the old one is reversed on its own date.
 * Needs "Cancel purchase bills" and, for anyone but an Admin, the role's days limit (Accounts:
 * 2 days after the bill was saved). The old bill and every payment on it must be in the books.
 * Retry-safe on requestId.
 */
export const editPurchase = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "purchasesChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const reqId = parseRequestId(data.requestId);
  const purchaseId = typeof data.purchaseId === "string" ? data.purchaseId.trim() : "";
  if (!purchaseId) bad("Which purchase?");
  const reason = typeof data.reason === "string" ? data.reason.replace(/\s+/g, " ").trim() : "";
  if (!reason) bad("Say why the bill is being changed.");
  if (reason.length > 300) bad("Keep the reason under 300 characters.");
  const input = data.purchase && typeof data.purchase === "object" ? (data.purchase as Record<string, unknown>) : null;
  if (!input) bad("The changed bill is missing.");

  const db = admin.firestore();
  const oldRef = db.collection(PURCHASES).doc(purchaseId);
  const reqRef = db.collection(PURCHASE_REQUESTS).doc(reqId);
  const prev = await reqRef.get();
  if (prev.exists) return {...(prev.data()?.result as Record<string, unknown>), alreadyDone: true};

  const old = (await oldRef.get()).data();
  checkChangeable(old);
  assertWithinChangeWindow(caller, old!.createdAt, caller.purchaseChangeDays, "this purchase bill");
  await routeToCompany(db, MAIN_COMPANY_ID, String(old!.billDate), "The old bill's date");

  // Money paid on it: with the bill, and later (linked money-out entries).
  const paid = new Map<string, number>();
  for (const p of (old!.payments ?? []) as {registerId: string; amountPaise: number}[]) paid.set(p.registerId, (paid.get(p.registerId) ?? 0) + p.amountPaise);
  const linked = await db.collection(MONEY_ENTRIES).where("purchaseId", "==", purchaseId).get();
  for (const d of linked.docs) {
    const e = d.data();
    if (e.deleted === true || e.reversesEntryId) continue;
    if (e.syncStatus !== "SYNCED") bad(`A payment on ${old!.ref} isn't in the books yet. Wait a moment, or retry it in Money in & out, then change the bill.`);
    if (e.reversedByEntryId) {
      const m = (await db.collection(MONEY_ENTRIES).doc(String(e.reversedByEntryId)).get()).data();
      if (m?.syncStatus !== "SYNCED") bad(`A payment on ${old!.ref} is being reversed. Wait until that's in the books.`);
      continue;
    }
    const reg = String(e.from?.registerId ?? "");
    if (reg) paid.set(reg, (paid.get(reg) ?? 0) + Number(e.amountPaise));
  }
  const regIds = [...paid.keys()];
  const regSnaps = regIds.length ? await db.getAll(...regIds.map((id) => db.collection(REGISTERS).doc(id))) : [];
  const got: CarriedPayout[] = regIds.map((id, i) => {
    const r = regSnaps[i].data();
    if (!r || r.deleted === true) bad("A cash / bank account the bill was paid from no longer exists. Ask an Admin.");
    return {registerId: id, kind: r!.kind === "BANK" ? "BANK" : "CASH", name: String(r!.name), amountPaise: paid.get(id)!};
  });

  const dry = await preparePurchase(db, caller, {...input, payments: []});
  const sameSupplier = dry.supplierId === String(old!.supplier?.entityId ?? "");
  let room = sameSupplier ? dry.priced.totals.billTotalPaise : 0;
  const carried: CarriedPayout[] = [];
  for (const g of got) {
    const take = Math.min(room, g.amountPaise);
    if (take > 0) carried.push({...g, amountPaise: take});
    room -= take;
  }
  const prepared = await preparePurchase(db, caller, input, carried);
  const paybacks = carried.map((c) => ({...c, hlTxnId: null}));

  const newRef = db.collection(PURCHASES).doc();
  return db.runTransaction(async (tx) => {
    const again = await tx.get(reqRef);
    if (again.exists) return {...(again.data()?.result as Record<string, unknown>), alreadyDone: true};
    const o = (await tx.get(oldRef)).data();
    checkChangeable(o);
    const moves = (await Promise.all(((o!.stockMovementIds ?? []) as string[]).map((id) => tx.get(db.collection(MOVEMENTS).doc(id))))).map((s) => s.data());
    const reads = await readForPurchase(tx, db, prepared, moves.map((m) => String(m?.itemId ?? "")).filter(Boolean));

    // ── All reads done; now writes. ──
    const now = FieldValue.serverTimestamp();
    const by = {uid: caller.uid, name: caller.name};
    const result = writePurchase(tx, db, prepared, reads, caller, newRef, {replaces: {purchaseId, ref: o!.ref, reason}}, purchaseId);
    const day = String(o!.billDate);
    moves.forEach((m, i) => {
      if (!m) return;
      const qty = Math.abs(Number(m.qtyMilli));
      const after = reads.tally.add(String(m.itemId), -qty);
      tx.create(db.collection(MOVEMENTS).doc(`purchaseedit_${purchaseId}-${i}`), {
        itemId: m.itemId, itemName: m.itemName, itemKind: m.itemKind, baseUnit: m.baseUnit, type: "PURCHASE_CANCEL",
        qtyMilli: -qty, onHandAfterMilli: after, note: `Bill changed · ${o!.ref} → ${result.ref}`,
        journalDate: day, requestId: `purchaseedit_${purchaseId}`, reversesId: null, reversedById: null,
        byUid: caller.uid, byName: caller.name, purchaseId, purchaseRef: o!.ref, createdAt: now,
      });
    });
    reads.tally.write(tx, db, now);
    tx.update(oldRef, {
      status: "CANCELLED",
      cancel: {reason: `Changed: ${reason}`, by, day, at: now, replacedBy: {purchaseId: newRef.id, ref: result.ref}},
      paybacks,
      cancelSyncStatus: "PENDING",
      cancelSyncError: null,
      cancelSyncAttempts: 0,
      updatedAt: now,
    });
    const out = {...result, oldRef: o!.ref, movedPaise: carried.reduce((s, c) => s + c.amountPaise, 0)};
    tx.create(reqRef, {fn: "editPurchase", result: out, at: now});
    return {...out, alreadyDone: false};
  });
});

function checkChangeable(p: admin.firestore.DocumentData | undefined) {
  if (!p || p.deleted === true) throw new HttpsError("not-found", "That purchase doesn't exist.");
  if (p.cancel?.replacedBy) throw new HttpsError("failed-precondition", `${p.ref} was already changed. Change ${p.cancel.replacedBy.ref} instead.`);
  if (p.status === "CANCELLED") throw new HttpsError("failed-precondition", `${p.ref} is cancelled.`);
  if (p.syncStatus !== "SYNCED") throw new HttpsError("failed-precondition", `${p.ref} isn't in the books yet. Wait a moment (or press Retry on it), then change it.`);
}
