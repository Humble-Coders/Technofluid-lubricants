import clsx from "clsx";
import { Factory, ReceiptIndianRupee, Truck } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { formatQuantity, readinessLineKey, type BaseUnit } from "@technofluid/core";
import { Badge, Banner, Button, FormError, Input, Section } from "@/components/ui";
import { createDispatch, markOrderReady, newDispatchRequestId, type OrderLine, type WebsiteOrder } from "@/services/orderService";
import { orderTime } from "./orderText";
import type { OrderReadiness } from "./useReadiness";

const CAN_PROGRESS = ["accepted", "in_production", "partly_ready", "ready_to_dispatch", "invoice_raised", "part_dispatched"];
const toInt = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);
const clean = (s: string) => s.replace(/\D/g, "").slice(0, 6);

/**
 * Ready and dispatch, product by product (Sharnya, 29 Dec 2026). Each product shows the working
 * out: ordered, minus each dispatch (with its invoice), equals what's left, and of what's left
 * how much is ready. The factory marks packs ready (of what's left); the office sends ready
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
  /** Just marked ready: what was made, to log in the Daily journal (marking ready doesn't change stock). */
  const [made, setMade] = useState<{ productKey: string; name: string; qtyMilli: number; baseUnit: string }[] | null>(null);

  const left = (l: OrderLine) => l.packs - l.sentPacks;
  const readyNowSaved = (l: OrderLine) => Math.max(0, l.readyPacks - l.sentPacks);
  const readyNow = (l: OrderLine) => (l.sku in readyEdit ? toInt(readyEdit[l.sku]!) : readyNowSaved(l));
  const sendNow = (l: OrderLine) => (l.sku in sendEdit ? toInt(sendEdit[l.sku]!) : readyNowSaved(l));

  const readyChanged = order.lines.some((l) => l.sku in readyEdit && readyNow(l) !== readyNowSaved(l));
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
      // Packs newly marked ready, per product stock (litres / kg), for the production reminder.
      const byKey = new Map<string, { productKey: string; name: string; qtyMilli: number; baseUnit: string }>();
      for (const l of order.lines) {
        const more = readyNow(l) - readyNowSaved(l);
        if (more <= 0 || !l.productKey || l.packQtyMilli <= 0) continue;
        const prev = byKey.get(l.productKey);
        byKey.set(l.productKey, { productKey: l.productKey, name: l.productName, baseUnit: l.baseUnit, qtyMilli: (prev?.qtyMilli ?? 0) + more * l.packQtyMilli });
      }
      setMade(byKey.size ? [...byKey.values()] : null);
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
    <Section title="Ready and dispatch" className="mt-0!" description={open ? "For each product: what was ordered, what each dispatch took, and what's left. Mark how many of what's left are ready; send ready packs as a dispatch." : undefined}>
      {order.status === "pending" ? (
        <Banner tone="info">The office accepts the order first. Then products can be marked ready.</Banner>
      ) : !order.lines.length ? (
        <p className="text-body text-ink-muted">An older order without product lines.</p>
      ) : (
        <div className="space-y-3">
          {order.lines.map((l) => {
            const dispatched = order.dispatches.flatMap((d) => d.lines.filter((x) => x.sku === l.sku).map((x) => ({ d, packs: x.packs })));
            const leftNow = left(l);
            const rSaved = readyNowSaved(l);
            const rTyped = readyNow(l);
            const rBad = Number.isNaN(rTyped) || rTyped < 0 || rTyped > leftNow;
            const sTyped = sendNow(l);
            const sBad = Number.isNaN(sTyped) || sTyped < 0 || sTyped > rSaved;
            const stockOk = readiness.known ? readiness.byLine.get(readinessLineKey(order.id, l.sku)) : undefined;
            return (
              <div key={l.sku} className="rounded-sheet border border-line">
                <div className="flex items-baseline justify-between gap-3 border-b border-line-row px-4 py-2.5">
                  <p className="min-w-0 font-medium text-ink">
                    {l.productName} <span className="font-normal text-ink-muted">· {l.packLabel}</span>
                  </p>
                </div>
                <dl className="divide-y divide-line-row px-4 text-body">
                  <Row label="Ordered" value={l.packs} />
                  {dispatched.map(({ d, packs }) => (
                    <Row
                      key={d.id}
                      label={`Dispatch ${d.no}`}
                      hint={orderTime(d.at)}
                      value={`− ${packs}`}
                      status={
                        <>
                          <Badge tone="success">Sent</Badge>
                          {d.invoice ? <Badge tone="info">Invoice {d.invoice.invoiceNo}</Badge> : <Badge tone="neutral">Invoice not made yet</Badge>}
                        </>
                      }
                    />
                  ))}
                  <Row
                    label={dispatched.length ? "Left to send" : "To send"}
                    value={leftNow}
                    strong
                    status={
                      leftNow === 0 ? (
                        <Badge tone="success">All sent</Badge>
                      ) : rSaved === leftNow ? (
                        <Badge tone="info">All {leftNow} ready to send</Badge>
                      ) : rSaved > 0 ? (
                        <Badge tone="warning">
                          {rSaved} ready, {leftNow - rSaved} not ready
                        </Badge>
                      ) : (
                        <>
                          <Badge tone="neutral">Not ready yet</Badge>
                          {stockOk === true ? <Badge tone="success">In stock</Badge> : stockOk === false ? <Badge tone="danger">To make</Badge> : null}
                        </>
                      )
                    }
                  />
                  {leftNow > 0 && rSaved > 0 ? (
                    <Row
                      label="Of these, ready"
                      hint={lastReady(l.sku)}
                      value={rSaved}
                      status={rSaved >= leftNow ? <Badge tone="success">All packed</Badge> : <Badge tone="warning">{leftNow - rSaved} still to make</Badge>}
                    />
                  ) : null}
                </dl>
                {open && leftNow > 0 && (editReady || (canDispatch && rSaved > 0)) ? (
                  <div className="flex flex-wrap items-end gap-4 border-t border-line-row bg-surface-alt px-4 py-3">
                    {editReady ? (
                      <label className="flex flex-col gap-1">
                        <span className="text-label text-ink-muted">Ready now, of the {leftNow} left</span>
                        <span className="flex items-center gap-1.5">
                          <Input
                            aria-label={`Packs of ${l.productName} ${l.packLabel} ready now, of ${leftNow} left`}
                            value={l.sku in readyEdit ? readyEdit[l.sku] : String(rSaved)}
                            onChange={(e) => setReadyEdit((x) => ({ ...x, [l.sku]: clean(e.target.value) }))}
                            inputMode="numeric"
                            className="num w-20 text-right"
                            invalid={rBad}
                            disabled={busy !== null}
                          />
                          <Button size="sm" variant="ghost" onClick={() => setReadyEdit((x) => ({ ...x, [l.sku]: String(leftNow) }))} disabled={busy !== null || rTyped === leftNow}>
                            All {leftNow}
                          </Button>
                        </span>
                      </label>
                    ) : null}
                    {canDispatch && rSaved > 0 ? (
                      <label className="flex flex-col gap-1">
                        <span className="text-label text-ink-muted">Send now, of the {rSaved} ready</span>
                        <Input
                          aria-label={`Packs of ${l.productName} ${l.packLabel} to send now`}
                          value={l.sku in sendEdit ? sendEdit[l.sku] : String(rSaved)}
                          onChange={(e) => setSendEdit((x) => ({ ...x, [l.sku]: clean(e.target.value) }))}
                          inputMode="numeric"
                          className="num w-20 text-right"
                          invalid={sBad}
                          disabled={busy !== null}
                        />
                      </label>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}

          {made && canLogProduction ? (
            <div className="rounded-sheet border border-warning-soft bg-warning-soft px-4 py-3">
              <p className="font-semibold text-ink">Did you make these just now? Log the production</p>
              <p className="mt-0.5 text-label text-ink-muted">
                Marking packs ready doesn&apos;t change stock. Log what was made so stock goes up and the raw materials used come out:{" "}
                <span className="font-medium text-ink">{made.map((m) => `${m.name} ${formatQuantity(m.qtyMilli, (m.baseUnit === "kg" || m.baseUnit === "piece" ? m.baseUnit : "L") as BaseUnit)}`).join(", ")}</span>.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  icon={<Factory />}
                  onClick={() =>
                    navigate(
                      `/stock?tab=journal&make=${made.map((m) => `${encodeURIComponent(m.productKey)}:${Math.round(m.qtyMilli)}`).join(",")}&note=${encodeURIComponent(`Made for order ${order.id.slice(0, 8)}`)}`,
                    )
                  }
                >
                  Log production
                </Button>
                <Button variant="ghost" onClick={() => setMade(null)}>
                  Not now (they came from stock)
                </Button>
              </div>
            </div>
          ) : null}
          {locked ? (
            <Banner tone="success" title="Your part is done for this order">
              Every pack left is made and marked ready. The office (Admin or Accounts) sends them as Dispatch {nextNo} and makes the invoice.
            </Banner>
          ) : open && editReady ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => void saveReady()} loading={busy === "ready"} disabled={!readyChanged || readyBad || busy !== null} title={readyChanged ? undefined : "Nothing changed yet"}>
                Save what&apos;s ready
              </Button>
              {Object.keys(readyEdit).length ? (
                <Button variant="ghost" onClick={() => setReadyEdit({})} disabled={busy !== null}>
                  Undo
                </Button>
              ) : null}
              {done ? <span className="text-label text-success">{done}</span> : null}
              {readyBad ? <span className="text-caption text-danger">Ready packs must be a whole number, not more than what&apos;s left.</span> : null}
            </div>
          ) : done ? (
            <p className="text-label text-success">{done}</p>
          ) : null}

          {!canDispatch && open && anyReadyToSend && !locked ? (
            <Banner tone="info" title={`${order.lines.reduce((s, l) => s + readyNowSaved(l), 0)} packs ready to send`}>
              The office (Admin or Accounts) sends them: they make Dispatch {nextNo} on this order, then its invoice.
            </Banner>
          ) : null}
          {canDispatch && open && anyReadyToSend ? (
            <div className="rounded-sheet border border-accent-100 bg-accent-50 p-4">
              <p className="text-title font-semibold text-ink">Dispatch {nextNo}</p>
              <p className="mt-0.5 text-label text-ink-muted">Sends the packs in “Send now”. Then make its invoice from the dispatch.</p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Input aria-label="Dispatch note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Note, e.g. truck number (optional)" className="min-w-64 flex-1" disabled={busy !== null} />
                <Button variant="primary" icon={<Truck />} onClick={() => void dispatch()} loading={busy === "dispatch"} disabled={sendTotal === 0 || sendBad || busy !== null}>
                  Make dispatch {nextNo} ({sendTotal} pack{sendTotal === 1 ? "" : "s"})
                </Button>
              </div>
              {sendBad ? <p className="mt-2 text-caption text-danger">You can send only packs that are ready and not sent yet.</p> : null}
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

/** One line of a product's working out: label (and when), the number, and its status. */
function Row({ label, hint, value, status, strong }: { label: string; hint?: string; value: number | string; status?: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
      <dt className={clsx("min-w-32 text-ink-muted", strong && "font-medium text-ink")}>
        {label}
        {hint ? <span className="ml-1.5 text-caption text-ink-subtle">{hint}</span> : null}
      </dt>
      <dd className={clsx("num w-14 text-right", strong ? "font-semibold text-ink" : "text-ink")}>{value}</dd>
      {status ? <dd className="flex flex-wrap gap-1.5">{status}</dd> : null}
    </div>
  );
}
