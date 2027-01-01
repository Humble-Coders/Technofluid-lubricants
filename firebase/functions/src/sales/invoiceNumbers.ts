import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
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
/** A jump this big or bigger gets an extra "check the number" caution in the app (never refused). */
export const BIG_SKIP = 100;
export const MIN_NUMBER_REASON_LENGTH = 5;
export const MAX_NUMBER_REASON_LENGTH = 200;

export type NumberChoiceErrorCode = "NOT_A_NUMBER" | "ALREADY_USED" | "SAME_AS_NEXT" | "TOO_LONG" | "NO_REASON" | "REASON_TOO_LONG" | "NO_SKIP_KIND";

export const NUMBER_CHOICE_ERROR_TEXT: Record<NumberChoiceErrorCode, string> = {
  NOT_A_NUMBER: "Type the invoice number as a whole number, e.g. 12.",
  ALREADY_USED: "That number is already used or skipped, so it can't be chosen here. Type a number bigger than the next one.",
  SAME_AS_NEXT: "That is already the next number. Nothing to change.",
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

export interface NumberChoice {lastSeq: number; wantSeq: number; reason: string; prefix: string; fy: string; formats?: SeriesFormats | null; mustMove?: boolean; skipKind?: SkipKind | null}

export function checkNumberChoice(c: NumberChoice): {code: NumberChoiceErrorCode; skipped: null} | {code: null; skipped: SkippedRange | null} {
  const fail = (code: NumberChoiceErrorCode) => ({code, skipped: null} as const);
  if (!Number.isInteger(c.wantSeq) || c.wantSeq < 1) return fail("NOT_A_NUMBER");
  if (c.wantSeq <= c.lastSeq) return fail("ALREADY_USED");
  try {
    numberOfChoice(c, c.wantSeq);
  } catch {
    return fail("TOO_LONG");
  }
  const next = c.lastSeq + 1;
  if (c.wantSeq === next) return c.mustMove ? fail("SAME_AS_NEXT") : {code: null, skipped: null};
  const count = c.wantSeq - next;
  const reason = c.reason.trim();
  if (reason.length < MIN_NUMBER_REASON_LENGTH) return fail("NO_REASON");
  if (reason.length > MAX_NUMBER_REASON_LENGTH) return fail("REASON_TOO_LONG");
  if (c.skipKind !== "OUTSIDE" && c.skipKind !== "UNUSED") return fail("NO_SKIP_KIND");
  return {
    code: null,
    skipped: {fromSeq: next, toSeq: c.wantSeq - 1, fromNo: numberOfChoice(c, next), toNo: numberOfChoice(c, c.wantSeq - 1), count},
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
 * Settings → Invoice numbers → "Set the next number" (Admin, or the "Choose invoice numbers"
 * right, 1 Jan 2027): moves this or next financial year's series forward; the numbers in
 * between are skipped and logged. Changing the number FORMAT stays Admin only.
 */
export const setNextInvoiceNumber = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "invoiceNumbers");
  const d = (request.data ?? {}) as Record<string, unknown>;
  if (d.action === "format" && !caller.isAdmin) throw new HttpsError("permission-denied", "Only an Admin can change the number format.");
  const fy = typeof d.fy === "string" ? d.fy : "";
  const today = indiaToday();
  const thisFy = financialYear(today);
  const nextFy = financialYear(`${Number(thisFy.slice(0, 4)) + 1}-04-01`);
  if (fy !== thisFy && fy !== nextFy) throw new HttpsError("invalid-argument", `Only this financial year (${thisFy}) or the next (${nextFy}) can be changed.`);
  const wantSeq = typeof d.nextSeq === "number" ? d.nextSeq : NaN;
  const reason = typeof d.reason === "string" ? d.reason : "";
  const skipKind = d.skipKind === "OUTSIDE" || d.skipKind === "UNUSED" ? d.skipKind : null;

  const db = admin.firestore();
  const companyRef = db.collection(OFFICE_SETTINGS).doc(COMPANY_DOC);
  const company = (await companyRef.get()).data();
  if (!company?.invoicePrefix) throw new HttpsError("failed-precondition", "Fill in the company details in Settings first.");
  const seriesRef = db.collection(INVOICE_SERIES).doc(fy);
  const by = {uid: caller.uid, name: caller.name};

  // action "format": the number format of a financial year, chosen before its first
  // invoice (when starting to use the app, or at the start of a new year; 25 Dec 2026).
  // It applies to the whole year, so the year stays one series. Also the company's format
  // for years to come.
  if (d.action === "format") {
    const raw = (d.format ?? {}) as Record<string, unknown>;
    const format: NumberFormat = {
      before: String(raw.before ?? "").toUpperCase(),
      year: (["FULL", "SHORT", "COMPACT"].includes(String(raw.year)) ? raw.year : "") as YearStyle,
      between: String(raw.between ?? "").toUpperCase(),
      digits: Number(raw.digits),
      after: String(raw.after ?? "").toUpperCase(),
    };
    const fcode = formatError(format, fy);
    if (fcode) throw new HttpsError("invalid-argument", FORMAT_ERROR_TEXT[fcode], {code: fcode});
    if (reason.trim().length < MIN_NUMBER_REASON_LENGTH) throw new HttpsError("invalid-argument", `Say why the format changes (at least ${MIN_NUMBER_REASON_LENGTH} letters). It is kept in the log.`, {code: "NO_REASON"});
    return db.runTransaction(async (tx) => {
      const series = (await tx.get(seriesRef)).data();
      const lastSeq = Number(series?.lastSeq ?? 0);
      const anyInvoice = !(await tx.get(db.collection("sales").where("fy", "==", fy).limit(1))).empty;
      if (anyInvoice) {
        throw new HttpsError("failed-precondition", `The format can only be chosen before the first invoice of the year. ${fy} already has invoices; choose the format for ${nextFy} before its first invoice.`, {code: "HAS_INVOICES"});
      }
      const formats = seriesFormats(series, company);
      const current = formatAt(formats, lastSeq + 1);
      if (sameFormat(current, format)) throw new HttpsError("invalid-argument", FORMAT_ERROR_TEXT.SAME_FORMAT, {code: "SAME_FORMAT"});
      // No invoice yet: the format covers the whole year (skipped numbers included).
      const fromSeq = 1;
      const next: SeriesFormats = [{fromSeq, format}];
      const example = formatNumber(format, fy, lastSeq + 1);
      tx.set(seriesRef, {fy, prefix: String(series?.prefix ?? company.invoicePrefix), lastSeq, formats: next, updatedAt: FieldValue.serverTimestamp()}, {merge: true});
      tx.set(companyRef, {invoiceFormat: format, updatedAt: FieldValue.serverTimestamp()}, {merge: true});
      tx.create(seriesRef.collection(NUMBER_EVENTS).doc(), {
        kind: "FORMAT", fy, fromSeq, oldFormat: formatText(current), newFormat: formatText(format), oldExample: formatNumber(current, fy, lastSeq + 1), example,
        reason: reason.trim().replace(/\s+/g, " "), by, at: FieldValue.serverTimestamp(),
      });
      return {nextNo: example};
    });
  }

  return db.runTransaction(async (tx) => {
    const series = (await tx.get(seriesRef)).data();
    const lastSeq = Number(series?.lastSeq ?? 0);
    const prefix = String(series?.prefix ?? company.invoicePrefix);
    const formats = seriesFormats(series, company);
    const c = checkNumberChoice({lastSeq, wantSeq, reason, prefix, fy, formats, mustMove: true, skipKind});
    if (c.code) refuseNumber(c.code);
    const skipped = c.skipped!;
    tx.set(seriesRef, {fy, prefix, lastSeq: wantSeq - 1, formats, updatedAt: FieldValue.serverTimestamp()}, {merge: true});
    tx.create(seriesRef.collection(NUMBER_EVENTS).doc(), skipEvent(skipped, {fy, prefix, reason, kind: skipKind!, via: "SETTINGS", by, lastSeqBefore: lastSeq}));
    return {nextNo: numberAt(formats, fy, wantSeq), skipped};
  });
});

// ─── The number's format (25 Dec 2026) ──────────────────────────────────────────

/** How the year is written: 2026-27, 26-27 or 2627. */
export type YearStyle = "FULL" | "SHORT" | "COMPACT";

/** An invoice number's look: [before][year][between][running number, padded][after]. */
export interface NumberFormat {
  before: string;
  year: YearStyle;
  between: string;
  digits: number;
  after: string;
}

/** Which format a series uses from which running number on (oldest first). */
export type SeriesFormats = { fromSeq: number; format: NumberFormat }[];

export const MIN_FORMAT_DIGITS = 3;
export const MAX_FORMAT_DIGITS = 6;

/** The format numbers had before formats could be chosen: "TF/2026-27/0001". */
export const legacyFormat = (prefix: string): NumberFormat => ({ before: `${prefix}/`, year: "FULL", between: "/", digits: 4, after: "" });

const yearText = (style: YearStyle, fy: string) => (style === "SHORT" ? fy.slice(2) : style === "COMPACT" ? `${fy.slice(2, 4)}${fy.slice(5, 7)}` : fy);

/** The number for a running number in a format. Throws when it breaks the GST rules (16 characters; A-Z 0-9 / -). */
export function formatNumber(f: NumberFormat, fy: string, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) throw new RangeError(`Bad invoice sequence ${seq}`);
  const n = `${f.before}${yearText(f.year, fy)}${f.between}${String(seq).padStart(f.digits, "0")}${f.after}`;
  if (n.length > 16) throw new RangeError(`Invoice number ${n} is longer than 16 characters`);
  if (!/^[A-Z1-9][A-Z0-9/-]*$/.test(n)) throw new RangeError(`Invoice number ${n} has characters GST doesn't allow`);
  return n;
}

export type FormatErrorCode = "BAD_CHARS" | "BAD_DIGITS" | "BAD_YEAR" | "BAD_START" | "TOO_LONG" | "SAME_FORMAT";

export const FORMAT_ERROR_TEXT: Record<FormatErrorCode, string> = {
  BAD_CHARS: "Use only capital letters, numbers, / and -.",
  BAD_DIGITS: `The running number needs ${MIN_FORMAT_DIGITS} to ${MAX_FORMAT_DIGITS} digits.`,
  BAD_YEAR: "Choose how the year is written.",
  BAD_START: "The number can't start with 0, / or -.",
  TOO_LONG: "Too long: GST allows at most 16 characters.",
  SAME_FORMAT: "That is already the format.",
};

/** The first problem with a format, or null. It must fit 16 characters up to its biggest running number. */
export function formatError(f: NumberFormat, fy: string): FormatErrorCode | null {
  if (f.year !== "FULL" && f.year !== "SHORT" && f.year !== "COMPACT") return "BAD_YEAR";
  if (!Number.isInteger(f.digits) || f.digits < MIN_FORMAT_DIGITS || f.digits > MAX_FORMAT_DIGITS) return "BAD_DIGITS";
  for (const part of [f.before, f.between, f.after]) if (typeof part !== "string" || !/^[A-Z0-9/-]*$/.test(part)) return "BAD_CHARS";
  const longest = `${f.before}${yearText(f.year, fy)}${f.between}${"9".repeat(f.digits)}${f.after}`;
  if (longest.length > 16) return "TOO_LONG";
  if (!/^[A-Z1-9]/.test(longest)) return "BAD_START";
  return null;
}

export const sameFormat = (a: NumberFormat, b: NumberFormat) => a.before === b.before && a.year === b.year && a.between === b.between && a.digits === b.digits && a.after === b.after;

/** The format in force for a running number. */
export function formatAt(formats: SeriesFormats, seq: number): NumberFormat {
  let f = formats[0]!.format;
  for (const x of formats) if (x.fromSeq <= seq) f = x.format;
  return f;
}

/** The invoice number for a running number in a series (each number keeps the format of its time). */
export const numberAt = (formats: SeriesFormats, fy: string, seq: number): string => formatNumber(formatAt(formats, seq), fy, seq);

/** The series' parts by format, for GSTR-1 Table 13 (one row per format): [fromSeq, toSeq, format]. */
export function formatSegments(formats: SeriesFormats, lastSeq: number): { fromSeq: number; toSeq: number; format: NumberFormat }[] {
  const out: { fromSeq: number; toSeq: number; format: NumberFormat }[] = [];
  formats.forEach((x, i) => {
    const end = i + 1 < formats.length ? formats[i + 1]!.fromSeq - 1 : lastSeq;
    if (end >= x.fromSeq) out.push({ fromSeq: x.fromSeq, toSeq: end, format: x.format });
  });
  return out;
}

/** A number for a choice: in the series' format when it has one, else the old look. */
export const numberOfChoice = (c: Pick<NumberChoice, "prefix" | "fy" | "formats">, seq: number): string =>
  c.formats && c.formats.length ? numberAt(c.formats, c.fy, seq) : invoiceNumber(c.prefix, c.fy, seq);

const isFormat = (f: unknown): f is NumberFormat => {
  const x = f as NumberFormat | null;
  return !!x && typeof x.before === "string" && typeof x.between === "string" && typeof x.after === "string" && Number.isInteger(x.digits) && ["FULL", "SHORT", "COMPACT"].includes(x.year);
};

/**
 * A series' formats: what it stored; a series from before formats existed keeps the old
 * "PREFIX/FY/0001" look (its invoices already have it); only a year with no series yet
 * takes the company's chosen format (else the old look).
 */
export function seriesFormats(series: Record<string, unknown> | undefined, company: Record<string, unknown> | undefined, prefixOverride?: string): SeriesFormats {
  if (prefixOverride) return [{fromSeq: 1, format: legacyFormat(prefixOverride)}];
  const stored = Array.isArray(series?.formats) ? (series!.formats as {fromSeq?: unknown; format?: unknown}[]).filter((x) => Number.isInteger(x?.fromSeq) && isFormat(x?.format)) as SeriesFormats : [];
  if (stored.length) return stored;
  if (series) return [{fromSeq: 1, format: legacyFormat(String(series.prefix ?? company?.invoicePrefix ?? "TF"))}];
  if (isFormat(company?.invoiceFormat)) return [{fromSeq: 1, format: company!.invoiceFormat as NumberFormat}];
  return [{fromSeq: 1, format: legacyFormat(String(company?.invoicePrefix ?? "TF"))}];
}

/** "TF/[2026-27]/[0001]": a format in words, for the log. */
export const formatText = (f: NumberFormat) => `${f.before}[${f.year === "SHORT" ? "26-27" : f.year === "COMPACT" ? "2627" : "2026-27"}]${f.between}[${"0".repeat(f.digits)}]${f.after}`;
