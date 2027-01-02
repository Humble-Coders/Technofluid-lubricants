import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight, type OfficeCaller} from "../auth/rights";
import {SERVICES, SERVICE_SKU_PREFIX} from "../services/saveService";
import {ENTITIES, WALK_IN_ENTITY_ID} from "../entities/entityModel";
import {walkInDoc} from "../entities/ensureSystemEntities";
import {realBooksFromEmulator} from "../ledger/getHlClient";
import {REGISTERS} from "../money/moneyModel";
import {PRICES_COLLECTION, currentPrices} from "../products/prices";
import {ITEMS, MOVEMENTS, indiaToday, poolId, requestId as parseRequestId} from "../stock/stockModel";
import {companyRef} from "./company";
import {StockTally} from "../stock/stockTally";

/** Invoice prefix in a real-books test run (emulators:real-books). */
const REAL_BOOKS_TEST_PREFIX = "TST";
import {
  COMPANY_ERROR_TEXT,
  INVOICE_SERIES,
  SALES,
  SALE_ERROR_TEXT,
  SALE_LINE_ERROR_TEXT,
  SALE_PAYMENT_ERROR_TEXT,
  DISPATCH_ERROR_TEXT,
  SALE_REQUESTS,
  WALK_IN_BUYER_ERROR_TEXT,
  bad,
  cleanDispatch,
  cleanShipTo,
  cleanWalkInBuyer,
  dispatchError,
  companyError,
  financialYear,
  priceSale,
  saleError,
  salePaymentError,
  walkInBuyerError,
  type BaseUnit,
  type CompanyProfile,
  type PriceTier,
  type SaleLineInput,
  type SalePaymentInput,
  type SaleProduct,
} from "./saleModel";
import {linkFromOrder, linkRecord, readOrderForLink, writeOrderLink, type OrderLink} from "./orderLink";
import {MAIN_COMPANY_ID, MAIN_LINE} from "../companies/companyModel";
import {routeToCompany} from "../companies/companyStore";
import {chargesTotal, parseCharges, type Charge} from "./charges";
import {NUMBER_EVENTS, REUSE_ERROR_TEXT, checkNumberChoice, formatAt, numberAt, refuseNumber, reuseError, seriesFormats, skipEvent} from "./invoiceNumbers";

/**
 * Bill a customer ("Make sale invoices"). In ONE transaction:
 *  - the next number of the financial year's series ("TF/2026-27/0001"; never reused —
 *    a cancelled invoice keeps its number). Any past date (Sharnya, 22 Dec 2026): numbers
 *    no longer have to follow date order;
 *  - the sale, priced HERE from the products and the customer's price list (the app's
 *    figures are only a preview), with GST by place of supply and the round-off;
 *  - stock out: one "Sold" line per stock pool, in base units (may go below zero —
 *    reported back, as in the stock journal).
 * Only an Admin may type a pack price for a product with no price (that sale only).
 * A walk-in sale may carry the buyer's name / phone / address (required from ₹50,000).
 * Dispatch details (transport, vehicle, station, e-way bill) and a ship-to address, all
 * optional, are printed on the invoice; they don't change the GST.
 * The sale is written PENDING; onSaleWritten posts it (and any payment taken now) to the
 * books. Retry-safe on requestId (saleRequests).
 */

const today = () => new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata"}).format(new Date());
const int = (v: unknown) => (typeof v === "number" ? v : NaN);

function parseLines(raw: unknown): SaleLineInput[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((l) => {
    const x = (l ?? {}) as Record<string, unknown>;
    const manual = x.manualPackPricePaise === undefined || x.manualPackPricePaise === null ? null : int(x.manualPackPricePaise);
    return {sku: typeof x.sku === "string" ? x.sku.trim() : "", packs: int(x.packs), discountBp: x.discountBp === undefined ? 0 : int(x.discountBp), manualPackPricePaise: manual};
  });
}

function parsePayments(raw: unknown): SalePaymentInput[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) bad("Payments must be a list.");
  return raw.map((p) => {
    const x = (p ?? {}) as Record<string, unknown>;
    return {registerId: typeof x.registerId === "string" ? x.registerId.trim() : "", amountPaise: int(x.amountPaise)};
  });
}

/** Products and their prices, for the SKUs on the sale. Deleted products are left out. */
export async function loadProducts(db: admin.firestore.Firestore, skus: string[], opts: {services?: boolean} = {}): Promise<Record<string, SaleProduct>> {
  const out: Record<string, SaleProduct> = {};
  // Services ("svc:<id>", 3 Jan 2027): office sales only (website orders never load them);
  // priced per unit as saved, never in stock.
  const svcSkus = opts.services ? [...new Set(skus.filter((s) => s && s.startsWith(SERVICE_SKU_PREFIX) && s.length > SERVICE_SKU_PREFIX.length))] : [];
  if (svcSkus.length) {
    const snaps = await db.getAll(...svcSkus.map((s) => db.collection(SERVICES).doc(s.slice(SERVICE_SKU_PREFIX.length))));
    snaps.forEach((snap, i) => {
      const d = snap.data();
      if (!snap.exists || !d || d.deleted === true) return;
      const price = typeof d.pricePaise === "number" ? d.pricePaise : null;
      out[svcSkus[i]] = {
        sku: svcSkus[i], name: String(d.name ?? ""), grade: "", packLabel: String(d.unit ?? "Job"), productKey: "",
        packQty: 1, baseUnit: "piece", pricePer: null, dealerPricePaise: price, distributorPricePaise: price,
        gstPct: typeof d.gstPct === "number" ? d.gstPct : 18, hsnCode: typeof d.sacCode === "string" ? d.sacCode : null,
        active: d.active !== false, printName: null, isService: true,
      };
    });
  }
  const ids = [...new Set(skus.filter((s) => s && !s.startsWith(SERVICE_SKU_PREFIX)))];
  if (ids.length === 0) return out;
  const [docs, prices] = await Promise.all([
    db.getAll(...ids.map((id) => db.collection("products").doc(id))),
    db.getAll(...ids.map((id) => db.collection(PRICES_COLLECTION).doc(id))),
  ]);
  // Each product's print name lives on its stock pool (one per product, all pack sizes).
  const keys = [...new Set(docs.map((d) => String(d.data()?.productKey ?? "")).filter(Boolean))];
  const poolSnaps = keys.length ? await db.getAll(...keys.map((k) => db.collection(ITEMS).doc(poolId(k)))) : [];
  const printNames = new Map(keys.map((k, i) => [k, typeof poolSnaps[i]?.data()?.printName === "string" ? String(poolSnaps[i].data()!.printName) : null]));
  docs.forEach((snap, i) => {
    const d = snap.data();
    if (!snap.exists || !d || d.deleted === true) return;
    const p = currentPrices(prices[i].data(), d);
    const unit = String(d.baseUnit ?? "L");
    out[snap.id] = {
      sku: snap.id,
      name: String(d.product ?? ""),
      grade: String(d.grade ?? ""),
      packLabel: String(d.orderableUnit ?? ""),
      productKey: String(d.productKey ?? ""),
      packQty: typeof d.packQty === "number" ? d.packQty : 0,
      baseUnit: (unit === "kg" || unit === "piece" ? unit : "L") as BaseUnit,
      pricePer: p.pricePer,
      dealerPricePaise: p.dealerPrice,
      distributorPricePaise: p.distributorPrice,
      gstPct: typeof d.gstPct === "number" ? d.gstPct : 18,
      hsnCode: typeof d.hsnCode === "string" ? d.hsnCode : null,
      active: d.active !== false,
      printName: printNames.get(String(d.productKey ?? "")) ?? null,
    };
  });
  return out;
}

/** A payment already received on an invoice that is being changed: it moves to the new one. */
export interface CarriedPayment {
  registerId: string;
  kind: "CASH" | "BANK";
  name: string;
  amountPaise: number;
}

/** Everything a new sale needs, checked and priced, before its transaction. */
export interface PreparedSale {
  company: CompanyProfile;
  customerId: string;
  customer: admin.firestore.DocumentData;
  isWalkIn: boolean;
  priceTier: PriceTier | null;
  placeOfSupply: string;
  priced: Extract<ReturnType<typeof priceSale>, {ok: true}>;
  paymentRows: {registerId: string; kind: "CASH" | "BANK"; name: string; amountPaise: number; hlTxnId: null; carried?: true}[];
  pools: Map<string, {qtyMilli: number; name: string; baseUnit: string; productKey: string}>;
  invoiceDate: string;
  fy: string;
  booksId: string;
  dispatch: ReturnType<typeof cleanDispatch>;
  shipTo: ReturnType<typeof cleanShipTo>;
  buyer: ReturnType<typeof cleanWalkInBuyer>;
  note: string | null;
  /** Before-GST charges by name; their total is the freight. */
  charges: Charge[];
  /** An Admin's chosen running number (null = the next one) and why numbers are skipped for it. */
  chosenSeq: number | null;
  numberReason: string;
  skipKind: "OUTSIDE" | "UNUSED" | null;
  /** Recording a bill already issued outside the app: its number (one skipped as OUTSIDE). */
  outsideSeq: number | null;
  /** Using a number skipped as "not used" after all (same month only), and the Admin's tick. */
  reuseSeq: number | null;
  reuseConfirmed: boolean;
  /** Made from a website order's dispatch (priced at the order's prices; linked both ways). */
  orderLink: OrderLink | null;
}

/**
 * Checks and prices a sale from the app's request (everything but the transaction).
 * `carried` = money already received on an invoice this one replaces: it counts as paid
 * here (and is posted again on this invoice), on top of any new payments.
 */
export async function prepareSale(db: admin.firestore.Firestore, caller: OfficeCaller, data: Record<string, unknown>, carried: CarriedPayment[] = [], replacingSaleId: string | null = null): Promise<PreparedSale> {
  const day = today();
  // The seller.
  const company = (await companyRef(db).get()).data() as CompanyProfile | undefined;
  const companyCode = company ? companyError(company) : "NO_NAME";
  if (!company || companyCode) {
    throw new HttpsError("failed-precondition", `Set up the company details in Settings before billing${companyCode ? `. ${COMPANY_ERROR_TEXT[companyCode]}` : "."}`);
  }

  // The customer (the walk-in record is made on first use).
  const customerId = typeof data.customerEntityId === "string" ? data.customerEntityId.trim() : "";
  if (!customerId) bad("Choose a customer.");
  const isWalkIn = customerId === WALK_IN_ENTITY_ID;
  const customerSnap = await db.collection(ENTITIES).doc(customerId).get();
  const c = customerSnap.data();
  if (!isWalkIn && (!c || c.deleted === true)) throw new HttpsError("not-found", "That customer doesn't exist.");
  if (c && c.isActive === false) bad(`${c.name} is archived.`);
  const customer = c ?? walkInDoc({uid: caller.uid, name: caller.name});
  const priceTier = (customer.priceTier ?? null) as PriceTier | null;
  const placeOfSupply = isWalkIn ? company.stateCode : String(customer.address?.stateCode ?? "");

  const lines = parseLines(data.lines);
  // A service's price may always be typed; a product's needs the right.
  if (!caller.rights.has("invoicePrices") && lines.some((l) => l.manualPackPricePaise !== null && !l.sku.startsWith(SERVICE_SKU_PREFIX))) {
    throw new HttpsError("permission-denied", "You don't have the right to change prices on an invoice.");
  }
  // From a website order's dispatch: its products and packs, at the order's prices.
  const orderLink = await linkFromOrder(db, caller, data.fromOrder, c, lines, replacingSaleId);
  const obj = (v: unknown) => (v && typeof v === "object" ? v as Record<string, unknown> : null);
  const dispatch = cleanDispatch(obj(data.dispatch));
  const shipTo = cleanShipTo(obj(data.shipTo));
  const dispatchCode = dispatchError(dispatch, shipTo, isWalkIn);
  if (dispatchCode) bad(DISPATCH_ERROR_TEXT[dispatchCode], dispatchCode);
  const buyer = cleanWalkInBuyer(data.walkInBuyer && typeof data.walkInBuyer === "object" ? data.walkInBuyer as Record<string, string> : null);
  const payments = parsePayments(data.payments);
  // Named charges before GST (freight, loading…; an older app sends one freight amount) — 25 Dec 2026.
  const charges = parseCharges(data.charges, data.freightPaise);
  const freightPaise = chargesTotal(charges);
  // An Admin may choose the invoice number (forward only; checked again in the transaction).
  const chosenSeq = data.invoiceSeq === undefined || data.invoiceSeq === null ? null : Number(data.invoiceSeq);
  if (chosenSeq !== null && !caller.rights.has("invoiceNumbers")) throw new HttpsError("permission-denied", "You don't have the right to choose the invoice number.");
  if (chosenSeq !== null && (!Number.isInteger(chosenSeq) || chosenSeq < 1)) refuseNumber("NOT_A_NUMBER");
  const numberReason = typeof data.numberReason === "string" ? data.numberReason : "";
  const skipKind = data.skipKind === "OUTSIDE" || data.skipKind === "UNUSED" ? data.skipKind : null;
  // A bill issued outside the app (old software, hand-written) recorded under its own number.
  const outsideSeq = data.outsideSeq === undefined || data.outsideSeq === null ? null : Number(data.outsideSeq);
  if (outsideSeq !== null && !caller.rights.has("invoiceNumbers")) throw new HttpsError("permission-denied", "You don't have the right to record a bill issued outside the app.");
  if (outsideSeq !== null && (!Number.isInteger(outsideSeq) || outsideSeq < 1)) refuseNumber("NOT_A_NUMBER");
  if (outsideSeq !== null && chosenSeq !== null) bad("Either choose a new number or record a bill issued outside the app, not both.");
  // A number skipped as "not used", given to this invoice after all (Admin; checked in the transaction).
  const reuseSeq = data.reuseSeq === undefined || data.reuseSeq === null ? null : Number(data.reuseSeq);
  if (reuseSeq !== null && !caller.rights.has("invoiceNumbers")) throw new HttpsError("permission-denied", "You don't have the right to use a skipped number.");
  if (reuseSeq !== null && (!Number.isInteger(reuseSeq) || reuseSeq < 1)) refuseNumber("NOT_A_NUMBER");
  if (reuseSeq !== null && (chosenSeq !== null || outsideSeq !== null)) bad("Use one way of numbering this invoice, not two.");
  const reuseConfirmed = data.reuseConfirmed === true;
  const note = typeof data.note === "string" && data.note.trim() ? data.note.trim() : null;
  const invoiceDate = typeof data.invoiceDate === "string" ? data.invoiceDate : day;

  const headerCode = saleError({customerEntityId: customerId, priceTier, placeOfSupplyStateCode: placeOfSupply || null, invoiceDate, lineCount: lines.length, freightPaise, payments, note}, day);
  if (headerCode) bad(SALE_ERROR_TEXT[headerCode], headerCode);

  const products = await loadProducts(db, lines.map((l) => l.sku), {services: true});
  const priced = priceSale({products, lines, tier: priceTier as PriceTier, sellerStateCode: company.stateCode, placeOfSupplyStateCode: placeOfSupply, freightPaise});
  if (!priced.ok) {
    const first = priced.errors[0];
    const sku = lines[first.line]?.sku || "?";
    throw new HttpsError("invalid-argument", `Line ${first.line + 1} (${sku}): ${SALE_LINE_ERROR_TEXT[first.code]}`, {code: first.code, errors: priced.errors});
  }
  const buyerCode = walkInBuyerError(isWalkIn, buyer, priced.totals.taxablePaise);
  if (buyerCode) bad(WALK_IN_BUYER_ERROR_TEXT[buyerCode], buyerCode);
  const all = [...carried.map((p) => ({registerId: p.registerId, amountPaise: p.amountPaise})), ...payments];
  const payCode = salePaymentError(customerId, priced.totals.grandTotalPaise, all);
  if (payCode) bad(carried.length && payCode === "PAYMENT_TOO_MUCH" ? "The money already received is more than the new total. Lower the new payments." : SALE_PAYMENT_ERROR_TEXT[payCode], payCode);

  // The main-business company that owns the invoice date (a closed year is refused here).
  const books = await routeToCompany(db, MAIN_COMPANY_ID, invoiceDate, "The invoice date");

  // Payment accounts.
  const regSnaps = payments.length ? await db.getAll(...payments.map((p) => db.collection(REGISTERS).doc(p.registerId))) : [];
  const paymentRows: PreparedSale["paymentRows"] = [
    ...carried.map((p) => ({registerId: p.registerId, kind: p.kind, name: p.name, amountPaise: p.amountPaise, hlTxnId: null, carried: true as const})),
    ...payments.map((p, i) => {
      const r = regSnaps[i].data();
      if (!regSnaps[i].exists || !r || r.deleted === true) throw new HttpsError("not-found", "That cash / bank account doesn't exist.");
      if (r.isActive === false) bad(`${r.name} is archived.`);
      if ((r.line ?? MAIN_LINE) !== MAIN_LINE) bad(`${r.name} belongs to another company's books.`);
      return {registerId: p.registerId, kind: (r.kind === "BANK" ? "BANK" : "CASH") as "CASH" | "BANK", name: String(r.name), amountPaise: p.amountPaise, hlTxnId: null};
    }),
  ];

  // Stock out, per pool.
  const pools = new Map<string, {qtyMilli: number; name: string; baseUnit: string; productKey: string}>();
  for (const l of priced.lines) {
    if (l.isService) continue;
    if (!l.productKey) bad(`${l.productName} (${l.sku}) has no stock pool. An Admin must fix the product.`);
    const id = poolId(l.productKey);
    const prev = pools.get(id);
    // The pool keeps the product's own name (not the print name), if it has to be made here.
    const own = products[l.sku] ? [products[l.sku].name, products[l.sku].grade].filter((x) => x && x.trim()).join(" ") : l.productName;
    pools.set(id, {qtyMilli: (prev?.qtyMilli ?? 0) + l.qtyMilli, name: prev?.name ?? own, baseUnit: l.baseUnit, productKey: l.productKey});
  }

  // A dispatch whose stock already left (30 Dec 2026): the invoice takes no stock.
  return {company, customerId, customer, isWalkIn, priceTier, placeOfSupply, priced, paymentRows, pools: orderLink?.stockOut ? new Map() : pools, invoiceDate, fy: financialYear(invoiceDate), booksId: books.id, dispatch, shipTo, buyer, note, charges, chosenSeq, numberReason, skipKind, outsideSeq, reuseSeq, reuseConfirmed, orderLink};
}

/** What a sale's transaction reads (all before any write). */
export async function readForSale(tx: admin.firestore.Transaction, db: admin.firestore.Firestore, p: PreparedSale, moreItemIds: string[] = []) {
  const series = (await tx.get(db.collection(INVOICE_SERIES).doc(p.fy))).data();
  // Belt and braces: the number this sale will take must not be on any invoice already.
  const candidate = p.reuseSeq ?? p.outsideSeq ?? p.chosenSeq ?? Number(series?.lastSeq ?? 0) + 1;
  const taken = !(await tx.get(db.collection(SALES).where("fy", "==", p.fy).where("seq", "==", candidate).limit(1))).empty;
  // A bill issued outside the app: its number must have been skipped as "issued outside this app".
  const outsideSkip = p.outsideSeq === null ? null :
    (await tx.get(db.collection(INVOICE_SERIES).doc(p.fy).collection(NUMBER_EVENTS).where("skipKind", "==", "OUTSIDE"))).docs
      .find((d) => Number(d.data().fromSeq) <= p.outsideSeq! && p.outsideSeq! <= Number(d.data().toSeq)) ?? null;
  const ids = [...new Set([...p.pools.keys(), ...moreItemIds])];
  const snaps = await Promise.all(ids.map((id) => tx.get(db.collection(ITEMS).doc(id))));
  const walkInMissing = p.isWalkIn && !(await tx.get(db.collection(ENTITIES).doc(WALK_IN_ENTITY_ID))).exists;
  // A skipped number used after all: the "not used" skip it falls in.
  const reuseSkip = p.reuseSeq === null ? null :
    (await tx.get(db.collection(INVOICE_SERIES).doc(p.fy).collection(NUMBER_EVENTS).where("skipKind", "==", "UNUSED"))).docs
      .find((d) => Number(d.data().fromSeq) <= p.reuseSeq! && p.reuseSeq! <= Number(d.data().toSeq)) ?? null;
  return {
    series, tally: new StockTally(snaps), walkInMissing, taken: taken ? candidate : null, outsideSkipId: outsideSkip?.id ?? null,
    reuseSkip: reuseSkip ? {id: reuseSkip.id, day: indiaToday((reuseSkip.data().at as admin.firestore.Timestamp | undefined)?.toDate() ?? new Date(0)), by: reuseSkip.data().by ?? null, reason: String(reuseSkip.data().reason ?? "")} : null,
  };
}

/**
 * Numbers and writes a prepared sale (the next number of its year's series; any date —
 * Sharnya, 22 Dec 2026: numbers no longer have to be in date order), with its stock out.
 * Stock changes go into `tally`; the caller writes it once at the end.
 */
export function writeSale(
  tx: admin.firestore.Transaction,
  db: admin.firestore.Firestore,
  p: PreparedSale,
  reads: Awaited<ReturnType<typeof readForSale>>,
  caller: OfficeCaller,
  saleRef: admin.firestore.DocumentReference,
  extra: Record<string, unknown> = {},
) {
  const {series, tally} = reads;
  const fy = p.fy;
  const lastSeq = Number(series?.lastSeq ?? 0);
  // A real-books test run numbers its invoices TST/… so the live series (TF/…) never
  // finds its numbers already taken in the real ledger (HL refuses a reused number).
  const prefix = realBooksFromEmulator() ? REAL_BOOKS_TEST_PREFIX : String(series?.prefix ?? p.company.invoicePrefix);
  // The series' number formats (each number keeps the format of its time; 25 Dec 2026).
  const formats = seriesFormats(series, p.company as unknown as Record<string, unknown>, realBooksFromEmulator() ? REAL_BOOKS_TEST_PREFIX : undefined);
  // The next number, or the Admin's choice: forward only; the numbers it jumps are skipped.
  let seq = lastSeq + 1;
  let skipped: ReturnType<typeof checkNumberChoice>["skipped"] = null;
  if (p.chosenSeq !== null && p.chosenSeq !== seq) {
    const c = checkNumberChoice({lastSeq, wantSeq: p.chosenSeq, reason: p.numberReason, prefix, fy, formats, skipKind: p.skipKind});
    if (c.code) refuseNumber(c.code);
    seq = p.chosenSeq;
    skipped = c.skipped;
  }
  if (p.outsideSeq !== null) {
    if (!reads.outsideSkipId) {
      throw new HttpsError("failed-precondition", "Only a number skipped as \"issued outside this app\" can be recorded this way. See Sales > Invoice numbers.", {code: "NOT_OUTSIDE"});
    }
    seq = p.outsideSeq;
    skipped = null;
  }
  if (p.reuseSeq !== null) {
    const code = reuseError({
      skip: reads.reuseSkip ? {kind: "UNUSED", day: reads.reuseSkip.day} : null,
      onInvoice: reads.taken === p.reuseSeq,
      today: indiaToday(), invoiceDate: p.invoiceDate, reason: p.numberReason, confirmed: p.reuseConfirmed,
    });
    if (code) throw new HttpsError(code === "ALREADY_ON_INVOICE" ? "already-exists" : "failed-precondition", REUSE_ERROR_TEXT[code], {code});
    seq = p.reuseSeq;
    skipped = null;
  }
  if (reads.taken === seq) {
    if (p.outsideSeq !== null) throw new HttpsError("already-exists", "That bill is already recorded (its number is on an invoice here).", {code: "ALREADY_RECORDED"});
    throw new HttpsError("failed-precondition", `Invoice number ${seq} is already on another invoice, so nothing was saved. Tell the developers: the number counter needs a look.`);
  }
  let invoiceNo: string;
  try {
    invoiceNo = numberAt(formats, fy, seq);
  } catch (e) {
    throw new HttpsError("failed-precondition", `Can't number this invoice: ${(e as Error).message}. Change the number format in Sales > Invoice numbers.`);
  }
  const now = FieldValue.serverTimestamp();
  const by = {uid: caller.uid, name: caller.name};
  const lastDate = typeof series?.lastDate === "string" && series.lastDate > p.invoiceDate ? series.lastDate : p.invoiceDate;
  // A recorded outside bill sits below the counter: the counter never moves back.
  tx.set(db.collection(INVOICE_SERIES).doc(fy), {fy, prefix, lastSeq: Math.max(seq, lastSeq), lastDate, ...(realBooksFromEmulator() ? {} : {formats}), updatedAt: now}, {merge: true});
  if (p.reuseSeq !== null) {
    tx.create(db.collection(INVOICE_SERIES).doc(fy).collection(NUMBER_EVENTS).doc(), {
      kind: "REUSED", fy, prefix, seq, invoiceNo, saleId: saleRef.id, skipEventId: reads.reuseSkip!.id,
      skippedOn: reads.reuseSkip!.day, skippedBy: reads.reuseSkip!.by, skipReason: reads.reuseSkip!.reason,
      reason: p.numberReason.trim().replace(/\s+/g, " "), invoiceDate: p.invoiceDate, by, at: now,
    });
  }
  if (p.outsideSeq !== null) {
    tx.create(db.collection(INVOICE_SERIES).doc(fy).collection(NUMBER_EVENTS).doc(), {
      kind: "RECORDED", fy, prefix, seq, invoiceNo, saleId: saleRef.id, skipEventId: reads.outsideSkipId, invoiceDate: p.invoiceDate, by, at: now,
    });
  }
  if (skipped) {
    tx.create(db.collection(INVOICE_SERIES).doc(fy).collection(NUMBER_EVENTS).doc(), skipEvent(skipped, {fy, prefix, reason: p.numberReason, kind: p.skipKind!, via: "INVOICE", by, saleId: saleRef.id, invoiceNo, lastSeqBefore: lastSeq}));
  }
  if (reads.walkInMissing) {
    const ref = db.collection(ENTITIES).doc(WALK_IN_ENTITY_ID);
    tx.create(ref, walkInDoc(by));
    tx.create(ref.collection("history").doc(), {at: now, by, action: "create", changes: {}});
  }

  const movementIds: string[] = [];
  const belowZero: {itemId: string; name: string; onHandMilli: number}[] = [];
  [...p.pools.keys()].forEach((id, i) => {
    const pool = p.pools.get(id)!;
    const item = tally.data(id);
    const onHand = tally.add(id, -pool.qtyMilli);
    const name = String(item?.name ?? pool.name);
    const baseUnit = String(item?.baseUnit ?? pool.baseUnit);
    if (!tally.has(id)) {
      tally.createWith(id, {
        kind: "product_pool", productKey: pool.productKey, name, nameLower: name.toLowerCase(), code: null, baseUnit,
        densityKgPerL: null, aliases: [], lastMovementAt: now, deleted: false,
        createdAt: now, createdBy: by, updatedAt: now, updatedBy: by,
      });
    }
    const mId = `sale_${saleRef.id}-${i}`;
    movementIds.push(mId);
    tx.create(db.collection(MOVEMENTS).doc(mId), {
      itemId: id, itemName: name, itemKind: "product_pool", baseUnit, type: "SALE", qtyMilli: -pool.qtyMilli, onHandAfterMilli: onHand,
      note: `Sold · ${invoiceNo}`, journalDate: p.invoiceDate, requestId: `sale_${saleRef.id}`, reversesId: null, reversedById: null,
      byUid: caller.uid, byName: caller.name, saleId: saleRef.id, invoiceNo, createdAt: now,
    });
    if (onHand < 0) belowZero.push({itemId: id, name, onHandMilli: onHand});
  });

  const company = p.company;
  const customer = p.customer;
  tx.create(saleRef, {
    invoiceNo, fy, seq, invoiceDate: p.invoiceDate,
    numberFormat: formatAt(formats, seq),
    // How the number was chosen, when an Admin jumped ahead (null = simply the next one).
    numbering: skipped ? {chosenBy: by, reason: p.numberReason.trim().replace(/\s+/g, " "), skipKind: p.skipKind, skipped} : null,
    // Entered here afterwards: the bill itself was issued outside the app under this number.
    outsideBill: p.outsideSeq !== null ? {recordedBy: by, skipEventId: reads.outsideSkipId} : null,
    // A number first skipped as "not used", given to this invoice after all (same month).
    reusedNumber: p.reuseSeq !== null ? {by, reason: p.numberReason.trim().replace(/\s+/g, " "), skipEventId: reads.reuseSkip!.id, skippedOn: reads.reuseSkip!.day} : null,
    companyId: p.booksId,
    line: MAIN_LINE,
    customer: {
      entityId: p.customerId,
      name: String(customer.name),
      gstin: customer.gstin ?? null,
      address: customer.address ?? null,
      isWalkIn: p.isWalkIn,
      priceTier: p.priceTier,
      buyer: p.buyer,
    },
    placeOfSupply: p.placeOfSupply,
    dispatch: p.dispatch,
    shipTo: p.shipTo,
    seller: {
      legalName: company.legalName, tradeName: company.tradeName ?? null, gstin: company.gstin, stateCode: company.stateCode,
      address: company.address, phone: company.phone ?? null, email: company.email ?? null,
      // Frozen with the sale, so a reprint shows the bank details and terms of the day it was billed.
      bank: company.bank ?? null, invoiceTerms: company.invoiceTerms ?? [],
    },
    lines: p.priced.lines,
    freight: p.priced.freight,
    charges: p.charges,
    totals: p.priced.totals,
    missingHsn: p.priced.missingHsn,
    payments: p.paymentRows,
    paidAtBillingPaise: p.paymentRows.reduce((s, r) => s + r.amountPaise, 0),
    note: p.note,
    status: "ACTIVE",
    cancel: null,
    stockMovementIds: movementIds,
    waitIds: [p.customerId, ...p.paymentRows.map((r) => r.registerId)],
    syncStatus: "PENDING", hlInvoiceId: null, hlSaleTxnId: null, hlSyncError: null, syncAttempts: 0, lastSyncAttemptAt: null,
    cancelSyncStatus: null, cancelSyncError: null, cancelSyncAttempts: 0,
    deleted: false,
    createdBy: by, createdAt: now, updatedAt: now,
    ...extra,
  });
  return {saleId: saleRef.id, invoiceNo, grandTotalPaise: p.priced.totals.grandTotalPaise, belowZero, missingHsn: p.priced.missingHsn, skipped};
}

export const createSale = onCall({region: "us-central1"}, async (request) => {
  const caller: OfficeCaller = await requireRight(request, "sales");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const reqId = parseRequestId(data.requestId);
  const db = admin.firestore();
  const prepared = await prepareSale(db, caller, data);
  const reqRef = db.collection(SALE_REQUESTS).doc(reqId);
  const saleRef = db.collection(SALES).doc();

  return db.runTransaction(async (tx) => {
    const prev = await tx.get(reqRef);
    if (prev.exists) return {...(prev.data()?.result as Record<string, unknown>), alreadyDone: true};
    const reads = await readForSale(tx, db, prepared);
    const link = prepared.orderLink ? await readOrderForLink(tx, db, linkRecord(prepared.orderLink), null) : null;
    // ── All reads done; now writes. ──
    const result = writeSale(tx, db, prepared, reads, caller, saleRef, prepared.orderLink ? {fromOrder: linkRecord(prepared.orderLink)} : {});
    if (link && prepared.orderLink) writeOrderLink(tx, link, linkRecord(prepared.orderLink), {saleId: saleRef.id, invoiceNo: result.invoiceNo});
    reads.tally.write(tx, db, FieldValue.serverTimestamp());
    tx.create(reqRef, {fn: "createSale", result, at: FieldValue.serverTimestamp()});
    return {...result, alreadyDone: false};
  });
});
