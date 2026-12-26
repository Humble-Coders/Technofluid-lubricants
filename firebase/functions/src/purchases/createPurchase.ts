import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight, type OfficeCaller} from "../auth/rights";
import {ENTITIES, WALK_IN_ENTITY_ID, formatRupees} from "../entities/entityModel";
import {REGISTERS} from "../money/moneyModel";
import {ITEMS, MOVEMENTS, indiaToday, requestId as parseRequestId} from "../stock/stockModel";
import {StockTally} from "../stock/stockTally";
import {
  PURCHASES,
  PURCHASE_ERROR_TEXT,
  PURCHASE_LINE_ERROR_TEXT,
  PURCHASE_REQUESTS,
  PURCHASE_SERIES,
  SELLER_STATE_CODE,
  bad,
  billNoKey,
  pricePurchase,
  purchaseError,
  purchaseFinancialYear,
  purchaseRef,
  purchaseTotalsError,
  supplierGstState,
  type BaseUnit,
  type PurchaseItem,
  type PurchaseLineInput,
  type PurchasePaymentInput,
} from "./purchaseModel";
import {MAIN_COMPANY_ID, MAIN_LINE} from "../companies/companyModel";
import {chargesTotal, parseCharges} from "../sales/charges";
import {routeToCompany} from "../companies/companyStore";

/**
 * Record a supplier's bill (Admin or Accounts). The bill is re-priced HERE from the
 * lines (the app's figures are only a preview) and must match the supplier's printed
 * total to the paisa, with a round-off of at most ±₹1. In ONE transaction:
 *  - refuses the same supplier's bill number twice (spaces / capitals ignored) while
 *    the first is still active — a cancelled bill may be entered again;
 *  - the next PB/<FY>/0001 reference (our own, for finding the bill);
 *  - the purchase, PENDING for the books;
 *  - stock in: one "Bought" line per bill line, in base units — unless the goods were
 *    already counted in stock (then the bill touches the books only);
 *  - the request record that makes a retry harmless.
 * onPurchaseWritten then posts it (and any payment made with it) to the books.
 *
 * The stock lines carry no money: Stock & Production reads them. Each bill line's unit
 * cost is kept on the purchase (which they can't read), for costing later.
 *
 * Lines filled from a bill photo carry `billText` (the description as printed). The item the
 * person settled on is remembered per supplier in billItemMatches, so the next bill from them
 * fills that item in by itself (Sharnya, 1 Dec 2026).
 */

export const BILL_ITEM_MATCHES = "billItemMatches";
/** "GEL GREASE (RED)" → "gelgreasered": how a printed description is matched (same as the app). */
export const billTextKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 120);

const int = (v: unknown) => (typeof v === "number" ? v : NaN);

function parseLines(raw: unknown): PurchaseLineInput[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((l) => {
    const x = (l ?? {}) as Record<string, unknown>;
    return {itemId: typeof x.itemId === "string" ? x.itemId.trim() : "", qtyMilli: int(x.qtyMilli), taxablePaise: int(x.taxablePaise), gstRateBp: int(x.gstRateBp)};
  });
}

function parsePayments(raw: unknown): PurchasePaymentInput[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) bad("Payments must be a list.");
  return raw.map((p) => {
    const x = (p ?? {}) as Record<string, unknown>;
    return {registerId: typeof x.registerId === "string" ? x.registerId.trim() : "", amountPaise: int(x.amountPaise)};
  });
}

/** The stock items on the bill. Deleted ones are left out (→ UNKNOWN_ITEM). */
async function loadItems(db: admin.firestore.Firestore, ids: string[]): Promise<Record<string, PurchaseItem>> {
  const out: Record<string, PurchaseItem> = {};
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return out;
  const snaps = await db.getAll(...unique.map((id) => db.collection(ITEMS).doc(id)));
  for (const snap of snaps) {
    const d = snap.data();
    if (!snap.exists || !d || d.deleted === true) continue;
    const unit = d.baseUnit === "L" || d.baseUnit === "kg" || d.baseUnit === "piece" ? (d.baseUnit as BaseUnit) : null;
    out[snap.id] = {id: snap.id, name: String(d.name ?? snap.id), kind: String(d.kind ?? ""), baseUnit: unit, printName: typeof d.printName === "string" ? d.printName : null};
  }
  return out;
}

/** Money already paid on a bill that is being changed: it moves to the new one. */
export interface CarriedPayout {
  registerId: string;
  kind: "CASH" | "BANK";
  name: string;
  amountPaise: number;
}

/** Everything a new purchase needs, checked and priced, before its transaction. */
export async function preparePurchase(db: admin.firestore.Firestore, caller: OfficeCaller, data: Record<string, unknown>, carried: CarriedPayout[] = []) {
  const day = indiaToday();

  // The supplier (any customer / supplier record — kinds are labels).
  const supplierId = typeof data.supplierEntityId === "string" ? data.supplierEntityId.trim() : "";
  if (supplierId === WALK_IN_ENTITY_ID) bad("Choose the supplier. The walk-in customer can't be one.");
  const s = supplierId ? (await db.collection(ENTITIES).doc(supplierId).get()).data() : undefined;
  if (supplierId && (!s || s.deleted === true)) throw new HttpsError("not-found", "That supplier doesn't exist.");
  if (s && s.isActive === false) bad(`${s.name} is archived.`);
  // GST comes from OUR record of the supplier, never the form: no valid GSTIN → no GST.
  const gstState = supplierGstState(typeof s?.gstin === "string" ? s.gstin : null);
  const supplierGstin = gstState ? String(s?.gstin) : null;

  const lines = parseLines(data.lines);
  const payments = parsePayments(data.payments);
  // Named charges before GST (freight, loading…; an older app sends one freight amount)
  // and after GST (no GST on them) — 25 Dec 2026.
  const charges = parseCharges(data.charges, data.freightPaise);
  const afterGstCharges = parseCharges(data.afterGstCharges);
  const freightPaise = chargesTotal(charges);
  const afterGstPaise = chargesTotal(afterGstCharges);
  const roundOffPaise = data.roundOffPaise === undefined || data.roundOffPaise === null ? 0 : int(data.roundOffPaise);
  const note = typeof data.note === "string" && data.note.trim() ? data.note.trim().replace(/\s+/g, " ") : null;
  const billNo = typeof data.billNo === "string" ? data.billNo.trim().replace(/\s+/g, " ") : "";
  const billDate = typeof data.billDate === "string" ? data.billDate : "";
  const stockAlreadyCounted = data.stockAlreadyCounted === true;

  const headerCode = purchaseError({
    supplierEntityId: supplierId,
    billNo,
    billDate,
    lineCount: lines.length,
    lineRatesBp: lines.map((l) => l.gstRateBp),
    supplierGstin,
    freightPaise,
    roundOffPaise,
    payments,
    note,
  }, day);
  if (headerCode) bad(PURCHASE_ERROR_TEXT[headerCode], headerCode);

  const items = await loadItems(db, lines.map((l) => l.itemId));
  const priced = pricePurchase({items, lines, freightPaise, supplierStateCode: gstState, sellerStateCode: SELLER_STATE_CODE, roundOffPaise, afterGstPaise});
  if (!priced.ok) {
    const first = priced.errors[0];
    const name = items[lines[first.line]?.itemId]?.name ?? lines[first.line]?.itemId ?? "?";
    throw new HttpsError("invalid-argument", `Line ${first.line + 1} (${name}): ${PURCHASE_LINE_ERROR_TEXT[first.code]}`, {code: first.code, errors: priced.errors});
  }
  const supplierTotal = int(data.supplierBillTotalPaise);
  const all = [...carried.map((c) => ({registerId: c.registerId, amountPaise: c.amountPaise})), ...payments];
  const totalsCode = purchaseTotalsError(priced.totals, supplierTotal, all);
  if (totalsCode === "TOTAL_MISMATCH") {
    bad(`Our total is ${formatRupees(priced.totals.billTotalPaise)} but the supplier's bill says ${Number.isInteger(supplierTotal) ? formatRupees(supplierTotal) : "nothing"}. Check the lines, charges and round-off.`, totalsCode);
  }
  if (totalsCode) bad(carried.length && totalsCode === "PAYMENT_TOO_MUCH" ? "The money already paid is more than the new total. Lower the new payments." : PURCHASE_ERROR_TEXT[totalsCode], totalsCode);

  // The main-business company that owns the bill date (a closed year is refused here).
  const company = await routeToCompany(db, MAIN_COMPANY_ID, billDate, "The bill date");

  // Payment accounts.
  const regSnaps = payments.length ? await db.getAll(...payments.map((p) => db.collection(REGISTERS).doc(p.registerId))) : [];
  const paymentRows: {registerId: string; kind: "CASH" | "BANK"; name: string; amountPaise: number; hlTxnId: null; carried?: true}[] = [
    ...carried.map((c) => ({registerId: c.registerId, kind: c.kind, name: c.name, amountPaise: c.amountPaise, hlTxnId: null, carried: true as const})),
    ...payments.map((p, i) => {
      const r = regSnaps[i].data();
      if (!regSnaps[i].exists || !r || r.deleted === true) throw new HttpsError("not-found", "That cash / bank account doesn't exist.");
      if (r.isActive === false) bad(`${r.name} is archived.`);
      if ((r.line ?? MAIN_LINE) !== MAIN_LINE) bad(`${r.name} belongs to another company's books.`);
      return {registerId: p.registerId, kind: (r.kind === "BANK" ? "BANK" : "CASH") as "CASH" | "BANK", name: String(r.name), amountPaise: p.amountPaise, hlTxnId: null};
    }),
  ];

  const key = billNoKey(billNo);
  const fy = purchaseFinancialYear(billDate);
  const itemIds = stockAlreadyCounted ? [] : [...new Set(priced.lines.map((l) => l.itemId))];
  // What each bill line was printed as → the item chosen (one per supplier + printed text).
  const learned = new Map<string, {text: string; key: string; itemId: string; itemName: string}>();
  (Array.isArray(data.lines) ? data.lines : []).forEach((raw, i) => {
    const text = typeof (raw as Record<string, unknown>)?.billText === "string" ? String((raw as Record<string, unknown>).billText).replace(/\s+/g, " ").trim().slice(0, 120) : "";
    const k = billTextKey(text);
    const line = priced.lines[i];
    if (k.length >= 3 && line) learned.set(`${supplierId}_${k}`, {text, key: k, itemId: line.itemId, itemName: line.itemName});
  });
  return {supplierId, supplierName: String(s?.name ?? ""), supplierGstin, gstState, supplierStateCode: gstState ?? (s?.address?.stateCode ?? null), priced, paymentRows, billNo, billDate, key, fy, itemIds, items, learned, note, roundOffPaise, stockAlreadyCounted, companyId: company.id, charges, afterGstCharges};
}

export type PreparedPurchase = Awaited<ReturnType<typeof preparePurchase>>;

/** What a purchase's transaction reads (all before any write). */
export async function readForPurchase(tx: admin.firestore.Transaction, db: admin.firestore.Firestore, p: PreparedPurchase, moreItemIds: string[] = []) {
  const dupes = await tx.get(db.collection(PURCHASES).where("supplier.entityId", "==", p.supplierId).where("billNoKey", "==", p.key));
  const series = (await tx.get(db.collection(PURCHASE_SERIES).doc(p.fy))).data();
  const ids = [...new Set([...p.itemIds, ...moreItemIds])];
  const snaps = await Promise.all(ids.map((itemId) => tx.get(db.collection(ITEMS).doc(itemId))));
  return {dupes, series, tally: new StockTally(snaps)};
}

/**
 * Numbers and writes a prepared purchase (PB/…), with its stock in. Stock changes go into
 * `tally`; the caller writes it once at the end. `replacing` = the purchase this one replaces
 * (it doesn't count as a duplicate bill).
 */
export function writePurchase(
  tx: admin.firestore.Transaction,
  db: admin.firestore.Firestore,
  p: PreparedPurchase,
  reads: Awaited<ReturnType<typeof readForPurchase>>,
  caller: OfficeCaller,
  docRef: admin.firestore.DocumentReference,
  extra: Record<string, unknown> = {},
  replacing: string | null = null,
) {
  const active = reads.dupes.docs.filter((d) => d.id !== replacing).map((d) => d.data()).find((d) => d.status !== "CANCELLED" && d.deleted !== true);
  if (active) {
    throw new HttpsError("already-exists", `Bill ${p.billNo} from ${p.supplierName} is already recorded as ${active.ref} (${active.billDate}).`, {code: "DUPLICATE_BILL", purchaseRef: active.ref});
  }
  // An item removed between the price check and now can't take stock in.
  const gone = p.itemIds.findIndex((itemId) => !reads.tally.has(itemId) || reads.tally.data(itemId)?.deleted === true);
  if (gone >= 0) throw new HttpsError("not-found", `${p.items[p.itemIds[gone]]?.name ?? "An item on this bill"} was just removed. Refresh and check the bill.`);
  const id = docRef.id;
  const seq = Number(reads.series?.lastSeq ?? 0) + 1;
  const ref = purchaseRef(p.fy, seq);
  const now = FieldValue.serverTimestamp();
  const by = {uid: caller.uid, name: caller.name};
  tx.set(db.collection(PURCHASE_SERIES).doc(p.fy), {fy: p.fy, lastSeq: seq, updatedAt: now}, {merge: true});

  // Stock in, one line per bill line.
  const movementIds: string[] = [];
  if (!p.stockAlreadyCounted) {
    p.priced.lines.forEach((l, i) => {
      const after = reads.tally.add(l.itemId, l.qtyMilli);
      const mId = `purchase_${id}-${i}`;
      movementIds.push(mId);
      tx.create(db.collection(MOVEMENTS).doc(mId), {
        itemId: l.itemId, itemName: l.itemName, itemKind: l.itemKind, baseUnit: l.baseUnit, type: "PURCHASE", qtyMilli: l.qtyMilli, onHandAfterMilli: after,
        note: `Bought · ${ref}`, journalDate: p.billDate, requestId: `purchase_${id}`, reversesId: null, reversedById: null,
        byUid: caller.uid, byName: caller.name, purchaseId: id, purchaseRef: ref, purchaseLine: i, createdAt: now,
      });
    });
  }

  tx.create(docRef, {
    ref, fy: p.fy, seq,
    companyId: p.companyId,
    line: MAIN_LINE,
    billNo: p.billNo, billNoKey: p.key, billDate: p.billDate,
    supplier: {entityId: p.supplierId, name: p.supplierName, gstin: p.supplierGstin, stateCode: p.supplierStateCode},
    supplyType: p.priced.totals.supplyType,
    lines: p.priced.lines.map((l) => ({...l, lineCostPaise: l.taxablePaise})),
    freight: p.priced.freight,
    charges: p.charges,
    afterGstCharges: p.afterGstCharges,
    roundOffPaise: p.roundOffPaise,
    totals: p.priced.totals,
    billTotalPaise: p.priced.totals.billTotalPaise,
    payments: p.paymentRows,
    paidAtPurchasePaise: p.paymentRows.reduce((sum, r) => sum + r.amountPaise, 0),
    stockAlreadyCounted: p.stockAlreadyCounted,
    stockMovementIds: movementIds,
    note: p.note,
    status: "ACTIVE",
    cancel: null,
    syncStatus: "PENDING", hlTxnId: null, hlLegs: null, paymentTxnIds: [], hlSyncError: null, syncAttempts: 0, lastSyncAttemptAt: null,
    cancelSyncStatus: null, cancelHlTxnId: null, cancelSyncError: null, cancelSyncAttempts: 0,
    waitIds: [p.supplierId, ...p.paymentRows.map((r) => r.registerId)],
    deleted: false,
    createdBy: by, createdAt: now, updatedAt: now,
    ...extra,
  });
  for (const [docId, m] of p.learned) {
    tx.set(db.collection(BILL_ITEM_MATCHES).doc(docId), {supplierEntityId: p.supplierId, text: m.text, key: m.key, itemId: m.itemId, itemName: m.itemName, updatedBy: by, updatedAt: now});
  }
  return {purchaseId: id, ref, billTotalPaise: p.priced.totals.billTotalPaise};
}

export const createPurchase = onCall({region: "us-central1"}, async (request) => {
  const caller: OfficeCaller = await requireRight(request, "purchases");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const reqId = parseRequestId(data.requestId);
  const db = admin.firestore();
  const prepared = await preparePurchase(db, caller, data);
  const reqRef = db.collection(PURCHASE_REQUESTS).doc(reqId);
  const docRef = db.collection(PURCHASES).doc();

  return db.runTransaction(async (tx) => {
    const prev = await tx.get(reqRef);
    if (prev.exists) return {...(prev.data()?.result as Record<string, unknown>), alreadyDone: true};
    const reads = await readForPurchase(tx, db, prepared);
    // ── All reads done; now writes. ──
    const result = writePurchase(tx, db, prepared, reads, caller, docRef);
    reads.tally.write(tx, db, FieldValue.serverTimestamp());
    tx.create(reqRef, {fn: "createPurchase", result, at: FieldValue.serverTimestamp()});
    return {...result, alreadyDone: false};
  });
});
