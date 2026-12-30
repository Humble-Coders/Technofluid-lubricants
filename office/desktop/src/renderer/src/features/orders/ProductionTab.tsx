import { Factory, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { URGENCIES, URGENCY_INFO, formatQuantity, needByProduct, toMake, toSend, type ByUrgency, type Urgency } from "@technofluid/core";
import { Badge, Banner, Button, Checkbox, EmptyState, Input, LoadingState, Select, SidePanel, Table, Td, Th, Tr } from "@/components/ui";
import type { LoadState } from "@/hooks/useProducts";
import type { WebsiteOrder } from "@/services/orderService";
import { cancelMakeRequest, changeMakeRequest, newMakeRequestId, sendToProduction, type MakeRequest } from "@/services/makeRequestService";
import { unitOf, waitingLines } from "./flowData";
import type { OrderReadiness } from "./useReadiness";

const zero = (): ByUrgency => ({ very_urgent: 0, urgent: 0, regular: 0 });
const sum = (b: ByUrgency) => b.very_urgent + b.urgent + b.regular;

/**
 * Production (Sharnya, 30 Dec 2026): the factory sees what to make per product, split by how
 * urgent, never orders. The office sends it: suggestions come from what open orders still need,
 * less free stock and what's already sent.
 */
export function ProductionTab({ orders, readiness, requests, canSend }: { orders: WebsiteOrder[]; readiness: OrderReadiness; requests: LoadState<MakeRequest[]>; canSend: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const reqs = useMemo(() => (requests.status === "ready" ? requests.data : []), [requests]);
  const leftBy = useMemo(() => {
    const m = new Map<string, ByUrgency>();
    for (const r of reqs) {
      const row = m.get(r.productKey) ?? zero();
      row[r.urgency] += r.leftMilli;
      m.set(r.productKey, row);
    }
    return m;
  }, [reqs]);
  const unitBy = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of reqs) m.set(r.productKey, r.baseUnit);
    for (const o of orders) for (const l of o.lines) if (l.productKey) m.set(l.productKey, l.baseUnit);
    return m;
  }, [reqs, orders]);
  const nameOf = (key: string) => readiness.poolName.get(key) ?? reqs.find((r) => r.productKey === key)?.productName ?? orders.flatMap((o) => o.lines).find((l) => l.productKey === key)?.productName ?? key;

  if (!readiness.known || requests.status === "loading") return <LoadingState label="Checking stock…" />;

  const rows = [...leftBy.entries()]
    .map(([key, left]) => ({ key, make: toMake(left, readiness.free.get(key) ?? 0) }))
    .filter((r) => sum(r.make) > 0)
    .sort((a, b) => b.make.very_urgent - a.make.very_urgent || b.make.urgent - a.make.urgent || nameOf(a.key).localeCompare(nameOf(b.key)));
  const q = (milli: number, key: string) => (milli > 0 ? formatQuantity(milli, unitOf(unitBy.get(key) ?? "L")) : "");

  return (
    <div className="mt-6 space-y-6">
      {canSend ? <SendBox orders={orders} readiness={readiness} leftBy={leftBy} nameOf={nameOf} /> : null}

      {rows.length === 0 ? (
        <EmptyState icon={<Factory />} title="Nothing to make">
          {canSend ? "When accepted orders need more stock, it shows here to send." : "The office sends what to make here."}
        </EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>To make</Th>
              {URGENCIES.map((u) => (
                <Th key={u} align="right">
                  {URGENCY_INFO[u].label}
                </Th>
              ))}
              <Th align="right">Total</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Tr key={r.key} onOpen={canSend ? () => setOpen(r.key) : undefined}>
                <Td className="font-medium">{nameOf(r.key)}</Td>
                {URGENCIES.map((u) => (
                  <Td key={u} num className={u === "very_urgent" && r.make[u] > 0 ? "font-semibold text-danger" : u === "urgent" && r.make[u] > 0 ? "font-medium text-warning" : ""}>
                    {q(r.make[u], r.key)}
                  </Td>
                ))}
                <Td num className="font-semibold">
                  {q(sum(r.make), r.key)}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}

      {open ? <RequestsPanel productName={nameOf(open)} requests={reqs.filter((r) => r.productKey === open)} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

/** What could still go to production: one row per product and urgency, ticked, amount editable. */
function SendBox({ orders, readiness, leftBy, nameOf }: { orders: WebsiteOrder[]; readiness: OrderReadiness; leftBy: Map<string, ByUrgency>; nameOf: (k: string) => string }) {
  const lines = useMemo(() => waitingLines(orders), [orders]);
  const suggestions = useMemo(() => {
    const out: { id: string; productKey: string; urgency: Urgency; milli: number; unit: string; packHint: string }[] = [];
    for (const [key, need] of needByProduct(lines)) {
      const left = leftBy.get(key) ?? zero();
      const send = toSend(need, readiness.free.get(key) ?? 0, sum(left));
      const unit = lines.find((l) => l.productKey === key)?.line.baseUnit ?? "L";
      for (const u of URGENCIES) {
        if (send[u] <= 0) continue;
        const packs = lines.filter((l) => l.productKey === key && l.urgency === u).map((l) => `${l.line.packLabel} × ${l.packsLeft}`);
        out.push({ id: `${key}|${u}`, productKey: key, urgency: u, milli: send[u], unit, packHint: [...new Set(packs)].slice(0, 3).join(", ") });
      }
    }
    return out.sort((a, b) => URGENCIES.indexOf(a.urgency) - URGENCIES.indexOf(b.urgency) || nameOf(a.productKey).localeCompare(nameOf(b.productKey)));
  }, [lines, leftBy, readiness.free, nameOf]);
  const [picked, setPicked] = useState<Record<string, { on: boolean; qty: string; urgency: Urgency }>>({});
  const [requestId, setRequestId] = useState(newMakeRequestId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);

  if (!suggestions.length) return null;
  const state = (s: (typeof suggestions)[number]) => picked[s.id] ?? { on: true, qty: String(s.milli / 1000), urgency: s.urgency };
  const chosen = suggestions.filter((s) => state(s).on);
  const bad = chosen.some((s) => !(Number(state(s).qty) > 0));

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await sendToProduction(requestId, chosen.map((s) => ({ productKey: s.productKey, qtyMilli: Math.round(Number(state(s).qty) * 1000), urgency: state(s).urgency })));
      setSent(chosen.length);
      setPicked({});
      setRequestId(newMakeRequestId());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-sheet border border-accent-100 bg-accent-50/40 p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="font-medium text-ink">Send to production</p>
        <Button variant="primary" icon={<Send />} onClick={() => void send()} disabled={busy || !chosen.length || bad} loading={busy}>
          Send {chosen.length || ""}
        </Button>
      </div>
      <div className="space-y-1.5">
        {suggestions.map((s) => {
          const st = state(s);
          const set = (patch: Partial<typeof st>) => setPicked((p) => ({ ...p, [s.id]: { ...st, ...patch } }));
          return (
            <div key={s.id} className="flex flex-wrap items-center gap-3">
              <Checkbox checked={st.on} onChange={(e) => set({ on: e.target.checked })} aria-label={`Send ${nameOf(s.productKey)}`} />
              <span className="min-w-48 flex-1 truncate font-medium text-ink" title={s.packHint}>
                {nameOf(s.productKey)}
              </span>
              <span className="inline-flex items-center gap-1">
                <Input value={st.qty} onChange={(e) => set({ qty: e.target.value.replace(/[^\d.]/g, "").slice(0, 10) })} className="num w-24 text-right" aria-label="Amount" disabled={!st.on} invalid={st.on && !(Number(st.qty) > 0)} />
                <span className="w-8 text-label text-ink-muted">{unitOf(s.unit)}</span>
              </span>
              <Select value={st.urgency} onChange={(e) => set({ urgency: e.target.value as Urgency })} disabled={!st.on} aria-label="How urgent" className="w-36">
                {URGENCIES.map((u) => (
                  <option key={u} value={u}>
                    {URGENCY_INFO[u].label}
                  </option>
                ))}
              </Select>
            </div>
          );
        })}
      </div>
      {error ? (
        <Banner tone="danger" className="mt-3">
          {error}
        </Banner>
      ) : sent ? (
        <p className="mt-3 text-label text-success">Sent {sent} to production.</p>
      ) : null}
    </section>
  );
}

/** One product's open requests: change how much is left or how urgent, or cancel. */
function RequestsPanel({ productName, requests, onClose }: { productName: string; requests: MakeRequest[]; onClose: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<string, { qty: string; urgency: Urgency }>>({});
  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <SidePanel label={productName} onClose={onClose}>
      <div className="space-y-3 p-5">
        <h2 className="text-section font-semibold text-ink">{productName}</h2>
        {requests.length === 0 ? <p className="text-label text-ink-muted">Nothing sent for it is still open.</p> : null}
        {requests.map((r) => {
          const e = edit[r.id] ?? { qty: String(r.leftMilli / 1000), urgency: r.urgency };
          const changed = e.qty !== String(r.leftMilli / 1000) || e.urgency !== r.urgency;
          return (
            <div key={r.id} className="rounded-control border border-line p-3">
              <div className="mb-2 flex items-center justify-between text-label text-ink-muted">
                <span>
                  {r.by} · {r.at?.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) ?? ""}
                </span>
                <Badge tone={URGENCY_INFO[r.urgency].tone}>{URGENCY_INFO[r.urgency].label}</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input value={e.qty} onChange={(x) => setEdit((m) => ({ ...m, [r.id]: { ...e, qty: x.target.value.replace(/[^\d.]/g, "") } }))} className="num w-24 text-right" aria-label="Still to make" />
                <span className="text-label text-ink-muted">{unitOf(r.baseUnit)} left</span>
                <Select value={e.urgency} onChange={(x) => setEdit((m) => ({ ...m, [r.id]: { ...e, urgency: x.target.value as Urgency } }))} className="w-32" aria-label="How urgent">
                  {URGENCIES.map((u) => (
                    <option key={u} value={u}>
                      {URGENCY_INFO[u].label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="mt-2 flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => void run(r.id, () => cancelMakeRequest(r.id))} disabled={busy !== null}>
                  Cancel
                </Button>
                <Button size="sm" variant="primary" onClick={() => void run(r.id, () => changeMakeRequest(r.id, { leftMilli: Math.round(Number(e.qty) * 1000), urgency: e.urgency }))} disabled={busy !== null || !changed || !(Number(e.qty) >= 0)} loading={busy === r.id}>
                  Save
                </Button>
              </div>
            </div>
          );
        })}
        {error ? <Banner tone="danger">{error}</Banner> : null}
      </div>
    </SidePanel>
  );
}
