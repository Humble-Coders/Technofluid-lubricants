import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";
import { currentCompanyId } from "./currentCompany";

/**
 * Matching payments to bills (Sharnya, 30 Dec 2026): which invoices a payment on account paid,
 * or which of a supplier's bills a payout paid. Kept in Humble Ledger; nothing is posted.
 */
export type MatchSide = "invoices" | "bills";

export interface OpenPayment {
  txnId: string;
  date: string | null;
  label: string;
  amountPaise: number;
  leftPaise: number;
}
export interface OpenDocument {
  id: string;
  number: string | null;
  date: string | null;
  duePaise: number;
  /** Our sale / purchase id, to open it. */
  recordId: string | null;
}
export interface MatchEvent {
  action: "ALLOCATE" | "REMOVE";
  date: string | null;
  txnId: string | null;
  payment: string | null;
  lines: { docId: string; number: string | null; amountPaise: number }[];
  reason: string | null;
}
export interface MatchSideData {
  availablePaise: number;
  payments: OpenPayment[];
  documents: OpenDocument[];
  history: MatchEvent[];
}
export interface OpenItems {
  inBooks: boolean;
  invoices: MatchSideData | null;
  bills: MatchSideData | null;
}

async function call<Res>(name: string, data: Record<string, unknown>): Promise<Res> {
  try {
    return (await httpsCallable<Record<string, unknown>, Res>(functions, name)({ ...data, companyId: currentCompanyId() })).data;
  } catch (error) {
    throw new Error(await friendlyError(error));
  }
}

const requestId = () => crypto.randomUUID().replace(/-/g, "");

export const getOpenItems = (entityId: string) => call<OpenItems>("getOpenItems", { entityId });

export const matchPayments = (entityId: string, side: MatchSide, txnId: string, lines: { docId: string; amountPaise: number }[]) =>
  call<{ ok: true; matchedPaise: number }>("matchPayments", { entityId, side, txnId, lines, requestId: requestId() });

export const unmatchPayment = (entityId: string, side: MatchSide, txnId: string, docId: string, reason: string) =>
  call<{ ok: true }>("unmatchPayment", { entityId, side, txnId, docId, reason, requestId: requestId() });
