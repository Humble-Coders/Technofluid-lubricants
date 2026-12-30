import clsx from "clsx";
import { Link2, Undo2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatINR, rupeesToPaise } from "@technofluid/core";
import { Banner, Button, Dialog, EmptyState, Input, LoadingState, MoneyInput, Segmented, Table, Td, Th, Tr } from "@/components/ui";
import { getOpenItems, matchPayments, unmatchPayment, type MatchEvent, type MatchSide, type MatchSideData, type OpenItems } from "@/services/matchingService";

const day = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

const toPaise = (s: string): number | null => {
  if (!s.trim()) return 0;
  try {
    const p = rupeesToPaise(s);
    return p >= 0 ? p : null;
  } catch {
    return null;
  }
};

/**
 * Match payments (Sharnya, 30 Dec 2026): pick a payment that's on account, put amounts against
 * the open invoices (or, for a supplier, their bills), save. Matches can be undone with a reason.
 */
export function MatchPaymentsDialog({ entityId, name, onClose, onChanged }: { entityId: string; name: string; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<OpenItems | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [side, setSide] = useState<MatchSide>("invoices");
  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await getOpenItems(entityId);
      setData(d);
      // Start on the side that has something to match.
      const has = (s: MatchSideData | null) => !!s && s.payments.length > 0 && s.documents.length > 0;
      if (!has(d.invoices) && has(d.bills)) setSide("bills");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [entityId]);
  useEffect(() => {
    void load();
  }, [load]);

  const both = !!data?.invoices && !!data?.bills && (data.invoices.payments.length + data.invoices.documents.length > 0) && (data.bills.payments.length + data.bills.documents.length > 0);
  const current = data ? (side === "invoices" ? data.invoices : data.bills) : null;

  return (
    <Dialog title="Match payments" subtitle={name} size="lg" onClose={onClose}>
      {error ? (
        <Banner tone="danger">{error}</Banner>
      ) : !data ? (
        <LoadingState />
      ) : !data.inBooks ? (
        <EmptyState icon={<Link2 />} title="Not in the books yet">
          Payments can be matched once this party is in the books.
        </EmptyState>
      ) : (
        <>
          {both ? (
            <Segmented<MatchSide>
              value={side}
              onChange={setSide}
              options={[
                ["invoices", "Our invoices"],
                ["bills", "Their bills"],
              ]}
            />
          ) : null}
          {current ? (
            <SidePane
              key={side}
              entityId={entityId}
              side={side}
              data={current}
              onSaved={() => {
                onChanged();
                void load();
              }}
            />
          ) : null}
        </>
      )}
    </Dialog>
  );
}

function SidePane({ entityId, side, data, onSaved }: { entityId: string; side: MatchSide; data: MatchSideData; onSaved: () => void }) {
  const [txnId, setTxnId] = useState<string | null>(data.payments.length === 1 ? data.payments[0]!.txnId : null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const payment = data.payments.find((p) => p.txnId === txnId) ?? null;
  const docWord = side === "invoices" ? "invoice" : "bill";

  const amounts = data.documents.map((d) => ({ d, paise: toPaise(typed[d.id] ?? "") }));
  const bad = amounts.some((a) => a.paise === null || (a.paise ?? 0) > a.d.duePaise);
  const total = amounts.reduce((n, a) => n + (a.paise ?? 0), 0);
  const over = payment ? total > payment.leftPaise : false;

  const fillOldest = () => {
    if (!payment) return;
    let left = payment.leftPaise;
    const next: Record<string, string> = {};
    for (const d of [...data.documents].sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""))) {
      const take = Math.min(left, d.duePaise);
      if (take > 0) next[d.id] = (take / 100).toFixed(2);
      left -= take;
    }
    setTyped(next);
  };

  const save = async () => {
    if (!payment) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const lines = amounts.filter((a) => (a.paise ?? 0) > 0).map((a) => ({ docId: a.d.id, amountPaise: a.paise! }));
      const r = await matchPayments(entityId, side, payment.txnId, lines);
      setDone(`Matched ${formatINR(r.matchedPaise)}.`);
      setTyped({});
      setTxnId(null);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {done ? <Banner tone="success">{done}</Banner> : null}
      <section>
        <p className="mb-2 font-medium text-ink">1. Payment on account</p>
        {data.payments.length === 0 ? (
          <p className="text-label text-ink-muted">No payment is waiting to be matched.</p>
        ) : (
          <div className="space-y-2">
            {data.payments.map((p) => (
              <button
                key={p.txnId}
                type="button"
                onClick={() => setTxnId(p.txnId)}
                className={clsx(
                  "flex w-full items-center gap-3 rounded-control border px-3 py-2 text-left transition-colors",
                  txnId === p.txnId ? "border-accent bg-accent/10" : "border-line hover:bg-hover",
                )}
              >
                <span className="num w-28 shrink-0 text-label text-ink-muted">{day(p.date)}</span>
                <span className="min-w-0 flex-1 truncate">{p.label}</span>
                <span className="num font-medium">{formatINR(p.leftPaise)}</span>
                {p.leftPaise !== p.amountPaise ? <span className="num text-caption text-ink-subtle">of {formatINR(p.amountPaise)}</span> : null}
              </button>
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center gap-3">
          <p className="flex-1 font-medium text-ink">2. Open {docWord}s</p>
          {payment && data.documents.length ? (
            <Button size="sm" variant="ghost" onClick={fillOldest}>
              Fill oldest first
            </Button>
          ) : null}
        </div>
        {data.documents.length === 0 ? (
          <p className="text-label text-ink-muted">No open {docWord}s.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{side === "invoices" ? "Invoice" : "Bill"}</Th>
                <Th>Date</Th>
                <Th align="right">Still due</Th>
                <Th align="right">Match</Th>
              </tr>
            </thead>
            <tbody>
              {amounts.map(({ d, paise }) => (
                <Tr key={d.id}>
                  <Td className="font-medium">{d.number ?? "—"}</Td>
                  <Td className="num text-ink-muted">{day(d.date)}</Td>
                  <Td num>{formatINR(d.duePaise)}</Td>
                  <Td align="right">
                    <MoneyInput
                      aria-label={`Match against ${d.number ?? docWord}`}
                      className="ml-auto w-32"
                      value={typed[d.id] ?? ""}
                      disabled={!payment}
                      invalid={paise === null || (paise ?? 0) > d.duePaise}
                      onChange={(e) => setTyped((t) => ({ ...t, [d.id]: e.target.value.replace(/[^\d.]/g, "").slice(0, 12) }))}
                      placeholder="0"
                    />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>

      {payment && data.documents.length ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className={clsx("text-label", over || bad ? "text-danger" : "text-ink-muted")}>
            {bad ? `An amount is more than the ${docWord} still owes.` : over ? `More than the payment has left (${formatINR(payment.leftPaise)}).` : `${formatINR(total)} of ${formatINR(payment.leftPaise)}`}
          </span>
          <span className="flex-1" />
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={busy || total === 0 || over || bad}>
            Match {total ? formatINR(total) : ""}
          </Button>
        </div>
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}

      <History entityId={entityId} side={side} events={data.history} onSaved={onSaved} />
    </div>
  );
}

/** Matches still in force (the last word on each payment + bill pair is a match). */
function liveMatches(events: MatchEvent[]) {
  const seen = new Set<string>();
  const out: { key: string; txnId: string; docId: string; number: string | null; amountPaise: number; date: string | null; payment: string | null }[] = [];
  for (const e of events) {
    // newest first: the first word on a pair decides
    for (const l of e.lines) {
      const key = `${e.txnId}|${l.docId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (e.action === "ALLOCATE" && e.txnId) out.push({ key, txnId: e.txnId, docId: l.docId, number: l.number, amountPaise: l.amountPaise, date: e.date, payment: e.payment });
    }
  }
  return out;
}

function History({ entityId, side, events, onSaved }: { entityId: string; side: MatchSide; events: MatchEvent[]; onSaved: () => void }) {
  const live = useMemo(() => liveMatches(events), [events]);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (live.length === 0) return null;
  const undo = async (m: (typeof live)[number]) => {
    setBusy(true);
    setError(null);
    try {
      await unmatchPayment(entityId, side, m.txnId, m.docId, reason);
      setUndoing(null);
      setReason("");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <p className="mb-2 font-medium text-ink">Matched</p>
      <Table>
        <tbody>
          {live.map((m) => (
            <Tr key={m.key}>
              <Td className="num whitespace-nowrap text-ink-muted">{day(m.date)}</Td>
              <Td>
                <span className="font-medium">{m.number ?? "—"}</span>
                {m.payment ? <span className="block text-caption text-ink-subtle">{m.payment}</span> : null}
              </Td>
              <Td num>{formatINR(m.amountPaise)}</Td>
              <Td align="right" className="whitespace-nowrap">
                {undoing === m.key ? (
                  <span className="inline-flex items-center gap-2">
                    <Input aria-label="Why undo" placeholder="Why?" value={reason} onChange={(e) => setReason(e.target.value.slice(0, 200))} className="w-40" autoFocus />
                    <Button size="sm" variant="danger" loading={busy} disabled={busy || reason.trim().length < 3} onClick={() => void undo(m)}>
                      Undo
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setUndoing(null)}>
                      Keep
                    </Button>
                  </span>
                ) : (
                  <Button size="sm" variant="ghost" icon={<Undo2 />} onClick={() => (setUndoing(m.key), setReason(""), setError(null))}>
                    Undo
                  </Button>
                )}
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {error ? <Banner tone="danger" className="mt-2">{error}</Banner> : null}
    </section>
  );
}
