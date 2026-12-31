import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError, type CallableRequest} from "firebase-functions/v2/https";

import {requireRole} from "../auth/requireRole";
import {requireRight} from "../auth/rights";
import {ENTITIES, formatRupees, hlAmountToPaise} from "../entities/entityModel";
import {getHlClient, HL_SECRETS} from "../ledger/getHlClient";
import {MAIN_COMPANY_ID, MAIN_LINE} from "../companies/companyModel";
import {assertOpenDay, booksFor, companyAccount, companyCustomer, isMainCompany, loadCompany, routeToCompany, type CompanyDoc} from "../companies/companyStore";
import {companySideId, registerAccountName} from "./hlAccounts";
import {plainHlMessage} from "../ledger/hlClient";
import {SALES} from "../sales/saleModel";
import {PURCHASES} from "../purchases/purchaseModel";
import {requestId as parseRequestId} from "../stock/stockModel";
import {indiaToday, onceInTx, text} from "./common";
import {
  EXPENSE_CATEGORIES,
  MONEY_ENTRIES,
  MONEY_ERROR_TEXT,
  REGISTERS,
  bad,
  OTHER_EXPENSE_NOTE_TEXT,
  canReverse,
  correctionFor,
  expenseNeedsNote,
  moneyEntryError,
  paidLaterSum,
  type ExpenseGst,
  type MoneyAccountRef,
  type MoneyEntryInput,
} from "./moneyModel";

/**
 * Money in & out (Admin + Accounts; corrections Admin only). Every entry is written
 * PENDING; onMoneyEntryWritten posts it to Humble Ledger. Nothing here stores a balance,
 * and nothing is ever edited or deleted — reverseMoneyEntry writes the mirror.
 * The same rules as the app's form (moneyEntryError, mirrored from @technofluid/core).
 */

type Caller = {uid: string; name: string; role: string};

/** Reads a side as sent, then checks it against our records and takes the name from them. */
async function resolveRef(db: admin.firestore.Firestore, raw: unknown, label: string): Promise<MoneyAccountRef> {
  const r = (raw ?? {}) as Record<string, unknown>;
  const id = (k: string) => (typeof r[k] === "string" && (r[k] as string).trim() ? (r[k] as string).trim() : bad(`${label}: which one?`));
  switch (r.kind) {
  case "ADJUSTMENT":
    return {kind: "ADJUSTMENT"};
  case "PARTY": {
    const entityId = id("entityId");
    const d = (await db.collection(ENTITIES).doc(entityId).get()).data();
    if (!d || d.deleted === true) throw new HttpsError("not-found", `${label}: that customer / supplier doesn't exist.`);
    if (d.isActive === false) bad(`${label}: ${d.name} is archived.`);
    return {kind: "PARTY", entityId, name: String(d.name)};
  }
  case "CASH":
  case "BANK": {
    const registerId = id("registerId");
    const d = (await db.collection(REGISTERS).doc(registerId).get()).data();
    if (!d || d.deleted === true) throw new HttpsError("not-found", `${label}: that cash / bank account doesn't exist.`);
    if (d.isActive === false) bad(`${label}: ${d.name} is archived.`);
    if (d.kind !== r.kind) bad(`${label}: ${d.name} is a ${String(d.kind).toLowerCase()} account.`);
    return {kind: d.kind, registerId, name: String(d.name)};
  }
  case "EXPENSE": {
    const categoryId = id("categoryId");
    const d = (await db.collection(EXPENSE_CATEGORIES).doc(categoryId).get()).data();
    if (!d || d.deleted === true) throw new HttpsError("not-found", `${label}: that expense category doesn't exist.`);
    if (d.isActive === false) bad(`${label}: ${d.name} is archived.`);
    return {kind: "EXPENSE", categoryId, name: String(d.name)};
  }
  default:
    return bad(`${label}: unknown kind.`);
  }
}

export const sideId = (r: MoneyAccountRef) =>
  r.kind === "PARTY" ? r.entityId : r.kind === "EXPENSE" ? r.categoryId : r.kind === "ADJUSTMENT" ? "ADJUSTMENT" : r.kind === "COMPANY" ? companySideId(r.line) : r.registerId;

/**
 * The company an entry goes to (companies: Admin picks one; Accounts always works in the
 * main company), routed by its date within that company's line, and the check that its
 * cash / bank accounts belong to that line.
 */
async function companyFor(db: admin.firestore.Firestore, caller: Caller, raw: unknown, input: MoneyEntryInput): Promise<CompanyDoc> {
  const asked = typeof raw === "string" && raw.trim() ? raw.trim() : MAIN_COMPANY_ID;
  // Accounts works in the main business (any of its financial years); a person's books are Admin's.
  if (caller.role !== "admin" && (await loadCompany(db, asked)).line !== MAIN_LINE) throw new HttpsError("permission-denied", "Only an Admin can work in another company.");
  const company = await routeToCompany(db, asked, input.businessDay);
  for (const side of [input.from, input.to]) {
    if (side.kind !== "CASH" && side.kind !== "BANK") continue;
    const r = (await db.collection(REGISTERS).doc(side.registerId).get()).data();
    if ((r?.line ?? MAIN_LINE) !== company.line) bad(`${side.name} belongs to another company's books.`);
  }
  return company;
}

function check(input: MoneyEntryInput) {
  const code = moneyEntryError(input, indiaToday());
  if (code) bad(MONEY_ERROR_TEXT[code], code);
}

function entryDoc(input: MoneyEntryInput, caller: Caller, extra: Record<string, unknown> = {}) {
  const now = FieldValue.serverTimestamp();
  return {
    from: input.from,
    to: input.to,
    sideIds: [sideId(input.from), sideId(input.to)],
    amountPaise: input.amountPaise,
    businessDay: input.businessDay,
    note: input.note?.trim() || null,
    isCorrection: input.isCorrection,
    gst: input.gst ?? null,
    reversesEntryId: null,
    reversedByEntryId: null,
    syncStatus: "PENDING",
    hlTxnId: null,
    hlLegs: null,
    hlSyncError: null,
    syncAttempts: 0,
    deleted: false,
    createdBy: {uid: caller.uid, name: caller.name},
    createdAt: now,
    updatedAt: now,
    ...extra,
  };
}

const noteOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Money received, money paid, a transfer, a balance move — or (Admin) a correction. */
export const recordMoneyEntry = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "money");
  const data = request.data ?? {};
  const reqId = parseRequestId(data.requestId);
  const isCorrection = data.isCorrection === true;
  if (isCorrection && caller.role !== "admin") throw new HttpsError("permission-denied", "Only an Admin can record a correction.");
  const db = admin.firestore();
  const [from, to] = await Promise.all([resolveRef(db, data.from, "From"), resolveRef(db, data.to, "To")]);
  if (from.kind === "EXPENSE" || to.kind === "EXPENSE") bad("Record expenses with the expense form.");
  const input: MoneyEntryInput = {from, to, amountPaise: data.amountPaise, businessDay: String(data.businessDay ?? ""), note: noteOf(data.note), isCorrection};
  check(input);
  const company = await companyFor(db, caller, data.companyId, input);
  const saleId = typeof data.saleId === "string" && data.saleId.trim() ? data.saleId.trim() : null;
  const purchaseId = typeof data.purchaseId === "string" && data.purchaseId.trim() ? data.purchaseId.trim() : null;
  if (saleId && purchaseId) bad("A payment is for an invoice or a purchase, not both.");
  if ((saleId || purchaseId) && company.line !== MAIN_LINE) bad("Invoices and purchases belong to the main business. This company keeps money only.");
  return onceInTx(db, reqId, "recordMoneyEntry", async (tx) => {
    // The invoice / bill and the payments already linked are read INSIDE the transaction, so two
    // payments at once can't both fit the same "still due", and a payment can't race a cancel.
    const link = saleId ? await saleLink(tx, db, saleId, input) : null;
    const bill = purchaseId ? await purchaseLink(tx, db, purchaseId, input) : null;
    const ref = db.collection(MONEY_ENTRIES).doc();
    const doc = entryDoc(input, caller, {companyId: company.id, line: company.line, ...(link ? {saleId: link.saleId, invoiceNo: link.invoiceNo} : bill ? {purchaseId: bill.purchaseId, purchaseRef: bill.purchaseRef} : {})});
    if (link) doc.sideIds = [...doc.sideIds, link.saleId];
    if (bill) doc.sideIds = [...doc.sideIds, bill.purchaseId];
    tx.create(ref, doc);
    return {entryId: ref.id};
  });
});

/**
 * Money received against one invoice: the customer must be the invoice's, the invoice
 * not cancelled, and the amount no more than what's still due on it — paid at billing
 * plus the payments already linked (a reversed one only stops counting once its
 * reversal is in the books). HL then marks the invoice part-paid / paid.
 */
async function saleLink(tx: admin.firestore.Transaction, db: admin.firestore.Firestore, saleId: string, input: MoneyEntryInput) {
  if (input.from.kind !== "PARTY" || (input.to.kind !== "CASH" && input.to.kind !== "BANK")) bad("Only money received from the customer can be linked to an invoice.");
  const sale = (await tx.get(db.collection(SALES).doc(saleId))).data();
  if (!sale || sale.deleted === true) throw new HttpsError("not-found", "That invoice doesn't exist.");
  if (sale.customer?.entityId !== input.from.entityId) bad(`${sale.invoiceNo} is ${sale.customer?.name}'s invoice, not ${input.from.name}'s.`);
  if (sale.status === "CANCELLED") bad(`${sale.invoiceNo} is cancelled. Record it as money received without an invoice.`);
  const paidLater = await paidLaterOn(tx, db, "saleId", saleId);
  const due = Number(sale.totals?.grandTotalPaise ?? 0) - Number(sale.paidAtBillingPaise ?? 0) - paidLater;
  if (input.amountPaise > due) {
    bad(due <= 0 ? `${sale.invoiceNo} is already paid in full.` : `That's more than what's still due on ${sale.invoiceNo} (${formatRupees(due)}). Record the extra separately.`, "MORE_THAN_DUE");
  }
  return {saleId, invoiceNo: String(sale.invoiceNo)};
}

/**
 * Money paid against one supplier's bill: the supplier must be the bill's, the bill not
 * cancelled, and the amount no more than what's still due on it — paid with the bill
 * plus the payments already linked (a reversed one only stops counting once its
 * reversal is in the books). HL has no bill link for payouts: paid status is ours.
 */
async function purchaseLink(tx: admin.firestore.Transaction, db: admin.firestore.Firestore, purchaseId: string, input: MoneyEntryInput) {
  if ((input.from.kind !== "CASH" && input.from.kind !== "BANK") || input.to.kind !== "PARTY") bad("Only money paid to the supplier can be linked to a purchase.");
  const p = (await tx.get(db.collection(PURCHASES).doc(purchaseId))).data();
  if (!p || p.deleted === true) throw new HttpsError("not-found", "That purchase doesn't exist.");
  if (p.supplier?.entityId !== input.to.entityId) bad(`${p.ref} is ${p.supplier?.name}'s bill, not ${input.to.name}'s.`);
  if (p.status === "CANCELLED") bad(`${p.ref} is cancelled. Record it as money paid without a purchase.`);
  const due = Number(p.billTotalPaise ?? 0) - Number(p.paidAtPurchasePaise ?? 0) - (await paidLaterOn(tx, db, "purchaseId", purchaseId));
  if (input.amountPaise > due) {
    bad(due <= 0 ? `${p.ref} is already paid in full.` : `That's more than what's still due on ${p.ref} (${formatRupees(due)}). Record the extra separately.`, "MORE_THAN_DUE");
  }
  return {purchaseId, purchaseRef: String(p.ref)};
}

/** Money linked to one invoice / bill after it was saved — a reversed entry stops counting once its reversal is in the books. */
async function paidLaterOn(tx: admin.firestore.Transaction, db: admin.firestore.Firestore, field: "saleId" | "purchaseId", id: string): Promise<number> {
  const linked = await tx.get(db.collection(MONEY_ENTRIES).where(field, "==", id));
  const mirrors = linked.docs.map((d) => d.data().reversedByEntryId).filter((x): x is string => typeof x === "string");
  const mirrorStatus = new Map<string, string>();
  if (mirrors.length) for (const m of await tx.getAll(...mirrors.map((x) => db.collection(MONEY_ENTRIES).doc(x)))) mirrorStatus.set(m.id, String(m.data()?.syncStatus ?? ""));
  return paidLaterSum(linked.docs.map((d) => d.data()), (id) => mirrorStatus.get(id));
}

/** An expense paid from cash or a bank, with its GST bill when there is one. */
export const recordExpense = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "money");
  const data = request.data ?? {};
  const reqId = parseRequestId(data.requestId);
  const db = admin.firestore();
  const from = await resolveRef(db, {kind: data.registerKind, registerId: data.registerId}, "Paid from");
  const to = await resolveRef(db, {kind: "EXPENSE", categoryId: data.categoryId}, "Category");
  if (to.kind === "EXPENSE" && expenseNeedsNote(to.name) && !noteOf(data.note)) bad(OTHER_EXPENSE_NOTE_TEXT);

  let gst: ExpenseGst | null = null;
  if (data.gst) {
    const g = data.gst as Record<string, unknown>;
    const s = (g.supplier ?? {}) as Record<string, unknown>;
    let supplier = {entityId: null as string | null, name: text(s.name, "Supplier name", 120, false), gstin: String(s.gstin ?? "").trim().toUpperCase(), stateCode: String(s.stateCode ?? "")};
    if (typeof s.entityId === "string" && s.entityId.trim()) {
      // A known supplier: its GSTIN and state come from OUR record, never the form.
      const e = (await db.collection(ENTITIES).doc(s.entityId.trim()).get()).data();
      if (!e || e.deleted === true) throw new HttpsError("not-found", "That supplier doesn't exist.");
      if (!e.gstin) bad(`${e.name} has no GSTIN on record. Add it there, or type the supplier's details.`);
      supplier = {entityId: s.entityId.trim(), name: String(e.name), gstin: String(e.gstin), stateCode: String(e.address?.stateCode ?? String(e.gstin).slice(0, 2))};
    }
    if (!supplier.name) bad("Give the supplier's name.");
    const int = (v: unknown) => (typeof v === "number" ? v : NaN);
    gst = {
      supplier,
      billNo: text(g.billNo, "Bill number", 40),
      billDate: text(g.billDate, "Bill date", 10),
      rateBp: int(g.rateBp),
      taxablePaise: int(g.taxablePaise),
      cgstPaise: int(g.cgstPaise),
      sgstPaise: int(g.sgstPaise),
      igstPaise: int(g.igstPaise),
    };
  }
  const input: MoneyEntryInput = {from, to, amountPaise: data.amountPaise, businessDay: String(data.businessDay ?? ""), note: noteOf(data.note), isCorrection: false, gst};
  check(input);
  const company = await companyFor(db, caller, data.companyId, input);
  return onceInTx(db, reqId, "recordExpense", async (tx) => {
    const ref = db.collection(MONEY_ENTRIES).doc();
    tx.create(ref, entryDoc(input, caller, {companyId: company.id, line: company.line}));
    return {entryId: ref.id};
  });
});

/**
 * Admin: "this balance should be ₹X". Reads the current balance FROM THE BOOKS here,
 * works out the correction (correctionFor) and records it — or says it's already right.
 * Refused while earlier entries for that account are still being saved to the books
 * (never correct against a stale balance — Aromex #173).
 */
export const correctBalance = onCall({region: "us-central1", secrets: HL_SECRETS}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const data = request.data ?? {};
  const reqId = parseRequestId(data.requestId);
  const wanted = data.wantedPaise;
  if (typeof wanted !== "number" || !Number.isInteger(wanted) || Math.abs(wanted) > 1e13) bad("Give the balance it should be, in paise.");
  const reason = text(data.reason, "Reason", 500);
  const db = admin.firestore();
  const target = await resolveRef(db, data.target, "Account");
  if (target.kind !== "PARTY" && target.kind !== "CASH" && target.kind !== "BANK") bad("A correction is for a customer / supplier or a cash / bank account.");

  const businessDay = typeof data.businessDay === "string" ? data.businessDay : indiaToday();
  const company = await companyFor(db, caller, data.companyId, {from: target, to: {kind: "ADJUSTMENT"}, amountPaise: 1, businessDay, note: reason, isCorrection: true});
  const waiting = await db.collection(MONEY_ENTRIES).where("sideIds", "array-contains", sideId(target)).where("syncStatus", "in", ["PENDING", "FAILED"]).limit(1).get();
  if (!waiting.empty) throw new HttpsError("failed-precondition", "Earlier entries for this account are still being saved to the books. Try again once they show as saved.");

  let current: number;
  try {
    const hl = getHlClient();
    if (!isMainCompany(company.id)) {
      // Another company: the same party / register, found in THAT company's books.
      const books = await booksFor(db, hl, company.id);
      if (target.kind === "PARTY") {
        const e = (await db.collection(ENTITIES).doc(target.entityId).get()).data() ?? {};
        const c = await books.getCustomer((await companyCustomer(db, books, company.id, target.entityId, e)).customerId);
        current = hlAmountToPaise(String(c.balance ?? c.outstanding ?? "0"));
      } else {
        const accountId = await companyAccount(db, books, company.id, target.registerId, "ASSET", registerAccountName(target.kind, target.name, target.registerId));
        const sheet = await books.getBalanceSheet(indiaToday());
        current = hlAmountToPaise(String(sheet[String(accountId)] ?? "0"));
      }
    } else if (target.kind === "PARTY") {
      const e = (await db.collection(ENTITIES).doc(target.entityId).get()).data();
      if (!e?.hlCustomerId || e.syncStatus !== "SYNCED") throw new HttpsError("failed-precondition", `${target.name} isn't saved to the books yet.`);
      const c = await hl.getCustomer(String(e.hlCustomerId));
      current = hlAmountToPaise(String(c.balance ?? c.outstanding ?? "0"));
    } else {
      const r = (await db.collection(REGISTERS).doc(target.registerId).get()).data();
      if (!r?.hlAccountId) throw new HttpsError("failed-precondition", `${target.name} isn't saved to the books yet.`);
      const sheet = await hl.getBalanceSheet(indiaToday());
      current = hlAmountToPaise(String(sheet[String(r.hlAccountId)] ?? "0"));
    }
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError("unavailable", plainHlMessage(e));
  }

  const draft = correctionFor(target, current, wanted);
  if (!draft) return {noChange: true, currentPaise: current};
  const input: MoneyEntryInput = {...draft, businessDay, note: reason};
  check(input);
  return onceInTx(db, reqId, "correctBalance", async (tx) => {
    const ref = db.collection(MONEY_ENTRIES).doc();
    tx.create(ref, entryDoc(input, caller, {companyId: company.id, line: company.line, correctedFromPaise: current, correctedToPaise: wanted}));
    return {entryId: ref.id, noChange: false, currentPaise: current};
  });
});

/**
 * Reverse an entry: ONE transaction re-reads the original, checks it can be reversed,
 * writes the mirror (sides swapped, same amount and GST legs, "Reversal: <reason>") and
 * marks the original. No HL call — the mirror is posted like any entry. Reversing a
 * correction is Admin only; a second reverse is refused.
 */
export const reverseMoneyEntry = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "money");
  const data = request.data ?? {};
  const reqId = parseRequestId(data.requestId);
  const entryId = text(data.entryId, "entryId", 80);
  const reason = text(data.reason, "Reason", 400);
  const db = admin.firestore();
  const origRef = db.collection(MONEY_ENTRIES).doc(entryId);
  // The mirror goes to the original's company (it posts the original's own legs, flipped),
  // dated today — refused if that company is archived or today is in its closed year.
  const origCompanyId = String((await origRef.get()).data()?.companyId ?? MAIN_COMPANY_ID);
  const origCompany = await loadCompany(db, origCompanyId);
  if (origCompany.line !== MAIN_LINE && caller.role !== "admin") throw new HttpsError("permission-denied", "Only an Admin can work in another company.");
  if (origCompany.archived) throw new HttpsError("failed-precondition", `${origCompany.name} is archived (read-only). Nothing can be added to it.`, {code: "COMPANY_ARCHIVED"});
  assertOpenDay(origCompany, indiaToday(), "Today");
  // Money between companies: the other half (in the other company) is reversed with it.
  const pairId = (await origRef.get()).data()?.pairEntryId;
  const pairRef = typeof pairId === "string" ? db.collection(MONEY_ENTRIES).doc(pairId) : null;
  const pairCompany = pairRef ? await loadCompany(db, String((await pairRef.get()).data()?.companyId ?? MAIN_COMPANY_ID)) : null;
  if (pairCompany) {
    if (caller.role !== "admin") throw new HttpsError("permission-denied", "Only an Admin can reverse money between companies.");
    if (pairCompany.archived) throw new HttpsError("failed-precondition", `${pairCompany.name} is archived (read-only). The other half can't be reversed.`, {code: "COMPANY_ARCHIVED"});
    assertOpenDay(pairCompany, indiaToday(), "Today");
  }

  return onceInTx(db, reqId, "reverseMoneyEntry", async (tx) => {
    const o = (await tx.get(origRef)).data();
    if (!o || o.deleted === true) throw new HttpsError("not-found", "That entry doesn't exist.");
    if (o.isCorrection && caller.role !== "admin") throw new HttpsError("permission-denied", "Only an Admin can reverse a correction.");
    if (!canReverse({syncStatus: o.syncStatus, reversesEntryId: o.reversesEntryId ?? null, reversedByEntryId: o.reversedByEntryId ?? null})) {
      const why = o.reversedByEntryId ? "It's already been reversed." : o.reversesEntryId ? "A reversal can't itself be reversed." : "It isn't saved to the books yet.";
      throw new HttpsError("failed-precondition", why);
    }
    const mirrorRef = db.collection(MONEY_ENTRIES).doc();
    const pairMirrorRef = pairRef ? db.collection(MONEY_ENTRIES).doc() : null;
    const p = pairRef ? (await tx.get(pairRef)).data() : null;
    if (pairRef && (!p || !canReverse({syncStatus: p.syncStatus, reversesEntryId: p.reversesEntryId ?? null, reversedByEntryId: p.reversedByEntryId ?? null}))) {
      throw new HttpsError("failed-precondition", p?.reversedByEntryId ? "The other company's half is already reversed." : "The other company's half isn't saved to the books yet.");
    }
    const mirror: MoneyEntryInput = {from: o.to, to: o.from, amountPaise: o.amountPaise, businessDay: indiaToday(), note: `Reversal: ${reason}`, isCorrection: o.isCorrection === true, gst: o.gst ?? null};
    const pairLink = pairMirrorRef ? {transferId: o.transferId ?? null, pairEntryId: pairMirrorRef.id} : {};
    tx.create(mirrorRef, entryDoc(mirror, caller, {companyId: origCompanyId, line: origCompany.line, reversesEntryId: entryId, ...pairLink}));
    tx.update(origRef, {reversedByEntryId: mirrorRef.id, updatedAt: FieldValue.serverTimestamp()});
    if (pairRef && pairMirrorRef && p && pairCompany) {
      const pm: MoneyEntryInput = {from: p.to, to: p.from, amountPaise: p.amountPaise, businessDay: indiaToday(), note: `Reversal: ${reason}`, isCorrection: false, gst: null};
      tx.create(pairMirrorRef, entryDoc(pm, caller, {companyId: pairCompany.id, line: pairCompany.line, reversesEntryId: pairRef.id, transferId: o.transferId ?? null, pairEntryId: mirrorRef.id}));
      tx.update(pairRef, {reversedByEntryId: pairMirrorRef.id, updatedAt: FieldValue.serverTimestamp()});
    }
    return {entryId: mirrorRef.id, reversesEntryId: entryId};
  });
});

/** "Retry" on an entry that couldn't be saved to the books: back to PENDING. */
/** Called by retrySync (kind decides which); the four retry functions were merged (30 Dec 2026). */
export async function retryMoneyEntry(request: CallableRequest) {
  await requireRight(request, "money");
  const entryId = text(request.data?.entryId, "entryId", 80);
  const db = admin.firestore();
  const ref = db.collection(MONEY_ENTRIES).doc(entryId);
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data();
    if (!d || d.deleted === true) throw new HttpsError("not-found", "That entry doesn't exist.");
    if (d.syncStatus === "SYNCED") return {entryId, syncStatus: "SYNCED"};
    tx.update(ref, {syncStatus: "PENDING", syncAttempts: 0, hlSyncError: null, updatedAt: FieldValue.serverTimestamp()});
    return {entryId, syncStatus: "PENDING"};
  });
}

/**
 * Money between companies (Admin): cash / bank of one company into cash / bank of
 * another, entered ONCE and written as TWO linked entries — one in each company's books,
 * each against its "Account with <other company>" (Tally posts it in both companies the
 * same way). Each half is routed by its date within its own company's line. Reversing
 * either half reverses both.
 */
export const recordCompanyTransfer = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const data = request.data ?? {};
  const reqId = parseRequestId(data.requestId);
  const amountPaise = data.amountPaise;
  if (typeof amountPaise !== "number" || !Number.isInteger(amountPaise) || amountPaise <= 0 || amountPaise > 1e13) bad("Enter an amount above ₹0.");
  const businessDay = String(data.businessDay ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDay)) bad("Pick the date.");
  if (businessDay > indiaToday()) bad("The date can't be in the future.");
  const note = noteOf(data.note);
  if (note && note.length > 500) bad("The note must be 500 characters or fewer.");
  const db = admin.firestore();
  const side = (raw: unknown, label: string) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const companyId = typeof r.companyId === "string" && r.companyId.trim() ? r.companyId.trim() : MAIN_COMPANY_ID;
    const registerId = typeof r.registerId === "string" && r.registerId.trim() ? r.registerId.trim() : bad(`${label}: which cash or bank account?`);
    return {companyId, registerId};
  };
  const fromIn = side(data.from, "From");
  const toIn = side(data.to, "To");
  const fromCo = await routeToCompany(db, fromIn.companyId, businessDay);
  const toCo = await routeToCompany(db, toIn.companyId, businessDay);
  if (fromCo.line === toCo.line) bad("Both accounts are in the same company's books. Use a transfer between its own cash & bank instead.");

  const register = async (id: string, line: string, label: string): Promise<Extract<MoneyAccountRef, {kind: "CASH" | "BANK"}>> => {
    const r = (await db.collection(REGISTERS).doc(id).get()).data();
    if (!r || r.deleted === true) throw new HttpsError("not-found", `${label}: that cash / bank account doesn't exist.`);
    if (r.isActive === false) bad(`${label}: ${r.name} is archived.`);
    if ((r.line ?? MAIN_LINE) !== line) bad(`${label}: ${r.name} belongs to another company's books.`);
    return {kind: r.kind === "BANK" ? "BANK" : "CASH", registerId: id, name: String(r.name)};
  };
  const fromReg = await register(fromIn.registerId, fromCo.line, "From");
  const toReg = await register(toIn.registerId, toCo.line, "To");
  const asSide = (c: CompanyDoc): MoneyAccountRef => ({kind: "COMPANY", companyId: c.id, line: c.line, name: c.name || "Main company"});

  return onceInTx(db, reqId, "recordCompanyTransfer", async (tx) => {
    const outRef = db.collection(MONEY_ENTRIES).doc();
    const inRef = db.collection(MONEY_ENTRIES).doc();
    const base = {amountPaise, businessDay, note, isCorrection: false};
    tx.create(outRef, entryDoc({...base, from: fromReg, to: asSide(toCo)}, caller, {companyId: fromCo.id, line: fromCo.line, transferId: outRef.id, pairEntryId: inRef.id}));
    tx.create(inRef, entryDoc({...base, from: asSide(fromCo), to: toReg}, caller, {companyId: toCo.id, line: toCo.line, transferId: outRef.id, pairEntryId: outRef.id}));
    return {entryId: outRef.id, pairEntryId: inRef.id, fromCompanyId: fromCo.id, toCompanyId: toCo.id};
  });
});
