import { AlertTriangle, X } from "lucide-react";
import clsx from "clsx";
import { BIG_SKIP, checkNumberChoice, invoiceNumber, MAX_NUMBER_REASON_LENGTH, NUMBER_CHOICE_ERROR_TEXT, REUSE_ERROR_TEXT, reuseError, skippedText, type SkipKind, type SkippedRange } from "@technofluid/core";
import { Checkbox } from "@/components/ui";
import type { UnusedSkip } from "@/hooks/useSales";
import { Field, IconButton, Input } from "@/components/ui";
import type { InvoiceSeries } from "@/services/saleService";

/** What the Admin typed: the running number ("" = the next one) and the reason for a skip. */
export interface NumberChoiceState {
  open: boolean;
  seq: string;
  reason: string;
  kind: SkipKind | null;
  /** Using a number skipped as "not used": the Admin's tick that it was skipped by mistake. */
  confirmed: boolean;
}

export const NO_CHOICE: NumberChoiceState = { open: false, seq: "", reason: "", kind: null, confirmed: false };

/** For using a number skipped as "not used": those numbers, today and the invoice date. */
export interface ReuseContext {
  unused: Map<number, UnusedSkip>;
  today: string;
  invoiceDate: string;
}

const dayText = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "an earlier day");

/** What each kind of skip means, in the words shown on the cards. */
export const SKIP_KIND_CARDS: Record<SkipKind, { title: string; note: string }> = {
  OUTSIDE: {
    title: "Issued outside this app",
    note: "Old software or hand-written bills. They count as issued in GSTR-1. Enter each bill here later with \"Enter a bill issued outside the app\"; a new invoice can't take these numbers.",
  },
  UNUSED: {
    title: "Not used",
    note: "No bill has these numbers. They count as cancelled in GSTR-1. Until the end of this month an Admin can still give one to an invoice (with a reason); after that, never.",
  },
};

/** Two cards to say what the skipped numbers were (needed for GSTR-1). */
export function SkipKindPicker({ value, onChange }: { value: SkipKind | null; onChange: (k: SkipKind) => void }) {
  return (
    <div role="radiogroup" aria-label="What were the skipped numbers?" className="grid gap-2 sm:grid-cols-2">
      {(["OUTSIDE", "UNUSED"] as const).map((k) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={clsx("flex items-start gap-2 rounded-control border p-3 text-left", value === k ? "border-accent bg-accent-50" : "border-line hover:border-line-strong")}
        >
          <span className={clsx("mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border", value === k ? "border-accent" : "border-line-strong")} aria-hidden>
            {value === k ? <span className="size-2 rounded-full bg-accent" /> : null}
          </span>
          <span>
            <span className="block text-body font-medium text-ink">{SKIP_KIND_CARDS[k].title}</span>
            <span className="block text-caption text-ink-muted">{SKIP_KIND_CARDS[k].note}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * The number the invoice will get, and what choosing it does: null = the next number;
 * else the chosen running number, the numbers it skips, and the first problem (if any).
 */
export function readChoice(
  c: NumberChoiceState,
  series: InvoiceSeries | null,
  reuse?: ReuseContext,
): { seq: number | null; no: string | null; skipped: SkippedRange | null; problem: string | null; reuse: UnusedSkip | null } {
  if (!c.open || !c.seq.trim() || !series) return { seq: null, no: series?.nextNo ?? null, skipped: null, problem: null, reuse: null };
  const want = /^\d+$/.test(c.seq.trim()) ? Number(c.seq.trim()) : NaN;
  // Going back to a number skipped as "not used" (same month, reason, tick).
  const skip = reuse && want <= series.lastSeq ? reuse.unused.get(want) : undefined;
  if (skip && reuse) {
    const code = reuseError({ skip: { kind: "UNUSED", day: skip.day }, onInvoice: false, today: reuse.today, invoiceDate: reuse.invoiceDate, reason: c.reason, confirmed: c.confirmed });
    const no = invoiceNumber(series.prefix, series.fy, want);
    if (code === "NO_REASON" || code === "REASON_TOO_LONG" || code === "NOT_CONFIRMED") return { seq: want, no, skipped: null, problem: REUSE_ERROR_TEXT[code], reuse: skip };
    if (code) return { seq: null, no: series.nextNo, skipped: null, problem: REUSE_ERROR_TEXT[code], reuse: skip };
    return { seq: want, no, skipped: null, problem: null, reuse: skip };
  }
  const r = checkNumberChoice({ lastSeq: series.lastSeq, wantSeq: want, reason: c.reason, prefix: series.prefix, fy: series.fy, skipKind: c.kind });
  let no: string | null = null;
  try {
    no = invoiceNumber(series.prefix, series.fy, want);
  } catch {
    no = null;
  }
  // Only the reason or the kind missing: the number itself is fine, so show it (saving waits).
  if (r.code === "NO_REASON" || r.code === "NO_SKIP_KIND" || r.code === "REASON_TOO_LONG") return { seq: want, no, skipped: null, problem: NUMBER_CHOICE_ERROR_TEXT[r.code], reuse: null };
  if (r.code) return { seq: null, no: series.nextNo, skipped: null, problem: NUMBER_CHOICE_ERROR_TEXT[r.code], reuse: null };
  return { seq: want === series.nextSeq ? null : want, no, skipped: r.skipped, problem: null, reuse: null };
}

/**
 * Admin: choose this invoice's number. Only forward; the numbers jumped are skipped for
 * ever, logged with the reason, and count as cancelled in GSTR-1 (Documents issued).
 */
export function InvoiceNumberChoice({
  series,
  value,
  onChange,
  reuse,
}: {
  series: InvoiceSeries | null;
  value: NumberChoiceState;
  onChange: (v: NumberChoiceState) => void;
  reuse?: ReuseContext;
}) {
  if (!value.open || !series) return null;
  const want = /^\d+$/.test(value.seq.trim()) ? Number(value.seq.trim()) : NaN;
  const reusing = reuse && want <= series.lastSeq ? (reuse.unused.get(want) ?? null) : null;
  const reuseBlock = reusing && reuse ? reuseError({ skip: { kind: "UNUSED", day: reusing.day }, onInvoice: false, today: reuse.today, invoiceDate: reuse.invoiceDate, reason: "reason given", confirmed: true }) : null;
  // Checked as if the reason and kind were given, to show the skip while they're typed.
  const check = value.seq.trim() ? checkNumberChoice({ lastSeq: series.lastSeq, wantSeq: want, reason: "reason given", prefix: series.prefix, fy: series.fy, skipKind: "UNUSED" }) : null;
  const skipped = check && !check.code ? check.skipped : null;
  const typedProblem = reusing ? (reuseBlock ? REUSE_ERROR_TEXT[reuseBlock] : null) : check?.code ? NUMBER_CHOICE_ERROR_TEXT[check.code] : null;
  // Only numbers skipped as "not used" THIS month can still be used.
  const reusable = reuse ? [...reuse.unused.entries()].filter(([n, k]) => n < series.nextSeq && k.day.slice(0, 7) === reuse.today.slice(0, 7)).map(([n]) => n).sort((a, b) => a - b) : [];
  const reasonShort = skipped && value.reason.trim().length > 0 && value.reason.trim().length < 5;
  return (
    <div className="mt-3 max-w-2xl rounded-card border border-line bg-surface-raised p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-body font-medium text-ink">Choose the invoice number</p>
          <p className="text-caption text-ink-muted">
            The next number is <span className="num font-medium text-ink">{series.nextNo}</span>. Type a bigger number to jump ahead.
            {reusable.length ? (
              <> Or use one skipped as &quot;not used&quot; this month: {reusable.map((n) => String(n).padStart(4, "0")).join(", ")}.</>
            ) : null}
          </p>
        </div>
        <IconButton size="sm" label="Use the next number" onClick={() => onChange(NO_CHOICE)}>
          <X />
        </IconButton>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Field label="Invoice number" htmlFor="ns-number">
          <div className="flex items-center gap-1">
            <span className="num text-body text-ink-muted">
              {series.prefix}/{series.fy}/
            </span>
            <Input
              id="ns-number"
              value={value.seq}
              onChange={(e) => onChange({ ...value, seq: e.target.value.replace(/[^\d]/g, "").slice(0, 6) })}
              inputMode="numeric"
              placeholder={String(series.nextSeq).padStart(4, "0")}
              className="num w-24"
              autoFocus
            />
          </div>
        </Field>
        {value.seq.trim() && want !== series.nextSeq ? (
          <button type="button" className="mb-2 rounded text-caption font-medium text-accent hover:underline" onClick={() => onChange({ ...value, seq: "", reason: "", kind: null, confirmed: false })}>
            Use the next number ({String(series.nextSeq).padStart(4, "0")})
          </button>
        ) : null}
      </div>
      {typedProblem ? <p className="mt-2 text-caption text-danger">{typedProblem}</p> : null}
      {reusing && !reuseBlock ? (
        <div className="mt-3 space-y-3">
          <div className="flex gap-2 rounded-control border border-warning/40 bg-warning/10 p-3 text-caption text-ink">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <div>
              <p className="font-medium">
                {invoiceNumber(series.prefix, series.fy, want)} was skipped as not used on {dayText(reusing.day)}
                {reusing.byName ? ` by ${reusing.byName}` : ""}.
              </p>
              <p className="text-ink-muted">Reason then: {reusing.reason || "-"}</p>
              <p className="mt-1 text-ink-muted">Using it now makes it count as issued, not cancelled, in this month&apos;s GSTR-1. The log keeps both the skip and this use.</p>
            </div>
          </div>
          <Field label="Why is this number used after all?" htmlFor="ns-reuse-reason">
            <Input
              id="ns-reuse-reason"
              value={value.reason}
              onChange={(e) => onChange({ ...value, reason: e.target.value })}
              maxLength={MAX_NUMBER_REASON_LENGTH}
              placeholder="e.g. Skipped by mistake while setting the next number"
            />
          </Field>
          <label className="flex items-start gap-2 text-body text-ink">
            <Checkbox checked={value.confirmed} onChange={(e) => onChange({ ...value, confirmed: e.target.checked })} />
            <span>I confirm this number was never used for any other bill, and was skipped by mistake.</span>
          </label>
        </div>
      ) : null}
      {skipped ? (
        <div className="mt-3 space-y-3">
          <div className="flex gap-2 rounded-control border border-warning/40 bg-warning/10 p-3 text-caption text-ink">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <div>
              <p className="font-medium">{skippedText(skipped)} will be skipped.</p>
              <p className="text-ink-muted">
                {value.kind ? SKIP_KIND_CARDS[value.kind].note : "What happens to them depends on what they were: choose below."} The skip is kept in the log with your name and reason.
              </p>
              {skipped.count >= BIG_SKIP ? <p className="mt-1 font-medium text-warning">That&apos;s a big jump. Fine if you&apos;re continuing from old software; otherwise check the number for a typing mistake.</p> : null}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-label font-medium text-ink">What were these numbers?</p>
            <SkipKindPicker value={value.kind} onChange={(kind) => onChange({ ...value, kind })} />
          </div>
          <Field label="Why are these numbers skipped?" htmlFor="ns-number-reason" error={reasonShort ? "A few more words, please." : undefined}>
            <Input
              id="ns-number-reason"
              value={value.reason}
              onChange={(e) => onChange({ ...value, reason: e.target.value })}
              maxLength={MAX_NUMBER_REASON_LENGTH}
              placeholder={value.kind === "UNUSED" ? "e.g. Numbers left free by mistake" : `e.g. Bills ${skipped.fromSeq} to ${skipped.toSeq} written by hand while the system was down`}
            />
          </Field>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Admin: this sale records a bill already issued outside the app (old software or
 * hand-written) under its own number, one skipped as "issued outside this app".
 */
export function OutsideBillPanel({ series, seq, options, onChange }: { series: InvoiceSeries; seq: number; options: number[]; onChange: (seq: number | null) => void }) {
  const no = (n: number) => invoiceNumber(series.prefix, series.fy, n);
  const all = options.includes(seq) ? options : [seq, ...options];
  return (
    <div className="mt-3 max-w-2xl rounded-card border border-accent-100 bg-accent-50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-body font-medium text-ink">Entering a bill issued outside the app</p>
          <p className="text-caption text-ink-muted">
            Copy the bill exactly: its date, customer, products and amounts. Its stock and money go into the books on that date. The number already counts as issued in GSTR-1.
          </p>
        </div>
        <IconButton size="sm" label="Make a normal invoice instead" onClick={() => onChange(null)}>
          <X />
        </IconButton>
      </div>
      <Field label="Which bill?" htmlFor="ns-outside" className="mt-3 max-w-xs" error={!options.includes(seq) ? "This number isn't waiting to be entered (already entered, or not skipped as issued outside this app)." : undefined}>
        <select
          id="ns-outside"
          value={seq}
          onChange={(e) => onChange(Number(e.target.value))}
          className="num h-9 w-full rounded-control border border-line bg-surface px-2 text-body text-ink"
        >
          {all.map((n) => (
            <option key={n} value={n}>
              {no(n)}
            </option>
          ))}
        </select>
      </Field>
      <p className="mt-2 text-caption text-ink-muted">Set the invoice date below to the date printed on that bill.</p>
    </div>
  );
}
