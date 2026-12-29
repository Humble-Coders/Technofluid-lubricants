import { ReceiptIndianRupee, Truck } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { useId, useMemo, useRef, useState } from "react";
import { Badge, Banner, Button, FormError, Input, Section, Table, Td, Th, Tr } from "@/components/ui";
import { createDispatch, markOrderReady, newDispatchRequestId, type WebsiteOrder } from "@/services/orderService";
import { orderTime } from "./orderText";

const CAN_PROGRESS = ["accepted", "in_production", "partly_ready", "ready_to_dispatch", "invoice_raised", "part_dispatched"];
const toInt = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);

/**
 * Ready and dispatch, product by product (Sharnya, 29 Dec 2026): the factory marks how many packs
 * of each product are ready (a product can be split, "6 of 10"); the office sends ready packs now
 * as a numbered dispatch, the rest later. The order's status follows by itself.
 */
export function DispatchSection({ order, canMarkReady, canDispatch, canInvoice, office }: { order: WebsiteOrder; canMarkReady: boolean; canDispatch: boolean; canInvoice: boolean; office: boolean }) {
  const id = useId();
  const navigate = useNavigate();
  const open = CAN_PROGRESS.includes(order.status) && order.lines.length > 0;
  const savedReady = useMemo(() => Object.fromEntries(order.lines.map((l) => [l.sku, String(l.readyPacks)])), [order.lines]);
  const [ready, setReady] = useState<Record<string, string>>(savedReady);
  const freeOf = (sku: string) => {
    const l = order.lines.find((x) => x.sku === sku);
    return l ? Math.max(0, l.readyPacks - l.sentPacks) : 0;
  };
  const [send, setSend] = useState<Record<string, string>>(() => Object.fromEntries(order.lines.map((l) => [l.sku, String(Math.max(0, l.readyPacks - l.sentPacks))])));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"ready" | "dispatch" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const requestId = useRef(newDispatchRequestId());

  const readyChanged = order.lines.some((l) => ready[l.sku] !== savedReady[l.sku]);
  const readyBad = order.lines.some((l) => {
    const n = toInt(ready[l.sku] ?? "");
    return Number.isNaN(n) || n > l.packs || n < l.sentPacks;
  });
  const sendTotal = order.lines.reduce((s, l) => s + (toInt(send[l.sku] ?? "") || 0), 0);
  const sendBad = order.lines.some((l) => {
    const n = toInt(send[l.sku] ?? "0");
    return Number.isNaN(n) || n > freeOf(l.sku);
  });
  const anyFree = order.lines.some((l) => freeOf(l.sku) > 0);
  const nextNo = order.dispatches.length + 1;

  const saveReady = async () => {
    setBusy("ready");
    setError(null);
    setDone(null);
    try {
      await markOrderReady(order.id, Object.fromEntries(order.lines.map((l) => [l.sku, toInt(ready[l.sku] ?? "0")])));
      setDone("Saved what's ready.");
      // What can be sent now follows what's ready.
      setSend(Object.fromEntries(order.lines.map((l) => [l.sku, String(Math.max(0, toInt(ready[l.sku] ?? "0") - l.sentPacks))])));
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
      const sendNow = Object.fromEntries(order.lines.map((l) => [l.sku, toInt(send[l.sku] ?? "0") || 0]).filter(([, n]) => (n as number) > 0));
      const r = await createDispatch(order.id, requestId.current, sendNow, note);
      requestId.current = newDispatchRequestId();
      setNote("");
      setSend(Object.fromEntries(order.lines.map((l) => [l.sku, "0"])));
      setDone(`Dispatch ${r.dispatchNo} made.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section
      title="Ready and dispatch"
      className="mt-0!"
      description={open ? "Mark how many packs of each product are ready. Send ready packs now; the rest can go in a later dispatch." : undefined}
    >
      {order.status === "pending" ? (
        <Banner tone="info">The office accepts the order first. Then products can be marked ready.</Banner>
      ) : !order.lines.length ? (
        <p className="text-body text-ink-muted">An older order without product lines.</p>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Product</Th>
                <Th align="right">Ordered</Th>
                <Th align="right">Ready</Th>
                <Th align="right">Sent</Th>
                {canDispatch && open ? <Th align="right">Send now</Th> : null}
              </tr>
            </thead>
            <tbody>
              {order.lines.map((l) => {
                const r = toInt(ready[l.sku] ?? "");
                const rBad = Number.isNaN(r) || r > l.packs || r < l.sentPacks;
                const s = toInt(send[l.sku] ?? "0");
                const sBad = Number.isNaN(s) || s > freeOf(l.sku);
                return (
                  <Tr key={l.sku}>
                    <Td>
                      <span className="block font-medium">{l.productName}</span>
                      <span className="block text-caption text-ink-subtle">{l.packLabel}</span>
                    </Td>
                    <Td num>{l.packs}</Td>
                    <Td num>
                      {canMarkReady && open ? (
                        <div className="flex items-center justify-end gap-1.5">
                          <Input
                            aria-label={`Packs of ${l.productName} ${l.packLabel} ready`}
                            value={ready[l.sku] ?? ""}
                            onChange={(e) => setReady((x) => ({ ...x, [l.sku]: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
                            inputMode="numeric"
                            className="num w-16 text-right"
                            invalid={rBad}
                            disabled={busy !== null}
                          />
                          <Button size="sm" variant="ghost" onClick={() => setReady((x) => ({ ...x, [l.sku]: String(l.packs) }))} disabled={busy !== null || r === l.packs}>
                            All
                          </Button>
                        </div>
                      ) : (
                        <span className={l.readyPacks === l.packs ? "text-success" : undefined}>{l.readyPacks}</span>
                      )}
                    </Td>
                    <Td num>{l.sentPacks ? <span className={l.sentPacks === l.packs ? "text-success" : undefined}>{l.sentPacks}</span> : "—"}</Td>
                    {canDispatch && open ? (
                      <Td num>
                        {freeOf(l.sku) > 0 ? (
                          <Input
                            aria-label={`Packs of ${l.productName} ${l.packLabel} to send now`}
                            value={send[l.sku] ?? ""}
                            onChange={(e) => setSend((x) => ({ ...x, [l.sku]: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
                            inputMode="numeric"
                            className="num ml-auto w-16 text-right"
                            invalid={sBad}
                            disabled={busy !== null}
                          />
                        ) : (
                          <span className="text-ink-faint">{l.sentPacks === l.packs ? "All sent" : "Not ready"}</span>
                        )}
                      </Td>
                    ) : null}
                  </Tr>
                );
              })}
            </tbody>
          </Table>

          {open ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {canMarkReady ? (
                <>
                  <Button onClick={() => void saveReady()} loading={busy === "ready"} disabled={!readyChanged || readyBad || busy !== null} title={readyChanged ? undefined : "Nothing changed yet"}>
                    Save what&apos;s ready
                  </Button>
                  {readyChanged ? (
                    <Button variant="ghost" onClick={() => setReady(savedReady)} disabled={busy !== null}>
                      Undo
                    </Button>
                  ) : null}
                </>
              ) : null}
              {done ? <span className="text-label text-success">{done}</span> : null}
            </div>
          ) : null}
          {readyBad && canMarkReady && open ? <p className="mt-2 text-caption text-danger">Ready packs must be a whole number, not more than ordered and not less than already sent.</p> : null}

          {canDispatch && open && anyFree ? (
            <div className="mt-4 rounded-sheet border border-line bg-surface-alt p-4">
              <p className="text-title font-semibold text-ink">Dispatch {nextNo}</p>
              <p className="mt-0.5 text-label text-ink-muted">Sends the packs in “Send now”. Then make its invoice from the dispatch below.</p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Input id={`${id}-note`} aria-label="Dispatch note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Note, e.g. truck number (optional)" className="min-w-64 flex-1" disabled={busy !== null} />
                <Button variant="primary" icon={<Truck />} onClick={() => void dispatch()} loading={busy === "dispatch"} disabled={sendTotal === 0 || sendBad || busy !== null}>
                  Make dispatch {nextNo} ({sendTotal} pack{sendTotal === 1 ? "" : "s"})
                </Button>
              </div>
              {sendBad ? <p className="mt-2 text-caption text-danger">You can send only packs that are ready and not sent yet.</p> : null}
            </div>
          ) : null}
          {error ? <FormError className="mt-3">{error}</FormError> : null}
        </>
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
              <p className="mt-1 text-label text-ink">{d.lines.map((l) => `${l.productName} ${l.packLabel} × ${l.packs}`).join(", ")}</p>
              {d.note ? <p className="selectable mt-0.5 text-caption text-ink-muted">“{d.note}”</p> : null}
            </div>
          ))}
        </div>
      ) : null}
    </Section>
  );
}
