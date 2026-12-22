import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";
import {logger} from "firebase-functions/v2";

import {ENTITIES} from "../entities/entityModel";
import {TRIGGER_RETRIES, type SyncOutcome} from "../entities/sync";
import {platformRedelivers} from "../ledger/getHlClient";
import {HlError, isNotConnected, plainHlMessage, type HlClient, type HlSaleTaxLine} from "../ledger/hlClient";
import {accountCache, registerAccountName} from "../money/hlAccounts";
import {booksFor, companyAccount, companyCustomer, isMainCompany} from "../companies/companyStore";
import {REGISTERS} from "../money/moneyModel";
import {SALES, SALE_ACCOUNTS, SALE_SYNC, saleSourceIds, type RateRow, type SaleTotals} from "./saleModel";

/**
 * Posting sales to Humble Ledger. Same spine as money: transient failure → FAILED +
 * redelivered (capped by the doc's own attempts), permanent → FAILED, books not
 * connected → nothing written (stays PENDING), a customer / cash-bank account not in the
 * books yet → left PENDING untouched (the reconcile, or postWaitingFor, picks it up).
 *
 *  1. POST /sales — our invoice number, revenue = taxable + round-off (so HL's invoice
 *     total is our grand total), one tax line per GST leg (Output CGST / SGST / IGST).
 *  2. One /payments per payment taken at billing, applied to that invoice.
 *  Progress is kept in saleSync/{saleId} (server-only, no trigger) so a retry never
 *  re-posts a step, and the sale doc is written once at the end.
 *
 * A cancelled sale: cancelSaleInBooks reads the HL invoice first (cancel is NOT
 * idempotent in HL) and cancels it once.
 */

class Permanent extends Error {}
class Waiting extends Error {}

type Fields = {status: string; error: string; attempts: string; last: string};
const MAIN: Fields = {status: "syncStatus", error: "hlSyncError", attempts: "syncAttempts", last: "lastSyncAttemptAt"};
const CANCEL: Fields = {status: "cancelSyncStatus", error: "cancelSyncError", attempts: "cancelSyncAttempts", last: "lastCancelAttemptAt"};

async function fail(ref: admin.firestore.DocumentReference, f: Fields, e: unknown, prior: number, fromTrigger: boolean, extra: Record<string, unknown> = {}): Promise<SyncOutcome> {
  if (isNotConnected(e)) {
    logger.warn("Books not connected — left PENDING", {path: ref.path});
    return "skipped";
  }
  const permanent = e instanceof Permanent || (e instanceof HlError && !e.transient);
  logger.error("Posting a sale to HL failed", {path: ref.path, step: f.status, permanent, error: e instanceof Error ? e.message : String(e)});
  await ref.set(
    {...extra, [f.status]: "FAILED", [f.error]: e instanceof Permanent ? e.message : plainHlMessage(e), [f.attempts]: FieldValue.increment(1), [f.last]: FieldValue.serverTimestamp()},
    {merge: true},
  );
  if (!permanent && fromTrigger && prior < TRIGGER_RETRIES && platformRedelivers()) throw e;
  return "failed";
}

const pct = (bp: number) => `${(bp / 100).toLocaleString("en-IN", {maximumFractionDigits: 2})}%`;

/**
 * One HL tax line per GST leg — CGST, SGST, IGST — summed over every rate (HL takes at
 * most 4 lines). The rate is shown only when the whole invoice has one rate.
 */
async function taxLinesFor(totals: SaleTotals, account: ReturnType<typeof accountCache>): Promise<HlSaleTaxLine[]> {
  const rows: RateRow[] = totals.byRate;
  const one = rows.length === 1 ? rows[0].gstRateBp : null;
  const legs = [
    {label: "CGST", amount: totals.cgstPaise, rateBp: one === null ? 0 : one / 2, acct: SALE_ACCOUNTS.outputCgst.name},
    {label: "SGST", amount: totals.sgstPaise, rateBp: one === null ? 0 : one / 2, acct: SALE_ACCOUNTS.outputSgst.name},
    {label: "IGST", amount: totals.igstPaise, rateBp: one ?? 0, acct: SALE_ACCOUNTS.outputIgst.name},
  ];
  const out: HlSaleTaxLine[] = [];
  for (const l of legs) {
    if (l.amount <= 0) continue;
    out.push({label: l.rateBp ? `${l.label} ${pct(l.rateBp)}` : l.label, rateBp: l.rateBp, accountId: (await account(l.acct, "LIABILITY", true)).id, amountPaise: l.amount});
  }
  return out;
}

export async function syncSale(db: admin.firestore.Firestore, hl: HlClient, saleId: string, opts: {fromTrigger?: boolean} = {}): Promise<SyncOutcome> {
  if (hl.mode === "off") return "skipped";
  const ref = db.collection(SALES).doc(saleId);
  const s = (await ref.get()).data();
  if (!s || s.deleted === true || s.syncStatus === "SYNCED") return "skipped";
  const prior = Number(s.syncAttempts ?? 0);
  const progressRef = db.collection(SALE_SYNC).doc(saleId);
  const actorRef = String(s.createdBy?.uid ?? "system");

  try {
    // The sale's own company (the main-business company for its date; missing = main).
    const other = isMainCompany(s.companyId) ? null : String(s.companyId);
    const books = await booksFor(db, hl, s.companyId).catch((e) => {
      throw new Permanent(e instanceof Error ? e.message : String(e));
    });
    // Resolve everything before posting anything.
    const c = (await db.collection(ENTITIES).doc(String(s.customer.entityId)).get()).data();
    if (!c || c.deleted === true) throw new Permanent(`${s.customer.name} no longer exists.`);
    let customerId: string;
    if (other) {
      customerId = (await companyCustomer(db, books, other, String(s.customer.entityId), c)).customerId;
    } else {
      if (c.syncStatus !== "SYNCED" || !c.hlCustomerId) throw new Waiting(`${s.customer.name} isn't in the books yet`);
      customerId = String(c.hlCustomerId);
    }
    const payments = (s.payments ?? []) as {registerId: string; kind: "CASH" | "BANK"; name: string; amountPaise: number}[];
    const regs = await Promise.all(payments.map((p) => db.collection(REGISTERS).doc(p.registerId).get()));
    const regAccounts: string[] = [];
    for (let i = 0; i < regs.length; i++) {
      const d = regs[i].data();
      if (!d || d.deleted === true) throw new Permanent(`${payments[i].name} no longer exists.`);
      if (other) {
        regAccounts.push((await companyAccount(db, books, other, regs[i].id, "ASSET", registerAccountName(d.kind, String(d.name), regs[i].id))) as string);
        continue;
      }
      if (!d.hlAccountId) throw new Waiting(`${d.name} isn't in the books yet`);
      regAccounts.push(String(d.hlAccountId));
    }
    const account = accountCache(books);
    const totals = s.totals as SaleTotals;
    const revenue = (await account(SALE_ACCOUNTS.revenue.name, "INCOME")).id;
    const taxLines = await taxLinesFor(totals, account);

    const progress = (await progressRef.get()).data() ?? {};
    let hlSaleTxnId: string | undefined = progress.hlSaleTxnId;
    let hlInvoiceId: string | undefined = progress.hlInvoiceId;
    if (!hlSaleTxnId || !hlInvoiceId) {
      const r = await books.postSale({
        customerId,
        amountPaise: totals.taxablePaise + totals.roundOffPaise,
        taxLines,
        revenueAccountId: revenue,
        description: `Sale ${s.invoiceNo}`,
        date: s.invoiceDate,
        sourceId: saleSourceIds.sale(saleId),
        actorRef,
        invoiceNumber: s.invoiceNo,
      });
      hlSaleTxnId = r.txnId;
      hlInvoiceId = r.invoiceId;
      await progressRef.set({hlSaleTxnId, hlInvoiceId, at: FieldValue.serverTimestamp()}, {merge: true});
    }

    const paymentTxns: string[] = Array.isArray(progress.paymentTxns) ? [...progress.paymentTxns] : [];
    for (let i = 0; i < payments.length; i++) {
      if (paymentTxns[i]) continue;
      const r = await books.postPayment({
        customerId,
        amountPaise: payments[i].amountPaise,
        method: payments[i].kind,
        paymentAccountId: regAccounts[i],
        date: s.invoiceDate,
        sourceId: saleSourceIds.payment(saleId, i),
        actorRef,
        description: `Payment received with ${s.invoiceNo}`,
        // Invoice already cancelled in the books (a payment retried after the cancel) → HL refuses a
        // payment against it, so the money received is recorded for the customer without the link.
        invoiceId: s.status === "CANCELLED" && s.cancelSyncStatus === "SYNCED" ? null : hlInvoiceId,
      });
      paymentTxns[i] = r.txnId;
      await progressRef.set({paymentTxns}, {merge: true});
    }

    await db.runTransaction(async (tx) => {
      const latest = (await tx.get(ref)).data();
      if (!latest) return;
      tx.set(
        ref,
        {
          syncStatus: "SYNCED",
          hlInvoiceId,
          hlSaleTxnId,
          payments: payments.map((p, i) => ({...p, hlTxnId: paymentTxns[i] ?? null})),
          // HL's ledger rows carry only a txn id — these let a statement row find its sale.
          paymentTxnIds: paymentTxns.filter(Boolean),
          hlSyncError: null,
          syncAttempts: 0,
          lastSyncAttemptAt: FieldValue.serverTimestamp(),
          // Cancelled while it was being posted (or before) → now cancel it in the books too.
          ...(latest.status === "CANCELLED" && latest.cancelSyncStatus !== "SYNCED" ? {cancelSyncStatus: "PENDING", cancelSyncError: null, cancelSyncAttempts: 0} : {}),
        },
        {merge: true},
      );
    });
    return "synced";
  } catch (e) {
    if (e instanceof Waiting) {
      logger.info("Sale waiting for a dependency", {saleId, why: e.message});
      return "skipped"; // left PENDING, untouched
    }
    // The invoice itself may already be in the books (a payment failed after it): say so on the doc,
    // so the sale view and statements know, and a cancellation cancels it there.
    const done = (await progressRef.get().catch(() => null))?.data();
    let invoiceInBooks: Record<string, unknown> = {};
    if (done?.hlSaleTxnId && done.hlInvoiceId) {
      invoiceInBooks = {hlSaleTxnId: done.hlSaleTxnId, hlInvoiceId: done.hlInvoiceId};
      // Cancelled before the invoice went in (so the cancel didn't ask for one in the books) → ask now.
      const latest = (await ref.get().catch(() => null))?.data();
      if (latest?.status === "CANCELLED" && !latest.cancelSyncStatus) invoiceInBooks = {...invoiceInBooks, cancelSyncStatus: "PENDING", cancelSyncError: null, cancelSyncAttempts: 0};
    }
    return fail(ref, MAIN, e, prior, opts.fromTrigger === true, invoiceInBooks);
  }
}

/** Cancels a sale's invoice in the books — once (HL's cancel isn't idempotent). */
export async function cancelSaleInBooks(db: admin.firestore.Firestore, hl: HlClient, saleId: string, opts: {fromTrigger?: boolean} = {}): Promise<SyncOutcome> {
  if (hl.mode === "off") return "skipped";
  const ref = db.collection(SALES).doc(saleId);
  const s = (await ref.get()).data();
  if (!s || s.deleted === true || s.status !== "CANCELLED") return "skipped";
  if (s.cancelSyncStatus !== "PENDING" && s.cancelSyncStatus !== "FAILED") return "skipped";
  // Keyed on the invoice's OWN posting being in the books — not the whole sync (a payment may have
  // failed after the invoice went in). Not posted at all yet → the sale's own posting sets this up after.
  const progress = (await db.collection(SALE_SYNC).doc(saleId).get()).data() ?? {};
  const invoiceId = s.hlInvoiceId ? String(s.hlInvoiceId) : progress.hlSaleTxnId && progress.hlInvoiceId ? String(progress.hlInvoiceId) : null;
  if (!invoiceId) return "skipped";
  const prior = Number(s.cancelSyncAttempts ?? 0);
  try {
    const books = await booksFor(db, hl, s.companyId);
    const inv = await books.getInvoice(invoiceId);
    const day = String(s.cancel?.day ?? s.invoiceDate);
    const date = day < s.invoiceDate ? s.invoiceDate : day;
    if (inv.status !== "CANCELLED") {
      await books.cancelInvoice(invoiceId, {reason: String(s.cancel?.reason ?? "Cancelled"), date});
    }
    // Changed (cancel + new number, 22 Dec 2026): what was received on it is given back here and
    // received again on the new invoice — same cash / bank account, so the money doesn't move.
    const refunds = (Array.isArray(s.refunds) ? s.refunds : []) as {registerId: string; kind: "CASH" | "BANK"; name: string; amountPaise: number; hlTxnId?: string | null}[];
    if (refunds.length) {
      const other = isMainCompany(s.companyId) ? null : String(s.companyId);
      const done = ((await db.collection(SALE_SYNC).doc(saleId).get()).data()?.refundTxns ?? []) as (string | null | true)[];
      for (let i = 0; i < refunds.length; i++) {
        if (done[i]) continue;
        const reg = await db.collection(REGISTERS).doc(refunds[i].registerId).get();
        const d = reg.data();
        if (!d || d.deleted === true) throw new Permanent(`${refunds[i].name} no longer exists.`);
        const account = other ? ((await companyAccount(db, books, other, reg.id, "ASSET", registerAccountName(d.kind, String(d.name), reg.id))) as string) : d.hlAccountId ? String(d.hlAccountId) : null;
        if (!account) throw new Permanent(`${d.name} isn't in the books yet.`);
        const r = await books.refundInvoice({
          invoiceId,
          amountPaise: refunds[i].amountPaise,
          reason: `${s.invoiceNo} changed${s.cancel?.replacedBy?.invoiceNo ? ` — moved to ${s.cancel.replacedBy.invoiceNo}` : ""}`,
          paymentAccountId: account,
          method: refunds[i].kind,
          date,
          sourceId: saleSourceIds.refund(saleId, i),
          actorRef: String(s.cancel?.by?.uid ?? "system"),
        });
        done[i] = r.txnId ?? true;
        await db.collection(SALE_SYNC).doc(saleId).set({refundTxns: done}, {merge: true});
      }
      await ref.set({refunds: refunds.map((x, i) => ({...x, hlTxnId: typeof done[i] === "string" ? done[i] : null}))}, {merge: true});
    }
    await ref.set({cancelSyncStatus: "SYNCED", cancelSyncError: null, cancelSyncAttempts: 0, lastCancelAttemptAt: FieldValue.serverTimestamp()}, {merge: true});
    return "synced";
  } catch (e) {
    return fail(ref, CANCEL, e, prior, opts.fromTrigger === true);
  }
}
