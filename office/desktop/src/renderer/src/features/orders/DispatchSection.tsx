import clsx from "clsx";
import { Check, Factory, Minus, Plus, ReceiptIndianRupee, Truck } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { formatQuantity, readinessLineKey, type BaseUnit } from "@technofluid/core";
import { Badge, Button, FormError, IconButton, Input, Section } from "@/components/ui";
import { createDispatch, markOrderReady, newDispatchRequestId, type OrderLine, type WebsiteOrder } from "@/services/orderService";
import { orderTime } from "./orderText";
import type { OrderReadiness } from "./useReadiness";

const CAN_PROGRESS = ["accepted", "in_production", "partly_ready", "ready_to_dispatch", "invoice_raised", "part_dispatched"];
const toInt = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);
const clean = (s: string) => s.replace(/\D/g, "").slice(0, 6);

/**
 * Ready and dispatch (Sharnya, 29 Dec 2026; made simpler the same day): one table, a row per
 * product: ordered, sent, and ready of what's left, with one box to type in. Each dispatch and
 * its invoice is listed under it. The factory marks packs ready (of what's left); the office sends ready
 * packs as the next numbered dispatch. Boxes follow the order live unless someone is typing.
 */
export function DispatchSection({
  order,
  readiness,
  canMarkReady,
  canDispatch,
  canInvoice,
  canLogProduction,
  office,
}: {
  order: WebsiteOrder;
  readiness: OrderReadiness;
  canMarkReady: boolean;
  canDispatch: boolean;
  canInvoice: boolean;
  /** Can record stock (the Daily journal): offered to log what was just made. */
  canLogProduction: boolean;
  office: boolean;
}) {
  const navigate = useNavigate();
  const open = CAN_PROGRESS.includes(order.status) && order.lines.length > 0;
  // Only what someone typed is kept here; everything else shows the order as saved now.
  const [readyEdit, setReadyEdit] = useState<Record<string, string>>({});
  const [sendEdit, setSendEdit] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"ready" | "dispatch" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const requestId = useRef(newDispatchRequestId());
  // Packs marked ready that nobody has answered "Log production" / "No, from stock" for yet.
  // Built from the order's own ready history, so leaving the screen doesn't lose the question
  // (Sharnya, 29 Dec 2026). Answers are remembered on this computer.
  const [answered, setAnswered] = useState<Set<string>>(readAnswered);
  const pending = canLogProduction && open ? pendingReady(order, answered) : { keys: [], made: [] };
  const made = pending.made.length ? pending.made : null;
  const answer = () => {
    const next = new Set(answered);
    for (const k of pending.keys) next.add(k);
    saveAnswered(next);
    setAnswered(next);
  };

  const left = (l: OrderLine) => l.packs - l.sentPacks;
  const readyNowSaved = (l: OrderLine) => Math.max(0, l.readyPacks - l.sentPacks);
  const readyNow = (l: OrderLine) => (l.sku in readyEdit ? toInt(readyEdit[l.sku]!) : readyNowSaved(l));
  const sendNow = (l: OrderLine) => (l.sku in sendEdit ? toInt(sendEdit[l.sku]!) : readyNowSaved(l));

  const readyChanged = order.lines.some((l) => l.sku in readyEdit && readyNow(l) !== readyNowSaved(l));
  // Strict (Sharnya, 29 Dec 2026): newly ready packs need free stock. Made just now? Log the
  // production first. Per product stock, as the server checks it.
  const short = (() => {
    if (!readiness.known) return [];
    const need = new Map<string, { name: string; milli: number; unit: string }>();
    for (const l of order.lines) {
      const more = (readyNow(l) || 0) - readyNowSaved(l);
      if (more <= 0 || !l.productKey || l.packQtyMilli <= 0) continue;
      const n = need.get(l.productKey) ?? { name: l.productName, milli: 0, unit: l.baseUnit };
      n.milli += more * l.packQtyMilli;
      need.set(l.productKey, n);
    }
    return [...need.entries()]
      .map(([key, n]) => ({ key, ...n, free: Math.max(0, readiness.free.get(key) ?? 0) }))
      .filter((n) => n.milli > n.free);
  })();
  const unitOf = (u: string) => (u === "kg" || u === "piece" ? u : "L") as BaseUnit;
  const readyBad = order.lines.some((l) => {
    const n = readyNow(l);
    return Number.isNaN(n) || n < 0 || n > left(l);
  });
  const sendTotal = order.lines.reduce((s, l) => s + (sendNow(l) || 0), 0);
  const sendBad = order.lines.some((l) => {
    const n = sendNow(l);
    return Number.isNaN(n) || n < 0 || n > readyNowSaved(l);
  });
  const anyReadyToSend = order.lines.some((l) => readyNowSaved(l) > 0);
  const nextNo = order.dispatches.length + 1;
  // The factory's part is done once every pack still to send is ready: its boxes lock.
  const factoryOnly = canMarkReady && !canDispatch;
  const allLeftReady = order.lines.some((l) => left(l) > 0) && order.lines.every((l) => left(l) === 0 || readyNowSaved(l) >= left(l));
  const locked = factoryOnly && allLeftReady;
  const editReady = canMarkReady && !locked;
  /** Who last marked this product ready, and when (from the order's ready log). */
  const lastReady = (sku: string) => {
    const e = [...(order.readyLog ?? [])].reverse().find((r) => r.changes.some((c) => c.sku === sku));
    return e ? `${e.by} · ${orderTime(e.at)}` : undefined;
  };

  const saveReady = async () => {
    setBusy("ready");
    setError(null);
    setDone(null);
    try {
      // The server keeps a total per product: what's sent plus what's ready now.
      await markOrderReady(order.id, Object.fromEntries(order.lines.map((l) => [l.sku, l.sentPacks + readyNow(l)])));
      // The production question shows from the ready history once it's saved (pendingReady).
      setReadyEdit({});
      setSendEdit({});
      setDone("Saved what's ready.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const dispatch = async () => {
    setBusy("dispatch");
    setError(null);
    setDone(null);
    try {
      const send = Object.fromEntries(order.lines.map((l) => [l.sku, sendNow(l) || 0]).filter(([, n]) => (n as number) > 0));
      const r = await createDispatch(order.id, requestId.current, send, note);
      requestId.current = newDispatchRequestId();
      setNote("");
      setSendEdit({});
      setDone(`Dispatch ${r.dispatchNo} made.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const readyTotal = order.lines.reduce((n, l) => n + readyNowSaved(l), 0);
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  return (
    <>
      <Section title="Packs" className="mt-0!">
        {order.status === "pending" ? (
          <p className="text-body text-ink-muted">Accept the order first.</p>
        ) : !order.lines.length ? (
          <p className="text-body text-ink-muted">An older order without product lines.</p>
        ) : (
          <div className="space-y-3">
            <Legend />
            <ul className="divide-y divide-line-row rounded-sheet border border-line">
              {order.lines.map((l) => {
                const leftNow = left(l);
                const rSaved = readyNowSaved(l);
                const rTyped = readyNow(l);
                const rBad = Number.isNaN(rTyped) || rTyped < 0 || rTyped > leftNow;
                // While typing, the bar shows what will be saved.
                const shownReady = editReady && !rBad ? rTyped : rSaved;
                return (
                  <li key={l.sku} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-2 px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{l.productName}</p>
                      <p className="text-caption text-ink-muted">{l.packLabel}</p>
                    </div>
                    <div className="flex flex-col gap-1">
                      <PackBar total={l.packs} sent={l.sentPacks} ready={shownReady} />
                      <span className="text-label text-ink" title={lastReady(l.sku) ? `Last marked ready by ${lastReady(l.sku)}` : undefined}>
                        <PackCount total={l.packs} sent={l.sentPacks} ready={shownReady} />
                      </span>
                    </div>
                    {open && editReady && leftNow > 0 ? (
                      <Stepper
                        label={`Packs of ${l.productName} ${l.packLabel} ready`}
                        value={l.sku in readyEdit ? readyEdit[l.sku]! : String(rSaved)}
                        max={leftNow}
                        invalid={rBad}
                        disabled={busy !== null}
                        onChange={(v) => setReadyEdit((x) => ({ ...x, [l.sku]: v }))}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>

            {locked ? (
              <p className="flex items-center gap-2 text-label font-medium text-success">
                <Check className="size-4" aria-hidden /> All packs ready
              </p>
            ) : open && editReady ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  onClick={() => setReadyEdit(Object.fromEntries(order.lines.filter((l) => left(l) > 0).map((l) => [l.sku, String(left(l))])))}
                  disabled={busy !== null || order.lines.every((l) => left(l) === 0 || readyNow(l) === left(l))}
                >
                  All ready
                </Button>
                <Button variant="primary" onClick={() => void saveReady()} loading={busy === "ready"} disabled={!readyChanged || readyBad || short.length > 0 || busy !== null}>
                  Save
                </Button>
                {Object.keys(readyEdit).length ? (
                  <Button variant="ghost" onClick={() => setReadyEdit({})} disabled={busy !== null}>
                    Undo
                  </Button>
                ) : null}
                {done ? <span className="text-label text-success">{done}</span> : null}
              </div>
            ) : done ? (
              <p className="text-label text-success">{done}</p>
            ) : null}

            {!locked && open && editReady && short.length ? (
              <div className="flex flex-wrap items-center gap-3 rounded-sheet border border-danger-soft bg-danger-soft px-4 py-2.5">
                <p className="min-w-0 flex-1 text-label text-danger">
                  {short.map((n) => `Not enough ${n.name}: ${formatQuantity(n.milli, unitOf(n.unit))} needed, ${formatQuantity(n.free, unitOf(n.unit))} in stock`).join(". ")}.
                </p>
                {canLogProduction ? (
                  <Button
                    size="sm"
                    icon={<Factory />}
                    onClick={() =>
                      navigate(`/stock?tab=journal&make=${short.map((n) => `${encodeURIComponent(n.key)}:${Math.round(n.milli - n.free)}`).join(",")}&note=${encodeURIComponent(`Made for order ${order.id.slice(0, 8)}`)}`)
                    }
                  >
                    Log production
                  </Button>
                ) : null}
              </div>
            ) : null}

            {made && canLogProduction ? (
              <div className="flex flex-wrap items-center gap-3 rounded-sheet border border-warning-soft bg-warning-soft px-4 py-2.5">
                <p className="min-w-0 flex-1 text-label text-ink">
                  <span className="font-semibold">Made just now?</span>{" "}
                  {made.map((m) => `${m.name} ${formatQuantity(m.qtyMilli, unitOf(m.baseUnit))}`).join(", ")}
                </p>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Factory />}
                  onClick={() => {
                    answer();
                    navigate(`/stock?tab=journal&make=${made.map((m) => `${encodeURIComponent(m.productKey)}:${Math.round(m.qtyMilli)}`).join(",")}&note=${encodeURIComponent(`Made for order ${order.id.slice(0, 8)}`)}`);
                  }}
                >
                  Log production
                </Button>
                <Button size="sm" variant="ghost" onClick={answer}>
                  From stock
                </Button>
              </div>
            ) : null}
            {error && busy === null && !anyReadyToSend ? <FormError>{error}</FormError> : null}
          </div>
        )}
      </Section>

      {order.lines.length && order.status !== "pending" ? (
        <Section title="Dispatches">
          <div className="space-y-2">
            {open && anyReadyToSend ? (
              <div className="rounded-sheet border border-accent bg-accent-50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Truck className="size-4 text-accent" aria-hidden />
                  <span className="font-semibold text-ink">Dispatch {nextNo}</span>
                  <Badge tone="info">Ready to send · {plural(readyTotal, "pack")}</Badge>
                </div>
                <ul className="mt-2 space-y-1.5">
                  {order.lines
                    .filter((l) => readyNowSaved(l) > 0)
                    .map((l) => {
                      const rSaved = readyNowSaved(l);
                      const sTyped = sendNow(l);
                      const sBad = Number.isNaN(sTyped) || sTyped < 0 || sTyped > rSaved;
                      return (
                        <li key={l.sku} className="flex items-center gap-3 text-body">
                          <span className="min-w-0 flex-1">
                            {l.productName} <span className="text-ink-muted">· {l.packLabel}</span>
                          </span>
                          {canDispatch ? (
                            <Stepper
                              label={`Packs of ${l.productName} ${l.packLabel} to send`}
                              value={l.sku in sendEdit ? sendEdit[l.sku]! : String(rSaved)}
                              max={rSaved}
                              invalid={sBad}
                              disabled={busy !== null}
                              onChange={(v) => setSendEdit((x) => ({ ...x, [l.sku]: v }))}
                            />
                          ) : (
                            <span className="num font-medium text-ink">× {rSaved}</span>
                          )}
                        </li>
                      );
                    })}
                </ul>
                {canDispatch ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Input aria-label="Dispatch note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Truck no. (optional)" className="min-w-44 flex-1" disabled={busy !== null} />
                    <Button variant="primary" icon={<Truck />} onClick={() => void dispatch()} loading={busy === "dispatch"} disabled={sendTotal === 0 || sendBad || busy !== null}>
                      Send {plural(sendTotal, "pack")}
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-label text-ink-muted">Waiting to be sent</p>
                )}
                {error ? <FormError className="mt-2">{error}</FormError> : null}
              </div>
            ) : null}

            {order.dispatches.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sheet border border-line px-4 py-2.5">
                <Check className="size-4 text-success" aria-hidden />
                <span className="font-semibold text-ink">Dispatch {d.no}</span>
                <span className="text-caption text-ink-subtle">
                  {orderTime(d.at)}
                  {office ? ` · ${d.by}` : ""}
                </span>
                <span className="ml-auto">
                  {d.invoice ? (
                    canInvoice ? (
                      <Link to={`/sales/${d.invoice.saleId}`} className="text-label font-medium text-accent hover:underline">
                        Invoice {d.invoice.invoiceNo}
                      </Link>
                    ) : (
                      <Badge tone="success">Invoice {d.invoice.invoiceNo}</Badge>
                    )
                  ) : canInvoice ? (
                    <Button size="sm" variant="primary" icon={<ReceiptIndianRupee />} onClick={() => navigate(`/sales/new?order=${encodeURIComponent(order.id)}&dispatch=${encodeURIComponent(d.id)}`)}>
                      Make invoice
                    </Button>
                  ) : (
                    <Badge tone="neutral">No invoice yet</Badge>
                  )}
                </span>
                <p className="w-full text-label text-ink">{d.lines.map((x) => `${x.productName} · ${x.packLabel} × ${x.packs}`).join(", ")}</p>
                {d.note ? <p className="selectable w-full text-caption text-ink-muted">“{d.note}”</p> : null}
              </div>
            ))}

            {!anyReadyToSend && order.dispatches.length === 0 ? <p className="text-label text-ink-muted">Nothing ready to send yet.</p> : null}
          </div>
        </Section>
      ) : null}
    </>
  );
}

/* ── Small pieces ─────────────────────────────────────────────────────────────────────── */

/** Sent · Ready · To make, as the bars colour them. */
function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-4 text-caption text-ink-muted">
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm bg-success-fill" /> Sent
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm bg-info" /> Ready
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm border border-line-strong bg-surface" /> To make
      </span>
    </div>
  );
}

/** One block per pack (up to 24; a long order shows the same as a bar). */
function PackBar({ total, sent, ready }: { total: number; sent: number; ready: number }) {
  const s = Math.min(sent, total);
  const r = Math.min(Math.max(ready, 0), total - s);
  if (total <= 24) {
    return (
      <span className="flex gap-0.5" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={clsx("h-3 w-3 rounded-sm", i < s ? "bg-success-fill" : i < s + r ? "bg-info" : "border border-line-strong bg-surface")} />
        ))}
      </span>
    );
  }
  return (
    <span className="flex h-3 w-52 overflow-hidden rounded-sm border border-line-strong bg-surface" aria-hidden>
      <span className="bg-success-fill" style={{ width: `${(s / total) * 100}%` }} />
      <span className="bg-info" style={{ width: `${(r / total) * 100}%` }} />
    </span>
  );
}

/** "All 2 ready", "1 ready · 1 to make", "2 sent", in as few words as possible. */
function PackCount({ total, sent, ready }: { total: number; sent: number; ready: number }) {
  const s = Math.min(sent, total);
  const r = Math.min(Math.max(ready, 0), total - s);
  const make = total - s - r;
  if (s >= total) return <span className="font-medium text-success">All {total} sent</span>;
  const parts: React.ReactNode[] = [];
  if (s) parts.push(<span key="s" className="text-success">{s} sent</span>);
  if (make === 0) parts.push(<span key="r" className="font-medium text-info">{s ? `rest ready (${r})` : `All ${r} ready`}</span>);
  else {
    if (r) parts.push(<span key="r" className="text-info">{r} ready</span>);
    parts.push(<span key="m" className="text-ink-muted">{make} to make</span>);
  }
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {i ? <span className="text-ink-faint"> · </span> : null}
          {p}
        </span>
      ))}
      <span className="text-ink-faint"> of {total}</span>
    </>
  );
}

/** − [n] + for a pack count, 0…max. */
function Stepper({ label, value, max, invalid, disabled, onChange }: { label: string; value: string; max: number; invalid?: boolean; disabled?: boolean; onChange: (v: string) => void }) {
  const n = toInt(value);
  const set = (v: number) => onChange(String(Math.min(max, Math.max(0, v))));
  return (
    <span className="inline-flex items-center gap-1">
      <IconButton label={`Fewer: ${label}`} size="sm" variant="secondary" onClick={() => set((Number.isNaN(n) ? 0 : n) - 1)} disabled={disabled || !(n > 0)}>
        <Minus />
      </IconButton>
      <Input aria-label={label} value={value} onChange={(e) => onChange(clean(e.target.value))} inputMode="numeric" className="num w-14 text-center" invalid={invalid} disabled={disabled} />
      <IconButton label={`More: ${label}`} size="sm" variant="secondary" onClick={() => set((Number.isNaN(n) ? 0 : n) + 1)} disabled={disabled || n >= max}>
        <Plus />
      </IconButton>
      <span className="text-caption text-ink-subtle">/ {max}</span>
    </span>
  );
}

/* ── The production question, kept until answered ─────────────────────────────────────── */

const ANSWERED_KEY = "tf.orders.readyAnswered";
/** Only recent ready marks ask (older ones were from before this question was kept). */
const ASK_DAYS = 7;

function readAnswered(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(ANSWERED_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}
function saveAnswered(keys: Set<string>) {
  try {
    // Keep the newest few hundred: enough for any open order.
    localStorage.setItem(ANSWERED_KEY, JSON.stringify([...keys].slice(-500)));
  } catch {
    /* storage full or blocked: the question just shows again */
  }
}

/** Packs newly marked ready (ready went up) in recent unanswered ready marks, per product pool. */
function pendingReady(order: WebsiteOrder, answered: Set<string>) {
  const since = Date.now() - ASK_DAYS * 86_400_000;
  const keys: string[] = [];
  const byKey = new Map<string, { productKey: string; name: string; qtyMilli: number; baseUnit: string }>();
  for (const e of order.readyLog ?? []) {
    const at = e.at?.getTime() ?? 0;
    const key = `${order.id}@${at}`;
    if (at < since || answered.has(key)) continue;
    let any = false;
    for (const c of e.changes) {
      const more = c.to - c.from;
      const l = order.lines.find((x) => x.sku === c.sku);
      if (more <= 0 || !l || !l.productKey || l.packQtyMilli <= 0) continue;
      any = true;
      const prev = byKey.get(l.productKey);
      byKey.set(l.productKey, { productKey: l.productKey, name: l.productName, baseUnit: l.baseUnit, qtyMilli: (prev?.qtyMilli ?? 0) + more * l.packQtyMilli });
    }
    if (any) keys.push(key);
  }
  return { keys, made: [...byKey.values()] };
}
