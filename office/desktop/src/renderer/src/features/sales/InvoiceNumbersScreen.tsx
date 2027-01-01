import { AlertTriangle, CheckCircle2, FileText, Hash, Undo2, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  BIG_SKIP,
  checkNumberChoice,
  financialYear,
  indiaDate,
  MAX_NUMBER_REASON_LENGTH,
  NUMBER_CHOICE_ERROR_TEXT,
  numberRegister,
  skippedText,
  formatError,
  formatNumber,
  FORMAT_ERROR_TEXT,
  sameFormat,
  type NumberFormat,
  type SkipKind,
  type YearStyle,
} from "@technofluid/core";
import { Banner, Button, Dialog, EmptyState, Field, Input, Page, PageHeader, Section, Select, Table, Td, Th, Tr } from "@/components/ui";
import { SummaryCard, SummaryCards } from "@/components/SummaryCard";
import { useStaff } from "@/features/auth/session";
import { useCompany } from "@/hooks/useSales";
import { setInvoiceFormat, setNextInvoiceNumber, watchInvoiceSeries, watchNumberEvents, watchYearNumbers, type InvoiceSeries, type NumberEvent } from "@/services/saleService";
import { SKIP_KIND_CARDS, SkipKindPicker } from "./InvoiceNumberChoice";

const pad = (n: number) => String(n).padStart(4, "0");
const fmt = (n: number) => n.toLocaleString("en-IN");
const plural = (n: number, word: string) => `${fmt(n)} ${word}${n === 1 ? "" : "s"}`;
/** Sorted numbers as runs: [6,7,8,12] → [[6,8],[12,12]]. */
const ranges = (ns: number[]) => {
  const out: [number, number][] = [];
  for (const n of ns) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
};
const fyAround = (fy: string, by: number) => {
  const start = Number(fy.slice(0, 4)) + by;
  return financialYear(`${start}-04-01`);
};

/**
 * Invoice numbers (25 Dec 2026): every number of a financial year accounted for —
 * invoices, cancelled ones, and numbers skipped on purpose with the reason — the
 * GSTR-1 "Documents issued" figures, and (Choose invoice numbers right) moving the next number forward.
 */
export function InvoiceNumbersScreen() {
  const { role, access } = useStaff();
  const isAdmin = role === "admin";
  const canNumber = access.rights.has("invoiceNumbers");
  const company = useCompany();
  const prefix = company.status === "ready" ? (company.data?.invoicePrefix ?? null) : null;
  const thisFy = financialYear(indiaDate());
  const [fy, setFy] = useState(thisFy);
  const [series, setSeries] = useState<InvoiceSeries | null>(null);
  const [events, setEvents] = useState<NumberEvent[] | null>(null);
  const [rows, setRows] = useState<{ seq: number; invoiceNo: string; cancelled: boolean; saleId: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSeries(null);
    if (!prefix) return;
    return watchInvoiceSeries(fy, prefix, company.status === "ready" ? (company.data?.invoiceFormat ?? null) : null, setSeries);
  }, [fy, prefix]);
  useEffect(() => {
    setEvents(null);
    return watchNumberEvents(fy, setEvents, (e) => setError(e.message));
  }, [fy]);
  useEffect(() => {
    setRows(null);
    return watchYearNumbers(fy, setRows, (e) => setError(e.message));
  }, [fy]);

  const loading = !series || !events || !rows;
  const reg = useMemo(
    () => (series && events && rows ? numberRegister(rows, events.filter((e) => e.kind === "SKIP").map((e) => ({ fromSeq: e.fromSeq, toSeq: e.toSeq, kind: e.skipKind })), series.lastSeq) : null),
    [series, events, rows],
  );
  const no = (seq: number) => {
    try {
      return series ? series.numberOf(seq) : String(seq);
    } catch {
      return String(seq);
    }
  };
  const openFy = fy === thisFy || fy === fyAround(thisFy, 1);
  const canMove = canNumber && openFy;
  // Numbers skipped as "issued outside this app" whose bill isn't entered here yet.
  const toRecord = useMemo(() => {
    if (!events || !rows) return [];
    const used = new Set(rows.map((r) => r.seq));
    const out: number[] = [];
    for (const e of events) if (e.kind === "SKIP" && e.skipKind === "OUTSIDE") for (let n = e.fromSeq; n <= e.toSeq; n++) if (!used.has(n)) out.push(n);
    return out.sort((a, b) => a - b);
  }, [events, rows]);

  return (
    <Page>
      <PageHeader
        back={{ to: "/sales", label: "Sales" }}
        title="Invoice numbers"
        subtitle="Every number of the year, accounted for. Numbers only go forward and are never used twice."
        toolbar={
          <label className="flex items-center gap-2 text-label text-ink-muted">
            Financial year
            <Select value={fy} onChange={(e) => setFy(e.target.value)} className="w-32" aria-label="Financial year">
              {[fyAround(thisFy, -1), thisFy, fyAround(thisFy, 1)].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          </label>
        }
      />
      <div className="space-y-8 px-8 pb-10">
        {error ? <Banner tone="danger">{error}</Banner> : null}

        <SummaryCards>
          <SummaryCard icon={<Hash />} label="Next invoice" wrap value={series?.nextNo ?? "-"} sub={series && series.lastSeq ? `Last used or skipped: ${pad(series.lastSeq)}` : "Nothing billed this year yet"} tone="brand" loading={loading} />
          <SummaryCard icon={<FileText />} label="Issued" value={reg ? fmt(reg.net) : "-"} sub={reg?.outside ? `incl. ${fmt(reg.outside)} issued outside this app` : "Invoices standing"} tone="success" loading={loading} />
          <SummaryCard icon={<XCircle />} label="Cancelled" value={reg ? fmt(reg.cancelled) : "-"} sub={reg ? `${plural(reg.cancelledInvoices, "invoice")} · ${plural(reg.skipped, "unused number")}` : undefined} loading={loading} />
        </SummaryCards>

        {series && rows && rows.some((r) => r.seq > series.lastSeq) ? (
          <Banner tone="danger" title="The number counter is behind the invoices">
            The last invoice is {no(Math.max(...rows.map((r) => r.seq)))} but the counter says {series.lastSeq ? no(series.lastSeq) : "none"}. New invoices are refused rather than numbered twice. Tell the developers.
          </Banner>
        ) : null}
        {reg && reg.toSeq ? (
          reg.unaccounted.length || reg.duplicates.length ? (
            <Banner tone="danger" title="Numbers that need a look">
              {reg.unaccounted.length ? <>No invoice and no skip record for: {reg.unaccounted.slice(0, 20).map(no).join(", ")}{reg.unaccounted.length > 20 ? "…" : ""}. </> : null}
              {reg.duplicates.length ? <>Used twice: {reg.duplicates.map(no).join(", ")}. </> : null}
              Tell the developers before filing GSTR-1.
            </Banner>
          ) : (
            <p className="flex items-center gap-2 text-label text-success">
              <CheckCircle2 className="size-4" aria-hidden /> Every number from {no(1)} to {no(reg.toSeq)} is accounted for.
            </p>
          )
        ) : null}

        {toRecord.length ? (
          <Banner tone="info" title={`Issued outside this app, not in this app: ${toRecord.length === 1 ? "1 number" : `${fmt(toRecord.length)} numbers`}`}>
            {ranges(toRecord).map(([a, b]) => (a === b ? no(a) : `${no(a)} to ${pad(b)}`)).join(", ")}. {toRecord.length === 1 ? "It counts" : "They count"} as issued in GSTR-1. If they&apos;re already in your old software&apos;s books, nothing to do. If a bill&apos;s stock and money aren&apos;t in any books yet (e.g. a hand-written bill), enter it here
            {canNumber ? (
              <>
                {": "}
                <Link className="font-medium underline" to={`/sales/new?outside=${toRecord[0]!}`}>
                  enter {no(toRecord[0]!)}
                </Link>
                .
              </>
            ) : " (someone with Choose invoice numbers can do this)."}
          </Banner>
        ) : null}

        <Section title="For GSTR-1 (Documents issued, Table 13)" description="What to report for this series. Numbers issued outside this app count as issued: make sure those bills are in GSTR-1 too.">
          {reg && reg.toSeq ? (
            <Table>
              <thead>
                <tr>
                  <Th>Nature of document</Th>
                  <Th>From</Th>
                  <Th>To</Th>
                  <Th align="right">Total numbers</Th>
                  <Th align="right">Cancelled</Th>
                  <Th align="right">Net issued</Th>
                </tr>
              </thead>
              <tbody>
                <Tr>
                  <Td>Invoices for outward supply</Td>
                  <Td num>{no(reg.fromSeq ?? 1)}</Td>
                  <Td num>{no(reg.toSeq)}</Td>
                  <Td num>{fmt(reg.total)}</Td>
                  <Td num>{fmt(reg.cancelled)}</Td>
                  <Td num>{fmt(reg.net)}</Td>
                </Tr>
              </tbody>
            </Table>
          ) : (
            <p className="text-label text-ink-muted">{loading ? "Loading…" : "No numbers used this year yet."}</p>
          )}
        </Section>

        {series ? <NumberFormatSection series={series} canEdit={isAdmin && openFy} hasInvoices={Boolean(rows && rows.length)} nextFy={fyAround(fy, 1)} onShowFy={setFy} /> : null}

        {canMove && series ? <MoveNextNumber series={series} /> : null}

        <Section title="Number log" description="Every time someone jumped ahead (who, when, why, and what the numbers were), every outside bill entered afterwards, and every skipped number used after all. Nobody can edit or delete this log.">
          {!events ? (
            <p className="text-label text-ink-muted">Loading…</p>
          ) : events.length === 0 ? (
            <EmptyState icon={<CheckCircle2 />} title="Nothing in the log">
              Every invoice took the next number.
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Numbers</Th>
                  <Th>What they were</Th>
                  <Th>Reason</Th>
                  <Th>How</Th>
                  <Th>By</Th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <Tr key={e.id}>
                    <Td muted className="whitespace-nowrap">
                      {e.at ? e.at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "-"}
                    </Td>
                    <Td num className="whitespace-nowrap">
                      {e.kind === "FORMAT" ? `${e.oldExample ?? ""} → ${e.example ?? ""}` : e.kind === "SKIP" ? skippedText({ fromNo: no(e.fromSeq), toNo: no(e.toSeq), count: e.count }) : e.fromNo}
                    </Td>
                    <Td>{e.kind === "FORMAT" ? "Number format changed" : e.kind === "RECORDED" ? "Outside bill entered" : e.kind === "REUSED" ? "Skipped number used after all" : e.skipKind ? SKIP_KIND_CARDS[e.skipKind].title : "-"}</Td>
                    <Td className="selectable min-w-56">{e.kind === "RECORDED" ? "Its stock and money are now in the books" : e.reason}</Td>
                    <Td>
                      {e.kind === "FORMAT" ? (
                        "Number format"
                      ) : e.kind !== "SKIP" && e.saleId ? (
                        <Link className="font-medium text-accent hover:underline" to={`/sales/${e.saleId}`}>
                          Open {e.invoiceNo}
                        </Link>
                      ) : e.via === "SETTINGS" ? (
                        "Next number moved"
                      ) : e.saleId ? (
                        <>
                          On invoice{" "}
                          <Link className="font-medium text-accent hover:underline" to={`/sales/${e.saleId}`}>
                            {e.invoiceNo}
                          </Link>
                        </>
                      ) : (
                        "On an invoice"
                      )}
                    </Td>
                    <Td>{e.byName}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Section>
      </div>
    </Page>
  );
}

/** Move the next number forward (with a confirmation that says what it does). */
function MoveNextNumber({ series }: { series: InvoiceSeries }) {
  const [seq, setSeq] = useState("");
  const [kind, setKind] = useState<SkipKind | null>(null);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const want = /^\d+$/.test(seq.trim()) ? Number(seq.trim()) : NaN;
  const preview = seq.trim() ? checkNumberChoice({ lastSeq: series.lastSeq, wantSeq: want, reason: "reason given", prefix: series.prefix, fy: series.fy, formats: series.formats, mustMove: true, skipKind: "UNUSED" }) : null;
  const full = seq.trim() ? checkNumberChoice({ lastSeq: series.lastSeq, wantSeq: want, reason, prefix: series.prefix, fy: series.fy, formats: series.formats, mustMove: true, skipKind: kind }) : null;
  const skipped = preview && !preview.code ? preview.skipped : null;
  const problem = !seq.trim() ? "Type the next number." : full?.code ? NUMBER_CHOICE_ERROR_TEXT[full.code] : null;

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await setNextInvoiceNumber(series.fy, want, reason.trim(), kind!);
      setDone(`The next invoice is now ${r.nextNo}. ${skippedText(r.skipped)} skipped and logged.`);
      setSeq("");
      setReason("");
      setKind(null);
      setConfirm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Set the next number" description="E.g. to continue from old software. Only forward.">
      <div className="max-w-2xl space-y-3">
        {done ? (
          <Banner tone="success" title="Done">
            {done}
          </Banner>
        ) : null}
        <Field label="Next running number" htmlFor="nn-seq" help={Number.isInteger(want) && want > series.lastSeq ? `Next invoice: ${series.numberOf(want)} (now ${series.nextNo})` : `Now ${series.nextNo}.`}>
          <div className="flex items-center gap-1">
            <Input
              id="nn-seq"
              value={seq}
              onChange={(e) => {
                setSeq(e.target.value.replace(/[^\d]/g, "").slice(0, 6));
                setDone(null);
              }}
              inputMode="numeric"
              placeholder={pad(series.nextSeq)}
              className="num w-24"
            />
          </div>
        </Field>
        {preview?.code ? <p className="text-caption text-danger">{NUMBER_CHOICE_ERROR_TEXT[preview.code]}</p> : null}
        {skipped ? (
          <>
            <div className="flex gap-2 rounded-control border border-warning/40 bg-warning/10 p-3 text-caption text-ink">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div>
                <p className="font-medium">Skips {skippedText(skipped)}</p>
                {skipped.count >= BIG_SKIP ? <p className="text-warning">Big jump: check the number.</p> : null}
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="text-label font-medium text-ink">What were the skipped numbers?</p>
              <SkipKindPicker value={kind} onChange={setKind} />
            </div>
            <Field label="Reason" htmlFor="nn-reason" help="Kept in the log.">
              <Input
                id="nn-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={MAX_NUMBER_REASON_LENGTH}
                placeholder={kind === "UNUSED" ? "e.g. Left free by mistake" : "e.g. Continuing from old software"}
              />
            </Field>
            <div className="flex items-center gap-3">
              <Button variant="primary" onClick={() => setConfirm(true)} disabled={Boolean(problem)}>
                Set next number
              </Button>
              {problem ? <span className="text-label text-ink-muted">{problem}</span> : null}
            </div>
          </>
        ) : null}
        {error && !confirm ? <Banner tone="danger">{error}</Banner> : null}
      </div>
      {confirm && skipped ? (
        <Dialog
          title={`Make the next invoice ${series.numberOf(want)}?`}
          onClose={() => {
            setConfirm(false);
            setError(null);
          }}
          busy={busy}
          footer={
            <>
              <Button variant="ghost" icon={<Undo2 />} onClick={() => setConfirm(false)} disabled={busy}>
                Go back
              </Button>
              <Button variant="primary" onClick={() => void go()} loading={busy}>
                Yes, skip {skipped.count === 1 ? "1 number" : `${skipped.count.toLocaleString("en-IN")} numbers`}
              </Button>
            </>
          }
        >
          <div className="space-y-2 text-body text-ink">
            <p>
              <span className="font-medium">{skippedText(skipped)}</span> will be skipped, as <span className="font-medium">{kind ? SKIP_KIND_CARDS[kind].title.toLowerCase() : ""}</span>.
            </p>
            <p className="text-ink-muted">{kind ? SKIP_KIND_CARDS[kind].note : ""} Can&apos;t be moved back later.</p>
            {error ? <Banner tone="danger">{error}</Banner> : null}
          </div>
        </Dialog>
      ) : null}
    </Section>
  );
}

const YEAR_OPTIONS: { value: YearStyle; label: (fy: string) => string }[] = [
  { value: "FULL", label: (fy) => fy },
  { value: "SHORT", label: (fy) => fy.slice(2) },
  { value: "COMPACT", label: (fy) => `${fy.slice(2, 4)}${fy.slice(5, 7)}` },
];

/**
 * The year's number format. An Admin chooses it before the year's first invoice (when
 * starting to use the app, or at the start of a new year); it applies to the whole year.
 */
function NumberFormatSection({ series, canEdit, hasInvoices, nextFy, onShowFy }: { series: InvoiceSeries; canEdit: boolean; hasInvoices: boolean; nextFy: string; onShowFy: (fy: string) => void }) {
  const [f, setF] = useState<NumberFormat>(series.format);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const formatKey = JSON.stringify(series.format);
  useEffect(() => setF(JSON.parse(formatKey) as NumberFormat), [formatKey]);

  const current = series.numberOf(series.nextSeq);
  if (!canEdit || hasInvoices) {
    return (
      <Section title="Number format">
        <p className="text-body text-ink">
          Invoices look like <span className="num font-medium">{current}</span>.
        </p>
        {canEdit && hasInvoices ? (
          <p className="mt-1 text-label text-ink-muted">
            This year already has invoices, so its format stays. You can choose the format for{" "}
            <button type="button" className="rounded font-medium text-accent hover:underline" onClick={() => onShowFy(nextFy)}>
              {nextFy}
            </button>{" "}
            before its first invoice.
          </p>
        ) : null}
      </Section>
    );
  }

  const set = (patch: Partial<NumberFormat>) => {
    setF((x) => ({ ...x, ...patch }));
    setDone(null);
  };
  const up = (v: string) => v.toUpperCase().replace(/\s/g, "");
  const code = formatError(f, series.fy);
  const same = sameFormat(f, series.format);
  let preview = "";
  try {
    preview = formatNumber(f, series.fy, series.nextSeq);
  } catch {
    preview = "";
  }
  const problem = code ? FORMAT_ERROR_TEXT[code] : same ? null : reason.trim().length < 5 ? "Give a reason (at least 5 letters)." : null;

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await setInvoiceFormat(series.fy, f, reason.trim());
      setDone(`Done. The next invoice is ${r.nextNo}.`);
      setReason("");
      setConfirm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Number format (Admin)" description={`Choose it before the first invoice of ${series.fy}. It then stays for the whole year.`}>
      <div className="max-w-2xl space-y-3">
        {done ? <Banner tone="success">{done}</Banner> : null}
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Before" htmlFor="nf-before">
            <Input id="nf-before" value={f.before} onChange={(e) => set({ before: up(e.target.value) })} className="w-24" maxLength={8} placeholder="TF/" />
          </Field>
          <Field label="Year" htmlFor="nf-year">
            <Select id="nf-year" value={f.year} onChange={(e) => set({ year: e.target.value as YearStyle })} className="w-28">
              {YEAR_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label(series.fy)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Between" htmlFor="nf-between">
            <Input id="nf-between" value={f.between} onChange={(e) => set({ between: up(e.target.value) })} className="w-20" maxLength={6} placeholder="/" />
          </Field>
          <Field label="Digits" htmlFor="nf-digits">
            <Select id="nf-digits" value={String(f.digits)} onChange={(e) => set({ digits: Number(e.target.value) })} className="w-20">
              {[3, 4, 5, 6].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="After" htmlFor="nf-after">
            <Input id="nf-after" value={f.after} onChange={(e) => set({ after: up(e.target.value) })} className="w-20" maxLength={6} />
          </Field>
        </div>
        <p className="text-body text-ink">
          Next invoice: <span className="num font-semibold">{preview || "-"}</span>
          {same ? <span className="text-ink-muted"> (the current format)</span> : null}
        </p>
        {code ? <p className="text-caption text-danger">{FORMAT_ERROR_TEXT[code]}</p> : null}
        {!same && !code ? (
          <>
            <Field label="Reason" htmlFor="nf-reason" help="Kept in the log.">
              <Input id="nf-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Same format as our old software" />
            </Field>
            <Button variant="primary" onClick={() => setConfirm(true)} disabled={Boolean(problem)}>
              Use this format
            </Button>
          </>
        ) : null}
        {error && !confirm ? <Banner tone="danger">{error}</Banner> : null}
      </div>
      {confirm ? (
        <Dialog
          title="Change the number format?"
          onClose={() => {
            setConfirm(false);
            setError(null);
          }}
          busy={busy}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirm(false)} disabled={busy}>
                Go back
              </Button>
              <Button variant="primary" onClick={() => void go()} loading={busy}>
                Yes, use it
              </Button>
            </>
          }
        >
          <div className="space-y-2 text-body text-ink">
            <p>
              <span className="num">{current}</span> becomes <span className="num font-medium">{preview}</span>.
            </p>
            <p className="text-ink-muted">For the whole of {series.fy}. Locked once the first invoice is made.</p>
            {error ? <Banner tone="danger">{error}</Banner> : null}
          </div>
        </Dialog>
      ) : null}
    </Section>
  );
}
