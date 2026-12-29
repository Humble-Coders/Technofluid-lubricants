import { Factory, ReceiptIndianRupee, Truck } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { formatQuantity, readinessLineKey, type BaseUnit } from "@technofluid/core";
import { Badge, Banner, Button, FormError, Input, Section, Table, Td, Th } from "@/components/ui";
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

  return (
    <Section title="Ready and dispatch" className="mt-0!" description={open ? "Mark packs ready as they're packed. Ready packs go out as a dispatch." : undefined}>
      {order.status === "pending" ? (
        <Banner tone="info">The office accepts the order first. Then products can be marked ready.</Banner>
      ) : !order.lines.length ? (
        <p className="text-body text-ink-muted">An older order without product lines.</p>
      ) : (
        <div className="space-y-3">
          {/* One row per product: ordered, sent, ready of what's left, and the one box to type in. */}
          <Table>
            <thead>
              <tr>
                <Th>Product</Th>
                <Th align="right">Ordered</Th>
                <Th align="right">Sent</Th>
                <Th>Ready</Th>
                {open && editReady ? <Th align="right">Mark ready</Th> : null}
                {open && canDispatch && anyReadyToSend ? <Th align="right">Send now</Th> : null}
              </tr>
            </thead>
            <tbody>
              {order.lines.map((l) => {
                const leftNow = left(l);
                const rSaved = readyNowSaved(l);
                const rTyped = readyNow(l);
                const rBad = Number.isNaN(rTyped) || rTyped < 0 || rTyped > leftNow;
                const sTyped = sendNow(l);
                const sBad = Number.isNaN(sTyped) || sTyped < 0 || sTyped > rSaved;
                const stockOk = readiness.known ? readiness.byLine.get(readinessLineKey(order.id, l.sku)) : undefined;
                return (
                  <tr key={l.sku} className="border-b border-line-row last:border-0">
                    <Td>
                      <span className="font-medium text-ink">{l.productName}</span>
                      <span className="block text-caption text-ink-muted">{l.packLabel}</span>
                    </Td>
                    <Td num>{l.packs}</Td>
                    <Td num muted={l.sentPacks === 0}>
                      {l.sentPacks || "—"}
                    </Td>
                    <Td>
                      <span title={lastReady(l.sku) ? `Last marked by ${lastReady(l.sku)}` : undefined}>
                        {leftNow === 0 ? (
                          <Badge tone="success">All sent</Badge>
                        ) : rSaved >= leftNow ? (
                          <Badge tone="success">
                            {rSaved} of {leftNow} ready
                          </Badge>
                        ) : rSaved > 0 ? (
                          <Badge tone="warning">
                            {rSaved} of {leftNow} ready
                          </Badge>
                        ) : (
                          <span className="inline-flex flex-wrap gap-1.5">
                            <Badge tone="neutral">0 of {leftNow} ready</Badge>
                            {stockOk === true ? <Badge tone="success">In stock</Badge> : stockOk === false ? <Badge tone="danger">To make</Badge> : null}
                          </span>
                        )}
                      </span>
                    </Td>
                    {open && editReady ? (
                      <Td align="right">
                        {leftNow > 0 ? (
                          <Input
                            aria-label={`Packs of ${l.productName} ${l.packLabel} ready, of ${leftNow} left`}
                            value={l.sku in readyEdit ? readyEdit[l.sku] : String(rSaved)}
                            onChange={(e) => setReadyEdit((x) => ({ ...x, [l.sku]: clean(e.target.value) }))}
                            inputMode="numeric"
                            className="num ml-auto w-20 text-right"
                            invalid={rBad}
                            disabled={busy !== null}
                          />
                        ) : null}
                      </Td>
                    ) : null}
                    {open && canDispatch && anyReadyToSend ? (
                      <Td align="right">
                        {rSaved > 0 ? (
                          <Input
                            aria-label={`Packs of ${l.productName} ${l.packLabel} to send now`}
                            value={l.sku in sendEdit ? sendEdit[l.sku] : String(rSaved)}
                            onChange={(e) => setSendEdit((x) => ({ ...x, [l.sku]: clean(e.target.value) }))}
                            inputMode="numeric"
                            className="num ml-auto w-20 text-right"
                            invalid={sBad}
                            disabled={busy !== null}
                          />
                        ) : null}
                      </Td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </Table>

          {locked ? (
            <Banner tone="success" title="Your part is done for this order">
              Every pack left is ready. The office sends them as Dispatch {nextNo}.
            </Banner>
          ) : open && editReady ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                onClick={() => setReadyEdit(Object.fromEntries(order.lines.filter((l) => left(l) > 0).map((l) => [l.sku, String(left(l))])))}
                disabled={busy !== null || order.lines.every((l) => left(l) === 0 || readyNow(l) === left(l))}
              >
                Mark all ready
              </Button>
              <Button variant="primary" onClick={() => void saveReady()} loading={busy === "ready"} disabled={!readyChanged || readyBad || short.length > 0 || busy !== null} title={short.length ? "Not enough stock" : readyChanged ? undefined : "Nothing changed yet"}>
                Save
              </Button>
              {Object.keys(readyEdit).length ? (
                <Button variant="ghost" onClick={() => setReadyEdit({})} disabled={busy !== null}>
                  Undo
                </Button>
              ) : null}
              {done ? <span className="text-label text-success">{done}</span> : null}
              {readyBad ? <span className="text-caption text-danger">A whole number, not more than what&apos;s left.</span> : null}
            </div>
          ) : done ? (
            <p className="text-label text-success">{done}</p>
          ) : null}

          {!locked && open && editReady && short.length ? (
            <div className="rounded-sheet border border-danger-soft bg-danger-soft px-4 py-3">
              <p className="font-semibold text-danger">Not enough stock to mark these ready</p>
              {short.map((n) => (
                <p key={n.key} className="mt-0.5 text-label text-ink">
                  {n.name}: {formatQuantity(n.milli, unitOf(n.unit))} needed, only {formatQuantity(n.free, unitOf(n.unit))} free in stock.
                </p>
              ))}
              <p className="mt-1 text-label text-ink-muted">Made them just now? Log the production first, then mark them ready.</p>
              {canLogProduction ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Factory />}
                  className="mt-2"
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
            <div className="flex flex-wrap items-center gap-3 rounded-sheet border border-warning-soft bg-warning-soft px-4 py-3">
              <p className="min-w-0 flex-1 text-label text-ink">
                <span className="font-semibold">Made these just now?</span> Log{" "}
                {made.map((m) => `${m.name} ${formatQuantity(m.qtyMilli, (m.baseUnit === "kg" || m.baseUnit === "piece" ? m.baseUnit : "L") as BaseUnit)}`).join(", ")} so stock is right.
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
                No, from stock
              </Button>
            </div>
          ) : null}

          {!canDispatch && open && anyReadyToSend && !locked ? (
            <p className="text-label text-ink-muted">
              {order.lines.reduce((s, l) => s + readyNowSaved(l), 0)} packs ready. The office sends them as Dispatch {nextNo}.
            </p>
          ) : null}
          {canDispatch && open && anyReadyToSend ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="Dispatch note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Note, e.g. truck number (optional)" className="min-w-56 flex-1" disabled={busy !== null} />
              <Button variant="primary" icon={<Truck />} onClick={() => void dispatch()} loading={busy === "dispatch"} disabled={sendTotal === 0 || sendBad || busy !== null}>
                Send as Dispatch {nextNo} ({sendTotal} pack{sendTotal === 1 ? "" : "s"})
              </Button>
              {sendBad ? <p className="w-full text-caption text-danger">Send only packs that are ready and not sent yet.</p> : null}
            </div>
          ) : null}
          {error ? <FormError>{error}</FormError> : null}
        </div>
      )}

      {order.dispatches.length ? (
        <div className="mt-5 space-y-2">
          <p className="text-label font-medium text-ink">Dispatches</p>
          {order.dispatches.map((d) => (
            <div key={d.id} className="rounded-control border border-line px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-semibold text-ink">Dispatch {d.no}</span>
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
                    <Button size="sm" icon={<ReceiptIndianRupee />} onClick={() => navigate(`/sales/new?order=${encodeURIComponent(order.id)}&dispatch=${encodeURIComponent(d.id)}`)}>
                      Make invoice
                    </Button>
                  ) : (
                    <Badge tone="neutral">Invoice not made yet</Badge>
                  )}
                </span>
              </div>
              <p className="mt-1 text-label text-ink">{d.lines.map((x) => `${x.productName} ${x.packLabel} × ${x.packs}`).join(", ")}</p>
              {d.note ? <p className="selectable mt-0.5 text-caption text-ink-muted">“{d.note}”</p> : null}
            </div>
          ))}
        </div>
      ) : null}
    </Section>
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
