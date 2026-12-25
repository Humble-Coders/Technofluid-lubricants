import { AlertTriangle, CheckCircle2, FileText, Hash, Undo2, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  BIG_SKIP,
  checkNumberChoice,
  financialYear,
  indiaDate,
  invoiceNumber,
  MAX_NUMBER_REASON_LENGTH,
  NUMBER_CHOICE_ERROR_TEXT,
  numberRegister,
  skippedText,
  type SkipKind,
} from "@technofluid/core";
import { Banner, Button, Dialog, EmptyState, Field, Input, Page, PageHeader, Section, Select, Table, Td, Th, Tr } from "@/components/ui";
import { SummaryCard, SummaryCards } from "@/components/SummaryCard";
import { useStaff } from "@/features/auth/session";
import { useCompany } from "@/hooks/useSales";
import { setNextInvoiceNumber, watchInvoiceSeries, watchNumberEvents, watchYearNumbers, type InvoiceSeries, type NumberEvent } from "@/services/saleService";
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
 * invoices, cancelled ones, and numbers skipped by an Admin with the reason — the
 * GSTR-1 "Documents issued" figures, and (Admin) moving the next number forward.
 */
export function InvoiceNumbersScreen() {
  const { role } = useStaff();
  const isAdmin = role === "admin";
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
    return watchInvoiceSeries(fy, prefix, setSeries);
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
      return series ? invoiceNumber(series.prefix, fy, seq) : String(seq);
    } catch {
      return String(seq);
    }
  };
  const canMove = isAdmin && (fy === thisFy || fy === fyAround(thisFy, 1));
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
          <SummaryCard icon={<Hash />} label="Next invoice" value={series?.nextNo ?? "-"} sub={series && series.lastSeq ? `Last used or skipped: ${pad(series.lastSeq)}` : "Nothing billed this year yet"} tone="brand" loading={loading} />
          <SummaryCard icon={<FileText />} label="Issued" value={reg ? fmt(reg.net) : "-"} sub={reg?.outside ? `incl. ${fmt(reg.outside)} issued outside this app` : "Invoices standing"} tone="success" loading={loading} />
          <SummaryCard icon={<XCircle />} label="Cancelled" value={reg ? fmt(reg.cancelled) : "-"} sub={reg ? `${plural(reg.cancelledInvoices, "cancelled invoice")}, ${plural(reg.skipped, "number")} not used` : undefined} loading={loading} />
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
            {isAdmin ? (
              <>
                {": "}
                <Link className="font-medium underline" to={`/sales/new?outside=${toRecord[0]!}`}>
                  enter {no(toRecord[0]!)}
                </Link>
                .
              </>
            ) : " (an Admin can do this)."}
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

        {canMove && series ? <MoveNextNumber series={series} /> : null}

        <Section title="Number log" description="Every time an Admin jumped ahead (who, when, why, and what the numbers were), every outside bill entered afterwards, and every skipped number used after all. Nobody can edit or delete this log.">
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
                      {e.kind === "SKIP" ? skippedText(e) : e.fromNo}
                    </Td>
                    <Td>{e.kind === "RECORDED" ? "Outside bill entered" : e.kind === "REUSED" ? "Skipped number used after all" : e.skipKind ? SKIP_KIND_CARDS[e.skipKind].title : "-"}</Td>
                    <Td className="selectable min-w-56">{e.kind === "RECORDED" ? "Its stock and money are now in the books" : e.reason}</Td>
                    <Td>
                      {e.kind !== "SKIP" && e.saleId ? (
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

/** Admin: move the next number forward (with a confirmation that says what it does). */
function MoveNextNumber({ series }: { series: InvoiceSeries }) {
  const [seq, setSeq] = useState("");
  const [kind, setKind] = useState<SkipKind | null>(null);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const want = /^\d+$/.test(seq.trim()) ? Number(seq.trim()) : NaN;
  const preview = seq.trim() ? checkNumberChoice({ lastSeq: series.lastSeq, wantSeq: want, reason: "reason given", prefix: series.prefix, fy: series.fy, mustMove: true, skipKind: "UNUSED" }) : null;
  const full = seq.trim() ? checkNumberChoice({ lastSeq: series.lastSeq, wantSeq: want, reason, prefix: series.prefix, fy: series.fy, mustMove: true, skipKind: kind }) : null;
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
    <Section title="Set the next number (Admin)" description="For example, to continue from the old software's last number. The next number can only move forward; the numbers in between are skipped.">
      <div className="max-w-2xl space-y-3">
        {done ? (
          <Banner tone="success" title="Done">
            {done}
          </Banner>
        ) : null}
        <Field label="New next invoice number" htmlFor="nn-seq" help={`Right now the next invoice is ${series.nextNo}. Type a bigger number.`}>
          <div className="flex items-center gap-1">
            <span className="num text-body text-ink-muted">
              {series.prefix}/{series.fy}/
            </span>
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
              <div className="space-y-1">
                <p>
                  The next invoice will be <span className="num font-medium">{invoiceNumber(series.prefix, series.fy, want)}</span>.
                </p>
                <p>
                  <span className="font-medium">{skippedText(skipped)}</span> will be skipped. {kind ? SKIP_KIND_CARDS[kind].note : "What happens to them depends on what they were: choose below."}
                </p>
                {skipped.count >= BIG_SKIP ? <p className="font-medium text-warning">That&apos;s a big jump. Fine if you&apos;re continuing from old software; otherwise check the number for a typing mistake.</p> : null}
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="text-label font-medium text-ink">What were these numbers?</p>
              <SkipKindPicker value={kind} onChange={setKind} />
            </div>
            <Field label="Why?" htmlFor="nn-reason" help="Kept in the log with your name.">
              <Input
                id="nn-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={MAX_NUMBER_REASON_LENGTH}
                placeholder={kind === "UNUSED" ? "e.g. Numbers left free by mistake" : "e.g. Old software's last invoice was TF/2026-27/0457"}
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
          title={`Make the next invoice ${invoiceNumber(series.prefix, series.fy, want)}?`}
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
            <p className="text-ink-muted">{kind ? SKIP_KIND_CARDS[kind].note : ""}</p>
            <p className="text-ink-muted">The next number can't be moved back afterwards. Reason kept in the log: “{reason.trim()}”.</p>
            {error ? <Banner tone="danger">{error}</Banner> : null}
          </div>
        </Dialog>
      ) : null}
    </Section>
  );
}
