import { FirebaseError } from "firebase/app";
import { collection, doc, limit, onSnapshot, orderBy, query, where, type DocumentData, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { formatAt, legacyFormat, numberAt, storedCharges, type NumberFormat, type SeriesFormats, type SkippedRange, type Charge, type CompanyProfile, type EntityAddress, type PriceTier, type PricedSaleLine, type SaleFreight, type SaleLineInput, type SalePaymentInput, type SaleDispatch, type SaleShipTo, type SaleTotals, type WalkInBuyer } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";
import type { SyncStatus } from "./moneyService";
import { newRequestId } from "./stockService";
import { inSalesView } from "./currentCompany";

/**
 * Sales & invoices. Read straight from Firestore (Admin + Accounts, by the rules); every
 * change goes through a Cloud Function, which numbers the invoice, prices it again (what
 * the app shows is a preview), takes the stock out and posts it to the books.
 */

export interface SaleRow {
  id: string;
  invoiceNo: string;
  invoiceDate: string;
  /** buyer: who bought, on a walk-in sale (older sales have none). */
  customer: { entityId: string; name: string; gstin: string | null; address: EntityAddress | null; isWalkIn: boolean; priceTier: PriceTier | null; buyer?: WalkInBuyer | null };
  placeOfSupply: string;
  /** Transport, vehicle, station, e-way bill (older sales: null). */
  dispatch: SaleDispatch | null;
  /** Where the goods went, when not the billing address. */
  shipTo: SaleShipTo | null;
  seller: Omit<CompanyProfile, "invoicePrefix">;
  lines: PricedSaleLine[];
  freight: SaleFreight | null;
  /** Before-GST charges by name (older sales: one "Freight"). */
  charges: Charge[];
  totals: SaleTotals;
  missingHsn: string[];
  /** carried: received on the invoice this one replaced, moved here. */
  payments: { registerId: string; kind: "CASH" | "BANK"; name: string; amountPaise: number; hlTxnId: string | null; carried?: boolean }[];
  paidAtBillingPaise: number;
  note: string | null;
  status: "ACTIVE" | "CANCELLED";
  cancel: { reason: string; by: string; day: string; replacedBy: { saleId: string; invoiceNo: string } | null } | null;
  /** GST e-invoice + e-way bill (22 Dec 2026), written only by the Cloud Functions. */
  einvoice: SaleEInvoice | null;
  /** This invoice replaced a changed one (22 Dec 2026). */
  replaces: { saleId: string; invoiceNo: string; reason: string } | null;
  /** Set when an Admin chose the number and skipped some (null = simply the next number). */
  numbering: { chosenBy: string; reason: string; skipKind: "OUTSIDE" | "UNUSED" | null; skipped: SkippedRange } | null;
  /** Set when this is a record of a bill issued outside the app (old software, hand-written). */
  outsideBill: { recordedBy: string } | null;
  /** Set when this invoice took a number first skipped as "not used". */
  reusedNumber: { by: string; reason: string; skippedOn: string } | null;
  syncStatus: SyncStatus;
  /** The invoice itself is in the books (also true when a later payment couldn't be saved). */
  invoiceInBooks: boolean;
  hlSyncError: string | null;
  cancelSyncStatus: SyncStatus | null;
  cancelSyncError: string | null;
  createdBy: string;
  createdAt: Date | null;
}

export interface SaleEInvoice {
  status: "SENDING" | "GENERATED" | "FAILED" | "UNKNOWN" | "CANCELLED";
  irn: string | null;
  ackNo: string | null;
  /** As the portal gives it ("2026-12-22 10:15:00"). */
  ackDate: string | null;
  signedQr: string | null;
  test: boolean;
  at: Date | null;
  error: string | null;
  cancel: { reason: string; by: string; at: Date | null } | null;
  ewb: { status: "GENERATED" | "FAILED" | "CANCELLED"; ewbNo: string | null; validTill: string | null; vehicleNo: string | null; lrNo: string | null; at: Date | null; error: string | null } | null;
}

function toEInvoice(x: DocumentData | undefined): SaleEInvoice | null {
  if (!x || typeof x !== "object" || !x.status) return null;
  const s = (v: unknown) => (typeof v === "string" && v ? v : null);
  const w = x.ewb as DocumentData | undefined;
  return {
    status: ["SENDING", "GENERATED", "FAILED", "UNKNOWN", "CANCELLED"].includes(x.status) ? x.status : "FAILED",
    irn: s(x.irn),
    ackNo: s(x.ackNo),
    ackDate: s(x.ackDate),
    signedQr: s(x.signedQr),
    test: x.test === true,
    at: date(x.at),
    error: s(x.error),
    cancel: x.cancel ? { reason: String(x.cancel.reason ?? ""), by: String(x.cancel.by?.name ?? ""), at: date(x.cancel.at) } : null,
    ewb: w && w.status ? { status: ["GENERATED", "CANCELLED"].includes(w.status) ? w.status : "FAILED", ewbNo: s(w.ewbNo), validTill: s(w.validTill), vehicleNo: s(w.vehicleNo), lrNo: s(w.lrNo), at: date(w.at), error: s(w.error) } : null,
  };
}

const date = (x: unknown): Date | null =>
  x && typeof (x as { toDate?: () => Date }).toDate === "function" ? (x as { toDate: () => Date }).toDate() : null;
const status = (x: unknown): SyncStatus => (x === "SYNCED" || x === "FAILED" ? x : "PENDING");

export function toSale(id: string, d: DocumentData): SaleRow {
  return {
    id,
    invoiceNo: String(d.invoiceNo ?? ""),
    invoiceDate: String(d.invoiceDate ?? ""),
    customer: { ...d.customer, buyer: d.customer?.buyer ?? null },
    placeOfSupply: String(d.placeOfSupply ?? ""),
    dispatch: d.dispatch ?? null,
    shipTo: d.shipTo ?? null,
    seller: d.seller,
    lines: Array.isArray(d.lines) ? d.lines : [],
    freight: d.freight ?? null,
    charges: storedCharges(d.charges, d.freight?.taxablePaise),
    totals: d.totals,
    missingHsn: Array.isArray(d.missingHsn) ? d.missingHsn : [],
    payments: Array.isArray(d.payments) ? d.payments : [],
    paidAtBillingPaise: Number(d.paidAtBillingPaise ?? 0),
    note: typeof d.note === "string" ? d.note : null,
    status: d.status === "CANCELLED" ? "CANCELLED" : "ACTIVE",
    cancel: d.cancel
      ? { reason: String(d.cancel.reason ?? ""), by: String(d.cancel.by?.name ?? "Someone"), day: String(d.cancel.day ?? ""), replacedBy: d.cancel.replacedBy?.saleId ? { saleId: String(d.cancel.replacedBy.saleId), invoiceNo: String(d.cancel.replacedBy.invoiceNo ?? "") } : null }
      : null,
    einvoice: toEInvoice(d.einvoice),
    outsideBill: d.outsideBill ? { recordedBy: String(d.outsideBill.recordedBy?.name ?? "") } : null,
    reusedNumber: d.reusedNumber ? { by: String(d.reusedNumber.by?.name ?? ""), reason: String(d.reusedNumber.reason ?? ""), skippedOn: String(d.reusedNumber.skippedOn ?? "") } : null,
    numbering: d.numbering?.skipped
      ? {
          chosenBy: String(d.numbering.chosenBy?.name ?? ""),
          reason: String(d.numbering.reason ?? ""),
          skipKind: d.numbering.skipKind === "OUTSIDE" || d.numbering.skipKind === "UNUSED" ? d.numbering.skipKind : null,
          skipped: d.numbering.skipped as SkippedRange,
        }
      : null,
    replaces: d.replaces?.saleId ? { saleId: String(d.replaces.saleId), invoiceNo: String(d.replaces.invoiceNo ?? ""), reason: String(d.replaces.reason ?? "") } : null,
    syncStatus: status(d.syncStatus),
    invoiceInBooks: d.syncStatus === "SYNCED" || (typeof d.hlInvoiceId === "string" && d.hlInvoiceId !== ""),
    hlSyncError: typeof d.hlSyncError === "string" ? d.hlSyncError : null,
    cancelSyncStatus: d.cancelSyncStatus ? status(d.cancelSyncStatus) : null,
    cancelSyncError: typeof d.cancelSyncError === "string" ? d.cancelSyncError : null,
    createdBy: String(d.createdBy?.name ?? "Someone"),
    createdAt: date(d.createdAt),
  };
}

/** Invoices dated in [from, to], newest first. */
export function watchSales(from: string, to: string, onChange: (rows: SaleRow[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "sales"), where("invoiceDate", ">=", from), where("invoiceDate", "<=", to), orderBy("invoiceDate", "desc")),
    (snap) =>
      onChange(
        snap.docs
          .filter((d) => d.data().deleted !== true && inSalesView(d.data()))
          .map((d) => toSale(d.id, d.data({ serverTimestamps: "estimate" })))
          .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceNo.localeCompare(a.invoiceNo, undefined, { numeric: true })),
      ),
    onError,
  );
}

/** A customer's invoices that aren't cancelled (to pick which one a payment is for). */
export function watchCustomerSales(entityId: string, onChange: (rows: SaleRow[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "sales"), where("customer.entityId", "==", entityId), where("status", "==", "ACTIVE")),
    (snap) =>
      onChange(
        snap.docs
          .filter((d) => d.data().deleted !== true && inSalesView(d.data()))
          .map((d) => toSale(d.id, d.data({ serverTimestamps: "estimate" })))
          .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.invoiceNo.localeCompare(b.invoiceNo, undefined, { numeric: true })),
      ),
    onError,
  );
}

export function watchSale(saleId: string, onChange: (row: SaleRow | null) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(doc(db, "sales", saleId), (snap) => onChange(snap.exists() ? toSale(snap.id, snap.data({ serverTimestamps: "estimate" })) : null), onError);
}

/**
 * A preview of the number the next invoice of a financial year will get ("TF/2026-27/0006"):
 * one more than the year's highest number. The real number is given when the sale is saved,
 * so two people billing at once may see the same preview. (Invoice dates no longer follow the
 * numbers — 22 Dec 2026 — so this goes by the number, not the date.)
 */
/** One financial year's number series: its prefix and the highest number used or skipped. */
export interface InvoiceSeries {
  fy: string;
  prefix: string;
  lastSeq: number;
  nextSeq: number;
  /** The number formats of the year (each number keeps the format of its time). */
  formats: SeriesFormats;
  /** The format the next invoice gets. */
  format: NumberFormat;
  /** The next invoice's number, or null when the format makes it too long. */
  nextNo: string | null;
  /** The invoice number for a running number of this year. */
  numberOf: (seq: number) => string;
}

const isFormat = (f: unknown): f is NumberFormat => {
  const x = f as NumberFormat | null;
  return !!x && typeof x.before === "string" && typeof x.between === "string" && typeof x.after === "string" && Number.isInteger(x.digits) && ["FULL", "SHORT", "COMPACT"].includes(x.year);
};

/**
 * The series counter (invoiceSeries/{fy}) — the true next number, even after an Admin
 * moved it ahead — and its formats. No doc yet = nothing billed this year: the next is 1,
 * in the company's chosen format (else the old "PREFIX/FY/0001" look).
 */
export function watchInvoiceSeries(fy: string, fallbackPrefix: string, companyFormat: NumberFormat | null | undefined, onChange: (s: InvoiceSeries | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "invoiceSeries", fy),
    (snap) => {
      const d = snap.data();
      const prefix = typeof d?.prefix === "string" && d.prefix ? d.prefix : fallbackPrefix;
      const lastSeq = Number.isInteger(d?.lastSeq) ? Number(d!.lastSeq) : 0;
      const stored = Array.isArray(d?.formats) ? (d!.formats as { fromSeq?: unknown; format?: unknown }[]).filter((x) => Number.isInteger(x?.fromSeq) && isFormat(x?.format)) : [];
      // A series from before formats existed keeps its old look; only a year with no series yet takes the company's format.
      const formats: SeriesFormats = stored.length
        ? (stored as SeriesFormats)
        : [{ fromSeq: 1, format: !snap.exists() && isFormat(companyFormat) ? companyFormat : legacyFormat(prefix) }];
      const numberOf = (seq: number) => {
        try {
          return numberAt(formats, fy, seq);
        } catch {
          return String(seq);
        }
      };
      let nextNo: string | null = null;
      try {
        nextNo = numberAt(formats, fy, lastSeq + 1);
      } catch {
        nextNo = null;
      }
      onChange({ fy, prefix, lastSeq, nextSeq: lastSeq + 1, formats, format: formatAt(formats, lastSeq + 1), nextNo, numberOf });
    },
    () => onChange(null),
  );
}

/** A line of the skip log (append-only; written by the server). */
export interface NumberEvent {
  id: string;
  /** SKIP = numbers jumped; RECORDED = an outside bill entered under its number; REUSED = a "not used" number given to an invoice after all. */
  kind: "SKIP" | "RECORDED" | "REUSED" | "FORMAT";
  /** For FORMAT: the number before and after the change (e.g. "TF/2026-27/0001" → "TL-26-27-00001"). */
  oldExample?: string;
  example?: string;
  via: "SETTINGS" | "INVOICE";
  /** What the skipped numbers were (OUTSIDE = issued outside this app; UNUSED = not used). */
  skipKind: "OUTSIDE" | "UNUSED" | null;
  fromSeq: number;
  toSeq: number;
  fromNo: string;
  toNo: string;
  count: number;
  reason: string;
  saleId: string | null;
  invoiceNo: string | null;
  byName: string;
  at: Date | null;
}

export function watchNumberEvents(fy: string, onChange: (e: NumberEvent[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "invoiceSeries", fy, "events"), orderBy("at", "desc")),
    (snap) =>
      onChange(
        snap.docs.map((x) => {
          const d = x.data();
          const recorded = d.kind === "RECORDED" || d.kind === "REUSED";
          return {
            id: x.id,
            kind: d.kind === "RECORDED" ? "RECORDED" : d.kind === "REUSED" ? "REUSED" : d.kind === "FORMAT" ? "FORMAT" : "SKIP",
            oldExample: typeof d.oldExample === "string" ? d.oldExample : undefined,
            example: typeof d.example === "string" ? d.example : undefined,
            via: d.via === "SETTINGS" ? "SETTINGS" : "INVOICE",
            skipKind: d.skipKind === "OUTSIDE" || d.skipKind === "UNUSED" ? d.skipKind : null,
            fromSeq: Number(recorded ? d.seq : d.fromSeq),
            toSeq: Number(recorded ? d.seq : d.toSeq),
            fromNo: String((recorded ? d.invoiceNo : d.fromNo) ?? ""),
            toNo: String((recorded ? d.invoiceNo : d.toNo) ?? ""),
            count: recorded ? 1 : Number(d.count ?? 0),
            reason: String(d.reason ?? ""),
            saleId: d.saleId ?? null,
            invoiceNo: d.invoiceNo ?? null,
            byName: String(d.by?.name ?? ""),
            at: d.at?.toDate?.() ?? null,
          };
        }),
      ),
    onError,
  );
}

/** Every invoice of a financial year, just its number and whether it was cancelled (for the number register). */
export function watchYearNumbers(fy: string, onChange: (rows: { seq: number; invoiceNo: string; cancelled: boolean; saleId: string }[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "sales"), where("fy", "==", fy)),
    (snap) =>
      onChange(
        snap.docs
          .map((x) => ({ seq: Number(x.data().seq), invoiceNo: String(x.data().invoiceNo ?? ""), cancelled: x.data().status === "CANCELLED", saleId: x.id }))
          .filter((r) => Number.isInteger(r.seq)),
      ),
    onError,
  );
}

/** Admin: the number format of a financial year, before its first invoice. */
export function setInvoiceFormat(fy: string, format: NumberFormat, reason: string) {
  return call<unknown, { nextNo: string }>("setNextInvoiceNumber", { action: "format", fy, format, reason });
}

/** Settings: move the next number forward (Admin); the numbers in between are skipped and logged. */
export function setNextInvoiceNumber(fy: string, nextSeq: number, reason: string, skipKind: "OUTSIDE" | "UNUSED") {
  return call<unknown, { nextNo: string; skipped: SkippedRange }>("setNextInvoiceNumber", { fy, nextSeq, reason, skipKind });
}

/** Who the seller is (null until an Admin fills it in). */
export function watchCompany(onChange: (c: CompanyProfile | null) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(doc(db, "officeSettings", "company"), (snap) => onChange(snap.exists() ? (snap.data() as CompanyProfile) : null), onError);
}

/**
 * Emulators only: true while they post to Technofluid's REAL books
 * (`npm run emulators:real-books`). Readable by Admin + Accounts; anyone else sees false.
 */
export function watchRealBooks(onChange: (on: boolean) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "officeSettings", "emulatorMode"),
    (snap) => onChange(snap.data()?.realBooks === true),
    () => onChange(false),
  );
}

async function call<Req, Res>(name: string, data: Req): Promise<Res> {
  try {
    return (await httpsCallable<Req, Res>(functions, name)(data)).data;
  } catch (error) {
    if (error instanceof FirebaseError && error.code === "functions/unavailable" && /books/i.test(error.message)) {
      throw new Error(error.message.replace(/\s*\[\d{3}\]$/, ""));
    }
    throw new Error(await friendlyError(error));
  }
}

export interface CreateSaleInput {
  customerEntityId: string;
  invoiceDate: string;
  lines: SaleLineInput[];
  /** Named charges before GST (freight, loading…); empty = none. */
  charges: Charge[];
  /** Their total, for a server from before named charges (it reads only this). */
  freightPaise: number;
  payments: SalePaymentInput[];
  note: string | null;
  /** Walk-in only: who bought (printed on the invoice). */
  walkInBuyer?: WalkInBuyer | null;
  dispatch?: SaleDispatch | null;
  shipTo?: SaleShipTo | null;
  /** Admin only: the running number chosen (null = the next one) and why numbers are skipped. */
  invoiceSeq?: number | null;
  /** Admin only: record a bill already issued outside the app under this number (skipped as OUTSIDE). */
  outsideSeq?: number | null;
  /** Admin only: use a number skipped as "not used" after all (same month), with the tick. */
  reuseSeq?: number | null;
  reuseConfirmed?: boolean;
  numberReason?: string;
  skipKind?: "OUTSIDE" | "UNUSED" | null;
  /** Invoicing a website order's dispatch (priced at the order's prices; linked both ways). */
  fromOrder?: { orderId: string; dispatchId: string } | { shipmentId: string } | null;
}

export interface CreateSaleResult {
  saleId: string;
  invoiceNo: string;
  grandTotalPaise: number;
  belowZero: { itemId: string; name: string; onHandMilli: number }[];
  missingHsn: string[];
  /** The numbers skipped when an Admin chose a number ahead (null = none). */
  skipped?: SkippedRange | null;
}

/** One request id per attempt the person makes — a double click or a retry can't bill twice. */
export function createSale(requestId: string, input: CreateSaleInput) {
  return call<unknown, CreateSaleResult>("createSale", { requestId, ...input });
}

export interface EditSaleResult extends CreateSaleResult {
  oldInvoiceNo: string;
  /** Money received on the old invoice that moved to the new one. */
  movedPaise: number;
}

/** Change an invoice: the old one is cancelled and a new number replaces it (with the stock and money). */
export function editSale(requestId: string, saleId: string, reason: string, input: CreateSaleInput) {
  return call<unknown, EditSaleResult>("editSale", { requestId, saleId, reason, sale: input });
}

export function cancelSale(saleId: string, reason: string) {
  return call<unknown, { saleId: string; invoiceNo: string }>("cancelSale", { requestId: newRequestId(), saleId, reason });
}

export function retrySaleSync(saleId: string) {
  return call<unknown, { saleId: string }>("retrySync", { kind: "sale", saleId });
}

export function saveCompanyProfile(p: Omit<CompanyProfile, "stateCode">) {
  return call<unknown, { saved: boolean; stateCode: string }>("saveCompanyProfile", p);
}
