/**
 * Invoice numbers — choosing one, and accounting for every number (25 Dec 2026).
 *
 * The law (CGST Rule 46(b)): one consecutive series per financial year, every number
 * unique, never reused. GSTR-1 Table 13 ("Documents issued") reports each series as
 * from – to, how many, how many cancelled. So:
 *
 *  - Numbers only go FORWARD. An Admin may jump ahead (on the invoice, or "next number"
 *    in Settings) — never back to a number already used or skipped.
 *  - Jumping ahead SKIPS the numbers in between, for ever. Each skip is recorded with
 *    who, when and why, and the skipped numbers count as cancelled in Table 13.
 *  - Every number from the first to the last is then either an invoice (active or
 *    cancelled) or a recorded skip. `numberRegister` checks that and reports any gap.
 *
 * Pure. Mirrored in firebase/functions/src/sales/invoiceNumbers.ts; both run
 * invoiceNumbers.cases.json so the two can't drift.
 */
import { invoiceNumber } from "./sale";

/** The biggest jump at once (catches a typing slip like 1000 for 0010). */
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

export interface SkippedRange {
  fromSeq: number;
  toSeq: number;
  fromNo: string;
  toNo: string;
  count: number;
}

export interface NumberChoice {
  /** The series' highest number used or skipped so far (0 = none yet). */
  lastSeq: number;
  /** The number wanted (its running number: 12 for TF/2026-27/0012). */
  wantSeq: number;
  reason: string;
  prefix: string;
  fy: string;
  /** Settings' "next number" must move it; on an invoice the next number is simply fine. */
  mustMove?: boolean;
  /** Needed when numbers are skipped. */
  skipKind?: SkipKind | null;
}

/**
 * Whether `wantSeq` may be used, and the numbers it would skip. An error code, or the
 * skip (null when it is simply the next number).
 */
export function checkNumberChoice(c: NumberChoice): { code: NumberChoiceErrorCode; skipped: null } | { code: null; skipped: SkippedRange | null } {
  const fail = (code: NumberChoiceErrorCode) => ({ code, skipped: null }) as const;
  if (!Number.isInteger(c.wantSeq) || c.wantSeq < 1) return fail("NOT_A_NUMBER");
  if (c.wantSeq <= c.lastSeq) return fail("ALREADY_USED");
  try {
    invoiceNumber(c.prefix, c.fy, c.wantSeq);
  } catch {
    return fail("TOO_LONG");
  }
  const next = c.lastSeq + 1;
  if (c.wantSeq === next) return c.mustMove ? fail("SAME_AS_NEXT") : { code: null, skipped: null };
  const count = c.wantSeq - next;
  if (count > MAX_SKIP) return fail("TOO_FAR");
  const reason = c.reason.trim();
  if (reason.length < MIN_NUMBER_REASON_LENGTH) return fail("NO_REASON");
  if (reason.length > MAX_NUMBER_REASON_LENGTH) return fail("REASON_TOO_LONG");
  if (c.skipKind !== "OUTSIDE" && c.skipKind !== "UNUSED") return fail("NO_SKIP_KIND");
  return {
    code: null,
    skipped: { fromSeq: next, toSeq: c.wantSeq - 1, fromNo: invoiceNumber(c.prefix, c.fy, next), toNo: invoiceNumber(c.prefix, c.fy, c.wantSeq - 1), count },
  };
}

/** "TF/2026-27/0008 to 0011 (4 numbers)" / "TF/2026-27/0008 (1 number)". */
export function skippedText(s: Pick<SkippedRange, "fromNo" | "toNo" | "count">): string {
  if (s.count === 1) return `${s.fromNo} (1 number)`;
  const tail = s.toNo.split("/").pop() ?? s.toNo;
  return `${s.fromNo} to ${tail} (${s.count} numbers)`;
}

export interface RegisterInvoice {
  seq: number;
  cancelled: boolean;
}

export interface NumberRegister {
  /** First and last number of the series this year; null = nothing issued yet. */
  fromSeq: number | null;
  toSeq: number | null;
  total: number;
  /** Cancelled invoices + numbers skipped as not used (both "cancelled" in GSTR-1 Table 13). */
  cancelled: number;
  cancelledInvoices: number;
  /** Skipped as not used. */
  skipped: number;
  /** Skipped because they were issued outside this app (count as issued). */
  outside: number;
  /** Issued and standing (total − cancelled): invoices here + numbers issued outside. */
  net: number;
  /** Numbers in the range with no invoice and no recorded skip — should always be empty. */
  unaccounted: number[];
  /** A number used by two invoices — should never happen. */
  duplicates: number[];
}

/**
 * Accounts for every number of one series: what GSTR-1 Table 13 needs, plus a check
 * that nothing is missing or doubled. `lastSeq` = the series' counter (it can be past
 * the last invoice when the next number was moved ahead in Settings).
 */
export function numberRegister(invoices: readonly RegisterInvoice[], skips: readonly { fromSeq: number; toSeq: number; kind?: SkipKind | null }[], lastSeq: number): NumberRegister {
  const seen = new Map<number, number>();
  for (const i of invoices) seen.set(i.seq, (seen.get(i.seq) ?? 0) + 1);
  const skipped = new Set<number>();
  const outsideSet = new Set<number>();
  for (const s of skips) for (let n = s.fromSeq; n <= s.toSeq; n++) (s.kind === "OUTSIDE" ? outsideSet : skipped).add(n);
  const top = Math.max(lastSeq, ...invoices.map((i) => i.seq), ...[...skipped], ...[...outsideSet], 0);
  if (top === 0) return { fromSeq: null, toSeq: null, total: 0, cancelled: 0, cancelledInvoices: 0, skipped: 0, outside: 0, net: 0, unaccounted: [], duplicates: [] };
  const unaccounted: number[] = [];
  for (let n = 1; n <= top; n++) if (!seen.has(n) && !skipped.has(n) && !outsideSet.has(n)) unaccounted.push(n);
  const cancelledInvoices = invoices.filter((i) => i.cancelled).length;
  const skippedCount = [...skipped].filter((n) => !seen.has(n)).length;
  const outside = [...outsideSet].filter((n) => !seen.has(n) && !skipped.has(n)).length;
  const total = top;
  const cancelled = cancelledInvoices + skippedCount + unaccounted.length;
  return {
    fromSeq: 1,
    toSeq: top,
    total,
    cancelled,
    cancelledInvoices,
    skipped: skippedCount,
    outside,
    net: total - cancelled,
    unaccounted,
    duplicates: [...seen].filter(([, k]) => k > 1).map(([n]) => n),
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
