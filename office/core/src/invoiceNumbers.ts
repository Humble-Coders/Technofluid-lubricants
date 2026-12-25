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
  /** The series' formats (when set); without them the old "PREFIX/FY/0001" look. */
  formats?: SeriesFormats | null;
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
    numberOfChoice(c, c.wantSeq);
  } catch {
    return fail("TOO_LONG");
  }
  const next = c.lastSeq + 1;
  if (c.wantSeq === next) return c.mustMove ? fail("SAME_AS_NEXT") : { code: null, skipped: null };
  const count = c.wantSeq - next;
  const reason = c.reason.trim();
  if (reason.length < MIN_NUMBER_REASON_LENGTH) return fail("NO_REASON");
  if (reason.length > MAX_NUMBER_REASON_LENGTH) return fail("REASON_TOO_LONG");
  if (c.skipKind !== "OUTSIDE" && c.skipKind !== "UNUSED") return fail("NO_SKIP_KIND");
  return {
    code: null,
    skipped: { fromSeq: next, toSeq: c.wantSeq - 1, fromNo: numberOfChoice(c, next), toNo: numberOfChoice(c, c.wantSeq - 1), count },
  };
}

/** "TF/2026-27/0008 to 0011 (4 numbers)" / "TF/2026-27/0008 (1 number)". */
export function skippedText(s: Pick<SkippedRange, "fromNo" | "toNo" | "count">): string {
  if (s.count === 1) return `${s.fromNo} (1 number)`;
  const tail = s.toNo.split("/").pop() ?? s.toNo;
  return `${s.fromNo} to ${tail} (${s.count.toLocaleString("en-IN")} numbers)`;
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
