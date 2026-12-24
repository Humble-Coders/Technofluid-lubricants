import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight, Wallet } from "lucide-react";
import { SummaryCard } from "@/components/SummaryCard";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { AGE_BUCKET_LABEL, AGE_BUCKETS, formatINR, paiseCsv, toCsv, type AgeBucket, type PartyOwed } from "@technofluid/core";
import { Badge, EmptyState, FilterPill, SearchInput, Segmented } from "@/components/ui";
import { useMoneyOwedReport } from "@/hooks/useReports";
import { OpenListPanel, type OpenListKind } from "./OpenListPanel";
import { fileDay, NotReady, ReportBar } from "./reportParts";

type Side = "owedToUs" | "weOwe";

const OPEN_LEDGER_HELP =
  "Money on a party's account that isn't against an open invoice or bill: payments more or less than an invoice kept on account, advances, opening balances, corrections, money moved between parties and credit left by cancellations. Plus means they owe us; minus means they've paid ahead or we owe them.";

const UNEXPLAINED = "Not found in our records (older than our date range, or entered directly in the books)";

/** What a balance means, in words: "owes us ₹…" / "we owe ₹…". */
const balanceText = (p: PartyOwed) => (p.balancePaise === null ? "Not in the books" : p.balancePaise > 0 ? `Owes us ${formatINR(p.balancePaise)}` : p.balancePaise < 0 ? `We owe ${formatINR(-p.balancePaise)}` : "Settled");

/**
 * Money owed: each party's balance from the books (customer-and-supplier nets to one
 * figure), the invoices and bills still open under it with their age, and the part of the
 * balance no open document explains — shown, never forced to match.
 */
export function MoneyOwedReportView() {
  const { state, refresh } = useMoneyOwedReport();
  const [side, setSide] = useState<Side>("owedToUs");
  const [showZero, setShowZero] = useState(false);
  const [search, setSearch] = useState("");
  const [drill, setDrill] = useState<{ kind: OpenListKind; bucket: AgeBucket | null } | null>(null);
  const r = state.status === "ready" ? state.data : null;

  const parties = useMemo(() => {
    if (!r) return [];
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = [...r[side], ...(showZero ? r.settled : [])];
    return list.filter((p) => words.every((w) => `${p.name} ${p.documents.map((d) => `${d.ref} ${d.partyRef ?? ""}`).join(" ")}`.toLowerCase().includes(w)));
  }, [r, side, showZero, search]);

  const csv = r
    ? () => {
        const rows: (string | number | null)[][] = [["Side", "Party", "Balance in the books (+ owes us, - we owe)", "Document", "Supplier's bill no.", "Date", "Total", "Paid", "Due (+ owed to us, - we owe)", "Age (days)", "Age"]];
        const add = (label: string, list: PartyOwed[]) => {
          for (const p of list) {
            const bal = p.balancePaise === null ? "" : paiseCsv(p.balancePaise);
            if (p.openLedgerPaise !== 0) rows.push([label, p.name, bal, "Open ledger (not against an invoice or bill)", null, null, null, null, paiseCsv(p.openLedgerPaise), null, null]);
            for (const d of p.documents) rows.push([label, p.name, bal, d.ref, d.partyRef, d.date, paiseCsv(d.totalPaise), paiseCsv(d.paidPaise), paiseCsv(d.kind === "BILL" ? -d.duePaise : d.duePaise), d.ageDays, AGE_BUCKET_LABEL[d.bucket]]);
            for (const i of p.items) rows.push([label, p.name, bal, i.detail ? `${i.label} (${i.detail})` : i.label, null, i.date, null, null, paiseCsv(i.amountPaise), null, null]);
            if (p.unexplainedPaise !== 0) rows.push([label, p.name, bal, UNEXPLAINED, null, null, null, null, paiseCsv(p.unexplainedPaise), null, null]);
          }
        };
        add("Owed to us", r.owedToUs);
        add("We owe", r.weOwe);
        add("Settled / not in the books", r.settled);
        return { fileName: `Money owed ${fileDay(state.status === "ready" ? state.asOf : new Date())}`, text: toCsv(rows) };
      }
    : null;

  const hiddenWithDocs = r ? r.settled.filter((p) => p.documents.length > 0).length : 0;

  return (
    <>
      <ReportBar asOf={state.status === "ready" ? state.asOf : null} loading={state.status === "loading"} onRefresh={refresh} csv={csv} />
      <NotReady state={state} onRetry={refresh} />
      {r ? (
        <>
          <div className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SummaryCard icon={<ArrowDownLeft />} tone="success" label="Customers owe you" value={formatINR(r.owedToUsPaise)} sub={`${r.owedToUs.length} ${r.owedToUs.length === 1 ? "name" : "names"}`} onClick={() => setSide("owedToUs")} />
            <SummaryCard icon={<ArrowUpRight />} tone="warning" label="You owe suppliers" value={formatINR(r.weOwePaise)} sub={`${r.weOwe.length} ${r.weOwe.length === 1 ? "name" : "names"}`} onClick={() => setSide("weOwe")} />
          </div>

          <h3 className="mb-1 text-title font-semibold text-ink">How long it's been unpaid</h3>
          <p className="mb-3 text-label text-ink-muted">Click any amount to see the invoices or bills behind it. Over 90 days is in red.</p>

          <div className="divide-y divide-line-row rounded-sheet border border-line bg-surface">
            {(
              [
                ["invoices", "Customers' unpaid invoices", r.invoiceAgeing, null],
                ["bills", "Your unpaid supplier bills", r.billAgeing, null],
                ["ledger", "Other balances", r.ledgerAgeing, "Advances, opening balances, payments not against an invoice"],
              ] as const
            ).map(([kind, label, ageing, help]) => (
              <AgeRow key={kind} label={label} help={help} ageing={ageing} selected={drill?.kind === kind} onOpen={(bucket) => setDrill({ kind, bucket })} />
            ))}
          </div>

          <div className="mt-10 mb-2 flex flex-wrap items-center gap-2">
            <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder="Party, invoice or bill no." className="w-64" aria-label="Search" />
            <Segmented
              value={side}
              onChange={setSide}
              options={[
                ["owedToUs", `Customers owe you (${r.owedToUs.length})`],
                ["weOwe", `You owe (${r.weOwe.length})`],
              ]}
            />
            <FilterPill active={showZero} onClick={() => setShowZero(!showZero)}>
              Show zero balances ({r.settled.length}
              {hiddenWithDocs ? `, ${hiddenWithDocs} with open documents` : ""})
            </FilterPill>
          </div>

          {parties.length === 0 ? (
            <EmptyState icon={<Wallet />} title={search ? "No party matches" : side === "owedToUs" ? "Nobody owes us anything" : "We don't owe anybody"}>
              {search ? "Try other words." : "Balances come from the books; turn on “Show zero balances” to see settled parties."}
            </EmptyState>
          ) : (
            <div className="space-y-4">
              {parties.map((p) => (
                <PartyCard key={p.entityId} party={p} />
              ))}
            </div>
          )}
          <p className="mt-4 max-w-4xl text-caption text-ink-subtle">Balances come from the books. Under each name: the invoices and bills still unpaid, then anything else in the balance that isn't against an invoice or bill.</p>
          {drill ? <OpenListPanel report={r} kind={drill.kind} bucket={drill.bucket} onClose={() => setDrill(null)} /> : null}
        </>
      ) : null}
    </>
  );
}

const BUCKET_STYLE: Record<AgeBucket, string> = { "0-30": "bg-info", "31-60": "bg-warning-fill/60", "61-90": "bg-warning-fill", "90+": "bg-danger-fill" };

/** One "how long unpaid" row: the total, a bar split by age, and the amount in each age (click to see them). */
function AgeRow({ label, help, ageing, selected, onOpen }: { label: string; help: string | null; ageing: Record<AgeBucket, number>; selected: boolean; onOpen: (bucket: AgeBucket | null) => void }) {
  const total = AGE_BUCKETS.reduce((s, b) => s + ageing[b], 0);
  const size = AGE_BUCKETS.reduce((s, b) => s + Math.abs(ageing[b]), 0);
  return (
    <div className={clsx("px-4 py-3.5", selected && "bg-accent-50/50")}>
      <div className="flex items-baseline justify-between gap-3">
        <button type="button" onClick={() => onOpen(null)} className="min-w-0 text-left">
          <span className="block text-body font-medium text-ink hover:text-accent">{label}</span>
          {help ? <span className="block text-caption text-ink-subtle">{help}</span> : null}
        </button>
        <span className="num shrink-0 text-title font-semibold text-ink">
          {formatINR(Math.abs(total))}
          {total < 0 ? <span className="ml-1 text-caption font-normal text-ink-subtle">in advances</span> : null}
        </span>
      </div>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-surface-alt">
        {size > 0 ? AGE_BUCKETS.map((b) => (ageing[b] ? <span key={b} className={ageing[b] < 0 ? "bg-ink-faint/50" : BUCKET_STYLE[b]} title={ageing[b] < 0 ? "Advance or credit" : undefined} style={{ width: `${(Math.abs(ageing[b]) / size) * 100}%` }} /> : null)) : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-caption">
        {AGE_BUCKETS.map((b) => (
          <button
            key={b}
            type="button"
            disabled={!ageing[b]}
            onClick={() => onOpen(b)}
            className={clsx("flex items-center gap-1.5", ageing[b] ? "text-ink-muted hover:text-accent" : "text-ink-faint")}
            title={ageing[b] ? `See the ones ${AGE_BUCKET_LABEL[b].toLowerCase()} old` : undefined}
          >
            <span className={clsx("size-2 rounded-full", ageing[b] < 0 ? "bg-ink-faint/50" : BUCKET_STYLE[b])} aria-hidden />
            {AGE_BUCKET_LABEL[b]}
            <span className={clsx("num font-medium", b === "90+" && ageing[b] > 0 ? "text-danger" : ageing[b] ? "text-ink" : "")}>{ageing[b] ? (ageing[b] < 0 ? `${formatINR(-ageing[b])} advance` : formatINR(ageing[b])) : "-"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** How old a document is, as a small tag: red over 90 days, amber over 60. */
function AgeTag({ days, bucket }: { days: number; bucket: AgeBucket }) {
  const text = days === 0 ? "Today" : days === 1 ? "1 day" : `${days} days`;
  return <Badge tone={bucket === "90+" ? "danger" : bucket === "61-90" ? "warning" : "neutral"}>{text}</Badge>;
}

/** One customer or supplier: what the balance is, each unpaid invoice or bill, and the rest of the balance (details on request). */
function PartyCard({ party: p }: { party: PartyOwed }) {
  const [open, setOpen] = useState(false);
  const owesUs = p.balancePaise !== null && p.balancePaise > 0;
  const weOwe = p.balancePaise !== null && p.balancePaise < 0;
  const hasOther = p.openLedgerPaise !== 0 || p.items.length > 0 || p.unexplainedPaise !== 0;
  return (
    <div className="overflow-hidden rounded-sheet border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-line-row bg-surface-alt/60 px-4 py-3">
        <span className="min-w-0 truncate text-body font-semibold text-ink">{p.name}</span>
        <span className={clsx("num shrink-0 rounded-badge px-2 py-0.5 text-label font-semibold", owesUs ? "bg-success-soft text-success" : weOwe ? "bg-warning-soft text-warning" : "bg-surface-alt text-ink-muted")}>{balanceText(p)}</span>
      </div>
      <ul className="divide-y divide-line-row">
        {p.documents.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="text-label text-ink-subtle">{d.kind === "INVOICE" ? "Invoice " : "Bill "}</span>
              <Link to={d.kind === "INVOICE" ? `/sales/${d.id}` : `/purchases/${d.id}`} className="num font-medium text-ink underline-offset-2 hover:text-accent hover:underline">
                {d.ref}
              </Link>
              {d.partyRef ? <span className="ml-2 text-caption text-ink-subtle">their no. {d.partyRef}</span> : null}
              <span className="block text-caption text-ink-subtle">
                {d.date}
                {d.paidPaise > 0 ? ` · paid ${formatINR(d.paidPaise)} of ${formatINR(d.totalPaise)}` : ` · total ${formatINR(d.totalPaise)}`}
              </span>
            </span>
            <AgeTag days={d.ageDays} bucket={d.bucket} />
            <span className="num w-32 shrink-0 text-right">
              <span className="block text-body font-semibold text-ink">{formatINR(d.duePaise)}</span>
              <span className="block text-caption text-ink-subtle">{d.kind === "BILL" ? "you owe" : "due"}</span>
            </span>
          </li>
        ))}
        {hasOther ? (
          <li className="px-4 py-2.5">
            <div className="flex items-center gap-4">
              <span className="min-w-0 flex-1">
                <span className="block text-body text-ink" title={OPEN_LEDGER_HELP}>
                  Not against an invoice or bill
                </span>
                <button type="button" onClick={() => setOpen(!open)} className="text-caption font-medium text-accent hover:underline">
                  {open ? "Hide" : "Show how"}
                </button>
              </span>
              <span className="num w-32 shrink-0 text-right">
                <span className="block text-body font-semibold text-ink">{formatINR(Math.abs(p.openLedgerPaise))}</span>
                <span className="block text-caption text-ink-subtle">{p.openLedgerPaise > 0 ? "they owe" : p.openLedgerPaise < 0 ? "their advance" : ""}</span>
              </span>
            </div>
            {open ? (
              <ul className="mt-2 space-y-1.5 border-l-2 border-line pl-3">
                {p.items.map((i, n) => (
                  <li key={n} className="flex items-start gap-3 text-label">
                    <span className="min-w-0 flex-1">
                      {i.document ? (
                        <Link to={i.document.kind === "INVOICE" ? `/sales/${i.document.id}` : `/purchases/${i.document.id}`} className="text-ink underline-offset-2 hover:text-accent hover:underline">
                          {i.label}
                        </Link>
                      ) : (
                        <span className="text-ink">{i.label}</span>
                      )}
                      <span className="block text-caption text-ink-subtle">{[i.date, i.detail].filter(Boolean).join(" · ")}</span>
                      {i.kind === "NOT_IN_BOOKS" || i.kind === "PAYMENT_NOT_IN_BOOKS" || i.kind === "CANCEL_NOT_IN_BOOKS" ? <Badge tone="warning">Saving to books</Badge> : null}
                    </span>
                    <span className={clsx("num shrink-0", i.amountPaise < 0 ? "text-ink-muted" : "text-ink")}>{i.amountPaise < 0 ? `−${formatINR(-i.amountPaise)}` : formatINR(i.amountPaise)}</span>
                  </li>
                ))}
                {p.unexplainedPaise !== 0 ? (
                  <li className="flex items-start gap-3 text-label text-danger">
                    <span className="min-w-0 flex-1">{UNEXPLAINED}</span>
                    <span className="num shrink-0">{formatINR(p.unexplainedPaise)}</span>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </li>
        ) : null}
        {p.documents.length === 0 && !hasOther ? <li className="px-4 py-2.5 text-label text-ink-subtle">Nothing open.</li> : null}
      </ul>
    </div>
  );
}
