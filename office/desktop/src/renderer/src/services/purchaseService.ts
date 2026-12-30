import { FirebaseError } from "firebase/app";
import { collection, doc, onSnapshot, orderBy, query, where, type DocumentData, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { storedCharges, type Charge } from "@technofluid/core";
import type { PricedPurchaseLine, PurchaseFreight, PurchaseLineInput, PurchasePaymentInput, PurchaseSupplyType, PurchaseTotals } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";
import type { SyncStatus } from "./moneyService";
import { newRequestId } from "./stockService";
import { inSalesView } from "./currentCompany";

/**
 * Purchases (supplier bills). Read straight from Firestore (Admin + Accounts, by the
 * rules); every change goes through a Cloud Function, which re-prices the bill (what the
 * app shows is a preview), numbers it PB/…, brings the stock in and posts it to the books.
 */

export interface PurchaseRow {
  id: string;
  ref: string;
  billNo: string;
  billDate: string;
  supplier: { entityId: string; name: string; gstin: string | null; stateCode: string | null };
  supplyType: PurchaseSupplyType;
  lines: (PricedPurchaseLine & { lineCostPaise?: number })[];
  freight: PurchaseFreight | null;
  /** Before-GST charges by name (older bills: one "Freight"). */
  charges: Charge[];
  /** After-GST charges (no GST on them). */
  afterGstCharges: Charge[];
  totals: PurchaseTotals;
  billTotalPaise: number;
  payments: { registerId: string; kind: "CASH" | "BANK"; name: string; amountPaise: number; hlTxnId: string | null; carried?: boolean }[];
  paidAtPurchasePaise: number;
  stockAlreadyCounted: boolean;
  note: string | null;
  status: "ACTIVE" | "CANCELLED";
  cancel: { reason: string; by: string; day: string; replacedBy: { purchaseId: string; ref: string } | null } | null;
  /** This bill replaced a changed one (22 Dec 2026). */
  replaces: { purchaseId: string; ref: string; reason: string } | null;
  syncStatus: SyncStatus;
  /** The bill itself is in the books (also true when a later payment couldn't be saved). */
  billInBooks: boolean;
  hlSyncError: string | null;
  cancelSyncStatus: SyncStatus | null;
  cancelSyncError: string | null;
  createdBy: string;
  createdAt: Date | null;
}

const date = (x: unknown): Date | null =>
  x && typeof (x as { toDate?: () => Date }).toDate === "function" ? (x as { toDate: () => Date }).toDate() : null;
const status = (x: unknown): SyncStatus => (x === "SYNCED" || x === "FAILED" ? x : "PENDING");

export function toPurchase(id: string, d: DocumentData): PurchaseRow {
  return {
    id,
    ref: String(d.ref ?? ""),
    billNo: String(d.billNo ?? ""),
    billDate: String(d.billDate ?? ""),
    supplier: { entityId: String(d.supplier?.entityId ?? ""), name: String(d.supplier?.name ?? ""), gstin: d.supplier?.gstin ?? null, stateCode: d.supplier?.stateCode ?? null },
    supplyType: d.supplyType === "INTER" || d.supplyType === "NONE" ? d.supplyType : "INTRA",
    lines: Array.isArray(d.lines) ? d.lines : [],
    freight: d.freight ?? null,
    charges: storedCharges(d.charges, d.freight?.taxablePaise),
    afterGstCharges: storedCharges(d.afterGstCharges, 0),
    totals: d.totals,
    billTotalPaise: Number(d.billTotalPaise ?? d.totals?.billTotalPaise ?? 0),
    payments: Array.isArray(d.payments) ? d.payments : [],
    paidAtPurchasePaise: Number(d.paidAtPurchasePaise ?? 0),
    stockAlreadyCounted: d.stockAlreadyCounted === true,
    note: typeof d.note === "string" ? d.note : null,
    status: d.status === "CANCELLED" ? "CANCELLED" : "ACTIVE",
    cancel: d.cancel
      ? { reason: String(d.cancel.reason ?? ""), by: String(d.cancel.by?.name ?? "Someone"), day: String(d.cancel.day ?? ""), replacedBy: d.cancel.replacedBy?.purchaseId ? { purchaseId: String(d.cancel.replacedBy.purchaseId), ref: String(d.cancel.replacedBy.ref ?? "") } : null }
      : null,
    replaces: d.replaces?.purchaseId ? { purchaseId: String(d.replaces.purchaseId), ref: String(d.replaces.ref ?? ""), reason: String(d.replaces.reason ?? "") } : null,
    syncStatus: status(d.syncStatus),
    billInBooks: d.syncStatus === "SYNCED" || (typeof d.hlTxnId === "string" && d.hlTxnId !== ""),
    hlSyncError: typeof d.hlSyncError === "string" ? d.hlSyncError : null,
    cancelSyncStatus: d.cancelSyncStatus ? status(d.cancelSyncStatus) : null,
    cancelSyncError: typeof d.cancelSyncError === "string" ? d.cancelSyncError : null,
    createdBy: String(d.createdBy?.name ?? "Someone"),
    createdAt: date(d.createdAt),
  };
}

/** Bills dated in [from, to], newest first. */
/** A supplier's bills that aren't cancelled (to pick which one a payment is for). */
export function watchSupplierPurchases(entityId: string, onChange: (rows: PurchaseRow[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "purchases"), where("supplier.entityId", "==", entityId), where("status", "==", "ACTIVE")),
    (snap) =>
      onChange(
        snap.docs
          .filter((d) => d.data().deleted !== true && inSalesView(d.data()))
          .map((d) => toPurchase(d.id, d.data({ serverTimestamps: "estimate" })))
          .sort((a, b) => a.billDate.localeCompare(b.billDate) || a.ref.localeCompare(b.ref, undefined, { numeric: true })),
      ),
    onError,
  );
}

export function watchPurchases(from: string, to: string, onChange: (rows: PurchaseRow[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "purchases"), where("billDate", ">=", from), where("billDate", "<=", to), orderBy("billDate", "desc")),
    (snap) =>
      onChange(
        snap.docs
          .filter((d) => d.data().deleted !== true && inSalesView(d.data()))
          .map((d) => toPurchase(d.id, d.data({ serverTimestamps: "estimate" })))
          .sort((a, b) => b.billDate.localeCompare(a.billDate) || b.ref.localeCompare(a.ref, undefined, { numeric: true })),
      ),
    onError,
  );
}

export function watchPurchase(id: string, onChange: (row: PurchaseRow | null) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(doc(db, "purchases", id), (snap) => onChange(snap.exists() ? toPurchase(snap.id, snap.data({ serverTimestamps: "estimate" })) : null), onError);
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

export interface CreatePurchaseInput {
  supplierEntityId: string;
  billNo: string;
  billDate: string;
  /** billText = the line's description as printed, when it was filled from a bill photo (the item chosen is remembered for next time). */
  lines: (PurchaseLineInput & { billText?: string })[];
  /** Named charges before GST (freight, loading…) and after GST (no GST); empty = none. */
  charges: Charge[];
  afterGstCharges: Charge[];
  /** The before-GST charges' total, for a server from before named charges (it reads only this). */
  freightPaise: number;
  roundOffPaise: number;
  /** The total printed on the supplier's bill — the save is refused unless ours matches. */
  supplierBillTotalPaise: number;
  payments: PurchasePaymentInput[];
  stockAlreadyCounted: boolean;
  note: string | null;
}

export interface CreatePurchaseResult {
  purchaseId: string;
  ref: string;
  billTotalPaise: number;
}

/** One request id per attempt the person makes — a double click or a retry can't record the bill twice. */
export function createPurchase(requestId: string, input: CreatePurchaseInput) {
  return call<unknown, CreatePurchaseResult>("createPurchase", { requestId, ...input });
}

/** Change a bill: the old one is cancelled and a new PB number replaces it (with the stock and money). */
export function editPurchase(requestId: string, purchaseId: string, reason: string, input: CreatePurchaseInput) {
  return call<unknown, CreatePurchaseResult & { oldRef: string; movedPaise: number }>("editPurchase", { requestId, purchaseId, reason, purchase: input });
}

export function cancelPurchase(purchaseId: string, reason: string) {
  return call<unknown, { purchaseId: string; ref: string; belowZero: { itemId: string; name: string; onHandMilli: number }[] }>("cancelPurchase", { requestId: newRequestId(), purchaseId, reason });
}

export function retryPurchaseSync(purchaseId: string) {
  return call<unknown, { purchaseId: string }>("retrySync", { kind: "purchase", purchaseId });
}
