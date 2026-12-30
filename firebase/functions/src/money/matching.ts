import * as admin from "firebase-admin";
import {HttpsError} from "firebase-functions/v2/https";
import {onCall} from "../logging/log";

import {requireRight} from "../auth/rights";
import {COMPANIES} from "../companies/companyModel";
import {companyToRead} from "../companies/companyStore";
import {ENTITIES, hlAmountToPaise} from "../entities/entityModel";
import {getHlClient, HL_SECRETS} from "../ledger/getHlClient";
import {HlError, plainHlMessage, type HlAllocationEvent, type HlClient, type HlCreditSource} from "../ledger/hlClient";
import {PURCHASES} from "../purchases/purchaseModel";
import {SALES} from "../sales/saleModel";
import {indiaToday} from "./common";
import {MONEY_ENTRIES} from "./moneyModel";

/**
 * Matching payments to bills (Sharnya, 30 Dec 2026), on Humble Ledger's bill-wise matching.
 * A payment recorded "on account" stays in the books as is; matching only says which
 * invoices (or, for a supplier, which of their bills) it paid. No ledger entry is posted.
 *
 *  - getOpenItems {entityId, companyId?}: both sides for a party — money in on account and
 *    our open invoices; payouts on account and their open bills — plus each side's history.
 *  - matchPayments {entityId, companyId?, side, txnId, lines[{docId, amountPaise}], requestId, note?}
 *  - unmatchPayment {entityId, companyId?, side, txnId, docId, reason, requestId}
 * Rights: reading needs Money or Reports; matching and undoing need Money.
 */

type Side = "invoices" | "bills";
const REQUEST_RE = /^[A-Za-z0-9_-]{8,64}$/;

const MATCH_ERRORS: Record<string, string> = {
  OVERPAYMENT: "That's more than the bill still owes.",
  EXCEEDS_PAYMENT: "That's more than the payment has left.",
  INSUFFICIENT_CREDIT: "The books show less credit for this party than that. The payment may already have cleared an opening balance or been paid back.",
  ALREADY_ALLOCATED: "That payment is already matched to that bill. Undo the match first to change the amount.",
  NOT_AN_ALLOCATION: "That payment was made against the bill directly, not matched. Reverse the payment instead.",
  INVOICE_REFUNDED: "Money was refunded against that bill, so the match can't be undone.",
  INVOICE_CANCELLED: "That bill is cancelled.",
  BILL_CANCELLED: "That bill is cancelled.",
  NOT_A_PAYMENT: "That isn't a payment to this party.",
};
const fail = (e: unknown): never => {
  if (e instanceof HttpsError) throw e;
  if (e instanceof HlError && e.code && MATCH_ERRORS[e.code]) throw new HttpsError("failed-precondition", MATCH_ERRORS[e.code], {code: e.code});
  throw new HttpsError("unavailable", plainHlMessage(e));
};

/** The party's books and its id there; null when the party isn't in those books yet. */
async function partyIn(db: admin.firestore.Firestore, role: string, raw: unknown, entityIdRaw: unknown) {
  const entityId = typeof entityIdRaw === "string" ? entityIdRaw.trim() : "";
  if (!entityId || entityId.length > 128 || entityId.includes("/")) throw new HttpsError("invalid-argument", "Choose a customer or supplier.");
  const entity = (await db.collection(ENTITIES).doc(entityId).get()).data();
  if (!entity || entity.deleted === true) throw new HttpsError("not-found", "That customer or supplier doesn't exist.");
  const {company, books, isMain} = await companyToRead(db, role, raw, getHlClient());
  let customerId: string | null = null;
  if (isMain) customerId = typeof entity.hlCustomerId === "string" ? entity.hlCustomerId : null;
  else {
    const link = (await db.collection(COMPANIES).doc(company.id).collection("links").doc(entityId).get()).data();
    customerId = typeof link?.hlCustomerId === "string" ? link.hlCustomerId : null;
  }
  return {entityId, entity, company, books, customerId};
}

/** Our own words for each payment: the money entry that made it, when there is one. */
async function paymentLabels(db: admin.firestore.Firestore, txnIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(txnIds)];
  for (let i = 0; i < ids.length; i += 30) {
    const snap = await db.collection(MONEY_ENTRIES).where("hlTxnId", "in", ids.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const e = d.data();
      const note = typeof e.note === "string" && e.note.trim() ? e.note.trim() : null;
      const reg = typeof e.to?.name === "string" && e.to.kind !== "PARTY" ? e.to.name : typeof e.from?.name === "string" && e.from.kind !== "PARTY" ? e.from.name : null;
      out.set(String(e.hlTxnId), [reg, note].filter(Boolean).join(" · ") || "Payment");
    }
  }
  return out;
}

/** Our sale / purchase for each ledger invoice / bill id (for a link and its number). */
async function documentsOf(db: admin.firestore.Firestore, side: Side, hlIds: string[]): Promise<Map<string, {id: string; number: string | null}>> {
  const out = new Map<string, {id: string; number: string | null}>();
  const ids = [...new Set(hlIds)];
  for (let i = 0; i < ids.length; i += 30) {
    const snap = await db.collection(side === "invoices" ? SALES : PURCHASES).where(side === "invoices" ? "hlInvoiceId" : "hlBillId", "in", ids.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const x = d.data();
      out.set(String(side === "invoices" ? x.hlInvoiceId : x.hlBillId), {id: d.id, number: typeof x.invoiceNo === "string" ? x.invoiceNo : typeof x.billNumber === "string" ? x.billNumber : null});
    }
  }
  return out;
}

const KIND_LABEL: Record<string, string> = {PAYMENT: "Payment received", ADVANCE: "Advance", JOURNAL: "Opening credit", PAYOUT: "Payment made", ADVANCE_APPLIED: "Advance"};

async function sideOf(db: admin.firestore.Firestore, books: HlClient, customerId: string, side: Side) {
  const read = side === "invoices" ? await books.getCustomerCredits(customerId) : await books.getPayableCredits(customerId);
  const open = side === "invoices" ? (read as Awaited<ReturnType<HlClient["getCustomerCredits"]>>).openInvoices.map((i) => ({id: i.id, number: i.invoiceNumber, date: i.date, outstanding: i.outstanding})) : (read as Awaited<ReturnType<HlClient["getPayableCredits"]>>).openBills.map((b) => ({id: b.id, number: b.billNumber, date: b.date, outstanding: b.outstanding}));
  let history: HlAllocationEvent[] = [];
  try {
    history = await books.listAllocations(customerId, side);
  } catch {
    history = []; // the history is extra: the lists still work without it
  }
  const sources: HlCreditSource[] = read.sources;
  const labels = await paymentLabels(db, [...sources.map((s) => s.transactionId), ...history.map((h) => h.sourceTransactionId ?? "").filter(Boolean)]);
  const docs = await documentsOf(db, side, [...open.map((o) => o.id), ...history.flatMap((h) => h.lines.map((l) => l.docId))]);
  return {
    availablePaise: hlAmountToPaise(read.availableCredit),
    payments: sources.map((s) => ({
      txnId: s.transactionId,
      date: s.date,
      label: labels.get(s.transactionId) ?? KIND_LABEL[s.postingType] ?? "Money on account",
      amountPaise: hlAmountToPaise(s.amount),
      leftPaise: hlAmountToPaise(s.unallocated),
    })),
    documents: open.map((o) => ({id: o.id, number: docs.get(o.id)?.number ?? o.number, date: o.date, duePaise: hlAmountToPaise(o.outstanding), recordId: docs.get(o.id)?.id ?? null})),
    history: history.slice(0, 50).map((h) => ({
      action: h.action,
      date: h.date,
      txnId: h.sourceTransactionId,
      payment: h.sourceTransactionId ? labels.get(h.sourceTransactionId) ?? null : null,
      lines: h.lines.map((l) => ({docId: l.docId, number: docs.get(l.docId)?.number ?? l.docNumber, amountPaise: hlAmountToPaise(l.amount)})),
      reason: h.reason,
    })),
  };
}

export const getOpenItems = onCall({region: "us-central1", secrets: HL_SECRETS}, async (request) => {
  const caller = await requireRight(request, "money", "reports");
  const db = admin.firestore();
  const {company, books, customerId} = await partyIn(db, caller.role, request.data?.companyId, request.data?.entityId);
  if (!customerId) return {companyId: company.id, inBooks: false, invoices: null, bills: null};
  try {
    const [invoices, bills] = await Promise.all([sideOf(db, books, customerId, "invoices"), sideOf(db, books, customerId, "bills")]);
    return {companyId: company.id, inBooks: true, invoices, bills};
  } catch (e) {
    return fail(e);
  }
});

function sideArg(v: unknown): Side {
  if (v !== "invoices" && v !== "bills") throw new HttpsError("invalid-argument", "Choose invoices or bills.");
  return v;
}
function idArg(v: unknown, what: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 200) throw new HttpsError("invalid-argument", `Choose a ${what}.`);
  return s;
}
function requestArg(v: unknown): string {
  if (typeof v !== "string" || !REQUEST_RE.test(v)) throw new HttpsError("invalid-argument", "Please try again.");
  return v;
}

export const matchPayments = onCall({region: "us-central1", secrets: HL_SECRETS}, async (request) => {
  const caller = await requireRight(request, "money");
  const db = admin.firestore();
  const data = (request.data ?? {}) as Record<string, unknown>;
  const side = sideArg(data.side);
  const txnId = idArg(data.txnId, "payment");
  const requestId = requestArg(data.requestId);
  const raw = Array.isArray(data.lines) ? data.lines : [];
  if (raw.length === 0 || raw.length > 100) throw new HttpsError("invalid-argument", "Enter an amount against at least one bill.");
  const lines = raw.map((x) => {
    const l = (x ?? {}) as Record<string, unknown>;
    const amountPaise = Number(l.amountPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new HttpsError("invalid-argument", "Amounts must be more than zero.");
    return {docId: idArg(l.docId, side === "invoices" ? "invoice" : "bill"), amountPaise};
  });
  if (new Set(lines.map((l) => l.docId)).size !== lines.length) throw new HttpsError("invalid-argument", "Each bill only once, please.");
  const note = typeof data.note === "string" ? data.note.trim().slice(0, 200) : "";
  const {books, customerId} = await partyIn(db, caller.role, data.companyId, data.entityId);
  if (!customerId) throw new HttpsError("failed-precondition", "This party isn't in the books yet.");
  try {
    const common = {customerId, sourceTransactionId: txnId, date: indiaToday(), sourceId: `match_${requestId}`, actorRef: caller.uid, note: note || `Matched by ${caller.name}`};
    const r = side === "invoices" ?
      await books.allocateCustomerCredit({...common, allocations: lines.map((l) => ({invoiceId: l.docId, amountPaise: l.amountPaise}))}) :
      await books.allocateBillCredit({...common, allocations: lines.map((l) => ({billId: l.docId, amountPaise: l.amountPaise}))});
    return {ok: true, idempotent: r.idempotent, matchedPaise: lines.reduce((n, l) => n + l.amountPaise, 0)};
  } catch (e) {
    return fail(e);
  }
});

export const unmatchPayment = onCall({region: "us-central1", secrets: HL_SECRETS}, async (request) => {
  const caller = await requireRight(request, "money");
  const db = admin.firestore();
  const data = (request.data ?? {}) as Record<string, unknown>;
  const side = sideArg(data.side);
  const txnId = idArg(data.txnId, "payment");
  const docId = idArg(data.docId, side === "invoices" ? "invoice" : "bill");
  const requestId = requestArg(data.requestId);
  const reason = typeof data.reason === "string" ? data.reason.trim().slice(0, 250) : "";
  if (reason.length < 3) throw new HttpsError("invalid-argument", "Say why the match is being undone.");
  const {books, customerId} = await partyIn(db, caller.role, data.companyId, data.entityId);
  if (!customerId) throw new HttpsError("failed-precondition", "This party isn't in the books yet.");
  try {
    await books.removeAllocation({customerId, side, sourceTransactionId: txnId, docId, reason: `${reason} (${caller.name})`, date: indiaToday(), sourceId: `unmatch_${requestId}`, actorRef: caller.uid});
    return {ok: true};
  } catch (e) {
    return fail(e);
  }
});
