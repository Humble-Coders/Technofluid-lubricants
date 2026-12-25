import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError, onCall} from "firebase-functions/v2/https";

import {requireRole} from "../auth/requireRole";
import {indiaToday} from "../stock/stockModel";
import {COMPANY_DOC, INVOICE_SERIES, OFFICE_SETTINGS, financialYear, invoiceNumber} from "./saleModel";

/**
 * Invoice numbers — choosing one (25 Dec 2026). The server's copy of
 * office/core/src/invoiceNumbers.ts; both run invoiceNumbers.cases.json. Keep in step.
 *
 * Numbers only go forward. An Admin may jump ahead — on an invoice (createSale /
 * editSale) or with "next number" in Settings (setNextInvoiceNumber) — and the numbers
 * in between are SKIPPED for ever. Every skip is written, append-only, to
 * invoiceSeries/{fy}/events with who, when, why and how; staff can read it, nobody can
 * change it (Firestore rules: no client writes).
 */

export const NUMBER_EVENTS = "events";
export const MAX_SKIP = 500;
export const MIN_NUMBER_REASON_LENGTH = 5;
export const MAX_NUMBER_REASON_LENGTH = 200;

export type NumberChoiceErrorCode = "NOT_A_NUMBER" | "ALREADY_USED" | "SAME_AS_NEXT" | "TOO_FAR" | "TOO_LONG" | "NO_REASON" | "REASON_TOO_LONG" | "NO_SKIP_KIND";

export const NUMBER_CHOICE_ERROR_TEXT: Record<NumberChoiceErrorCode, string> = {
  NOT_A_NUMBER: "Type the invoice number as a whole number, e.g. 12.",
  ALREADY_USED: "That number is already used or was skipped. Invoice numbers can only go forward, never back.",
  SAME_AS_NEXT: "That is already the next number. Nothing to change.",
  TOO_FAR: `That skips more than ${MAX_SKIP} numbers. Check for a typing mistake.`,
  TOO_LONG: "That number makes the invoice number longer than 16 characters, the GST limit.",
  NO_REASON: `Say why the numbers are skipped (at least ${MIN_NUMBER_REASON_LENGTH} letters). It is kept in the log.`,
  REASON_TOO_LONG: `Keep the reason under ${MAX_NUMBER_REASON_LENGTH} characters.`,
  NO_SKIP_KIND: "Say whether the skipped numbers were used outside this app (old software, hand-written bills) or not used at all.",
};

/**
 * What the skipped numbers were. OUTSIDE = real invoices made outside this app (old
 * software, a hand-written book): they count as ISSUED in GSTR-1 and must be in the
 * books. UNUSED = never used: they count as CANCELLED.
 */
export type SkipKind = "OUTSIDE" | "UNUSED";
export const SKIP_KIND_TEXT: Record<SkipKind, string> = {
  OUTSIDE: "Issued outside this app",
  UNUSED: "Not used",
};

export interface SkippedRange {fromSeq: number; toSeq: number; fromNo: string; toNo: string; count: number}

export interface NumberChoice {lastSeq: number; wantSeq: number; reason: string; prefix: string; fy: string; mustMove?: boolean; skipKind?: SkipKind | null}

export function checkNumberChoice(c: NumberChoice): {code: NumberChoiceErrorCode; skipped: null} | {code: null; skipped: SkippedRange | null} {
  const fail = (code: NumberChoiceErrorCode) => ({code, skipped: null} as const);
  if (!Number.isInteger(c.wantSeq) || c.wantSeq < 1) return fail("NOT_A_NUMBER");
  if (c.wantSeq <= c.lastSeq) return fail("ALREADY_USED");
  try {
    invoiceNumber(c.prefix, c.fy, c.wantSeq);
  } catch {
    return fail("TOO_LONG");
  }
  const next = c.lastSeq + 1;
  if (c.wantSeq === next) return c.mustMove ? fail("SAME_AS_NEXT") : {code: null, skipped: null};
  const count = c.wantSeq - next;
  if (count > MAX_SKIP) return fail("TOO_FAR");
  const reason = c.reason.trim();
  if (reason.length < MIN_NUMBER_REASON_LENGTH) return fail("NO_REASON");
  if (reason.length > MAX_NUMBER_REASON_LENGTH) return fail("REASON_TOO_LONG");
  if (c.skipKind !== "OUTSIDE" && c.skipKind !== "UNUSED") return fail("NO_SKIP_KIND");
  return {
    code: null,
    skipped: {fromSeq: next, toSeq: c.wantSeq - 1, fromNo: invoiceNumber(c.prefix, c.fy, next), toNo: invoiceNumber(c.prefix, c.fy, c.wantSeq - 1), count},
  };
}

// ─── Using a number skipped as "not used" (25 Dec 2026) ─────────────────────────

export type ReuseErrorCode = "NOT_SKIPPED_UNUSED" | "ALREADY_ON_INVOICE" | "OLD_MONTH" | "DATE_MONTH" | "NO_REASON" | "REASON_TOO_LONG" | "NOT_CONFIRMED";

export const REUSE_ERROR_TEXT: Record<ReuseErrorCode, string> = {
  NOT_SKIPPED_UNUSED: "Only a number skipped as \"not used\" can be used again this way.",
  ALREADY_ON_INVOICE: "That number is already on an invoice.",
  OLD_MONTH: "That number was skipped in an earlier month. That month's GSTR-1 may already show it as cancelled, so it can't be used now.",
  DATE_MONTH: "The invoice date must be in this month, the month the number was skipped.",
  NO_REASON: `Say why this skipped number is used after all (at least ${MIN_NUMBER_REASON_LENGTH} letters). It is kept in the log.`,
  REASON_TOO_LONG: `Keep the reason under ${MAX_NUMBER_REASON_LENGTH} characters.`,
  NOT_CONFIRMED: "Tick the box to confirm this number was skipped by mistake.",
};

export interface ReuseCheck {
  /** The skip the number falls in: its kind and the India date it was made (YYYY-MM-DD); null = none. */
  skip: { kind: SkipKind | null; day: string } | null;
  /** An invoice already has this number (active or cancelled). */
  onInvoice: boolean;
  /** Today and the invoice date (YYYY-MM-DD, India). */
  today: string;
  invoiceDate: string;
  reason: string;
  confirmed: boolean;
}

/**
 * Whether a number skipped as "not used" may be given to an invoice after all. Only in
 * the same calendar month the skip was made (that month's GSTR-1 isn't due till the
 * 11th of the next, so it can't have reported the number as cancelled yet), for an
 * invoice dated that month, with a reason and an explicit confirmation.
 */
export function reuseError(c: ReuseCheck): ReuseErrorCode | null {
  if (!c.skip || c.skip.kind !== "UNUSED") return "NOT_SKIPPED_UNUSED";
  if (c.onInvoice) return "ALREADY_ON_INVOICE";
  const month = (d: string) => d.slice(0, 7);
  if (month(c.skip.day) !== month(c.today)) return "OLD_MONTH";
  if (month(c.invoiceDate) !== month(c.today)) return "DATE_MONTH";
  const reason = c.reason.trim();
  if (reason.length < MIN_NUMBER_REASON_LENGTH) return "NO_REASON";
  if (reason.length > MAX_NUMBER_REASON_LENGTH) return "REASON_TOO_LONG";
  if (!c.confirmed) return "NOT_CONFIRMED";
  return null;
}

/** Throws the plain-words refusal for a number choice. */
export function refuseNumber(code: NumberChoiceErrorCode): never {
  throw new HttpsError(code === "ALREADY_USED" ? "failed-precondition" : "invalid-argument", NUMBER_CHOICE_ERROR_TEXT[code], {code});
}

/** One line of the skip log. */
export function skipEvent(
  s: SkippedRange,
  x: {fy: string; prefix: string; reason: string; kind: SkipKind; via: "SETTINGS" | "INVOICE"; by: {uid: string; name: string}; saleId?: string | null; invoiceNo?: string | null; lastSeqBefore: number},
) {
  return {
    kind: "SKIP", skipKind: x.kind, via: x.via, fy: x.fy, prefix: x.prefix,
    fromSeq: s.fromSeq, toSeq: s.toSeq, fromNo: s.fromNo, toNo: s.toNo, count: s.count,
    reason: x.reason.trim().replace(/\s+/g, " "),
    saleId: x.saleId ?? null, invoiceNo: x.invoiceNo ?? null,
    lastSeqBefore: x.lastSeqBefore,
    by: x.by, at: FieldValue.serverTimestamp(),
  };
}

/**
 * Settings → Invoice numbers → "Set the next number" (Admin): moves this or next
 * financial year's series forward; the numbers in between are skipped and logged.
 */
export const setNextInvoiceNumber = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const d = (request.data ?? {}) as Record<string, unknown>;
  const fy = typeof d.fy === "string" ? d.fy : "";
  const today = indiaToday();
  const thisFy = financialYear(today);
  const nextFy = financialYear(`${Number(thisFy.slice(0, 4)) + 1}-04-01`);
  if (fy !== thisFy && fy !== nextFy) throw new HttpsError("invalid-argument", `Only this financial year (${thisFy}) or the next (${nextFy}) can be changed.`);
  const wantSeq = typeof d.nextSeq === "number" ? d.nextSeq : NaN;
  const reason = typeof d.reason === "string" ? d.reason : "";
  const skipKind = d.skipKind === "OUTSIDE" || d.skipKind === "UNUSED" ? d.skipKind : null;

  const db = admin.firestore();
  const company = (await db.collection(OFFICE_SETTINGS).doc(COMPANY_DOC).get()).data();
  if (!company?.invoicePrefix) throw new HttpsError("failed-precondition", "Fill in the company details in Settings first.");
  const seriesRef = db.collection(INVOICE_SERIES).doc(fy);
  const by = {uid: caller.uid, name: caller.name};

  return db.runTransaction(async (tx) => {
    const series = (await tx.get(seriesRef)).data();
    const lastSeq = Number(series?.lastSeq ?? 0);
    const prefix = String(series?.prefix ?? company.invoicePrefix);
    const c = checkNumberChoice({lastSeq, wantSeq, reason, prefix, fy, mustMove: true, skipKind});
    if (c.code) refuseNumber(c.code);
    const skipped = c.skipped!;
    tx.set(seriesRef, {fy, prefix, lastSeq: wantSeq - 1, updatedAt: FieldValue.serverTimestamp()}, {merge: true});
    tx.create(seriesRef.collection(NUMBER_EVENTS).doc(), skipEvent(skipped, {fy, prefix, reason, kind: skipKind!, via: "SETTINGS", by, lastSeqBefore: lastSeq}));
    return {nextNo: invoiceNumber(prefix, fy, wantSeq), skipped};
  });
});
