import { CheckCircle2, ReceiptIndianRupee, Truck } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Badge, Banner, Button, Checkbox, EmptyState, Input, LoadingState, Table, Td, Th, Tr } from "@/components/ui";
import type { LoadState } from "@/hooks/useProducts";
import { createGroupDispatch, markReceived, newDispatchRequestId, type WebsiteOrder } from "@/services/orderService";
import type { Shipment } from "@/services/shipmentService";
import { readyToSend } from "./flowData";
import { orderDate, orderNo } from "./orderText";
import { Stepper, toInt } from "./Stepper";

/**
 * Dispatch (Sharnya, 30 Dec 2026): one card per distributor with everything set aside across
 * their orders, grouped by order. Untick an order to leave it off this truck; what's sent is one
 * dispatch, one invoice. The stock leaves now.
 */
export function DispatchTab({ orders, shipments, canInvoice }: { orders: WebsiteOrder[]; shipments: LoadState<Shipment[]>; canInvoice: boolean }) {
  const navigate = useNavigate();
  const ready = useMemo(() => readyToSend(orders), [orders]);
  const byDistributor = useMemo(() => {
    const m = new Map<string, { name: string; rows: typeof ready }>();
    for (const r of ready) {
      const g = m.get(r.order.distributorId) ?? { name: r.order.distributorName, rows: [] };
      g.rows.push(r);
      m.set(r.order.distributorId, g);
    }
    return [...m.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [ready]);
  const list = shipments.status === "ready" ? shipments.data : [];
  // Kept here: the card goes away once nothing is left to send.
  const [sent, setSent] = useState<{ id: string; no: number; name: string } | null>(null);

  return (
    <div className="mt-6 space-y-6">
      {sent ? (
        <div className="flex flex-wrap items-center gap-3 rounded-control bg-success-soft px-3 py-2 text-label text-success">
          <CheckCircle2 className="size-4" aria-hidden /> Dispatch #{sent.no} to {sent.name} sent. Stock is out.
          {canInvoice ? (
            <Button size="sm" variant="secondary" icon={<ReceiptIndianRupee />} onClick={() => navigate(`/sales/new?shipment=${encodeURIComponent(sent.id)}`)}>
              Make invoice
            </Button>
          ) : null}
        </div>
      ) : null}
      {byDistributor.length === 0 ? (
        <EmptyState icon={<Truck />} title="Nothing to send">
          Packs show here once they're set aside.
        </EmptyState>
      ) : (
        byDistributor.map(([id, g]) => <TruckCard key={id} name={g.name} rows={g.rows} onSent={(x) => setSent({ ...x, name: g.name })} />)
      )}

      <section>
        <p className="mb-2 font-medium text-ink">Recent dispatches</p>
        {shipments.status === "loading" ? (
          <LoadingState />
        ) : list.length === 0 ? (
          <p className="text-label text-ink-muted">None yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>No.</Th>
                <Th>Sent</Th>
                <Th>Distributor</Th>
                <Th align="right">Packs</Th>
                <Th>Invoice</Th>
                <Th>Received</Th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, 50).map((s) => (
                <Tr key={s.id}>
                  <Td className="num font-medium">#{s.no}</Td>
                  <Td className="num whitespace-nowrap">{orderDate(s.at)}</Td>
                  <Td>
                    <span className="block font-medium">{s.distributorName}</span>
                    <span className="block text-caption text-ink-subtle">
                      {s.orders.length} order{s.orders.length === 1 ? "" : "s"}
                      {s.note ? ` · ${s.note}` : ""}
                    </span>
                  </Td>
                  <Td num>{s.lines.reduce((n, l) => n + l.packs, 0)}</Td>
                  <Td>
                    {s.invoice ? (
                      <button type="button" className="font-medium text-accent hover:underline" onClick={() => navigate(`/sales/${s.invoice!.saleId}`)}>
                        {s.invoice.invoiceNo}
                      </button>
                    ) : canInvoice ? (
                      <Button size="sm" icon={<ReceiptIndianRupee />} onClick={() => navigate(`/sales/new?shipment=${encodeURIComponent(s.id)}`)}>
                        Make invoice
                      </Button>
                    ) : (
                      <Badge tone="warning">Not invoiced</Badge>
                    )}
                  </Td>
                  <Td>{s.received ? <Badge tone="success">{s.received.onBehalf ? "Marked by office" : "Received"}</Badge> : <ReceiveButton shipmentId={s.id} />}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>
    </div>
  );
}

function TruckCard({ name, rows, onSent }: { name: string; rows: ReturnType<typeof readyToSend>; onSent: (s: { id: string; no: number }) => void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<Set<string>>(new Set()); // orders left off this truck
  const groups = useMemo(() => {
    const m = new Map<string, typeof rows>();
    for (const r of rows) m.set(r.order.id, [...(m.get(r.order.id) ?? []), r]);
    return [...m.values()];
  }, [rows]);
  const [note, setNote] = useState("");
  const [requestId, setRequestId] = useState(newDispatchRequestId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = (r: (typeof rows)[number]) => `${r.order.id}|${r.line.sku}`;
  const value = (r: (typeof rows)[number]) => typed[key(r)] ?? String(r.packs);
  const packsOf = (r: (typeof rows)[number]) => {
    if (left.has(r.order.id)) return 0;
    const n = toInt(value(r));
    return Number.isNaN(n) ? 0 : Math.min(n, r.packs);
  };
  const total = rows.reduce((s, r) => s + packsOf(r), 0);
  const orderCount = new Set(rows.filter((r) => packsOf(r) > 0).map((r) => r.order.id)).size;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const byOrder = new Map<string, Record<string, number>>();
      for (const r of rows) if (packsOf(r) > 0) byOrder.set(r.order.id, { ...(byOrder.get(r.order.id) ?? {}), [r.line.sku]: packsOf(r) });
      const res = await createGroupDispatch(requestId, [...byOrder.entries()].map(([orderId, send]) => ({ orderId, send })), note);
      onSent({ id: res.shipmentId, no: res.shipmentNo });
      setTyped({});
      setLeft(new Set());
      setNote("");
      setRequestId(newDispatchRequestId());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-sheet border border-line">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
        <span className="font-medium text-ink">{name}</span>
        <span className="text-label text-ink-muted">
          {total} pack{total === 1 ? "" : "s"} · {orderCount} order{orderCount === 1 ? "" : "s"}
        </span>
      </header>
      {groups.map((g) => {
        const o = g[0]!.order;
        const on = !left.has(o.id);
        return (
          <div key={o.id} className="border-b border-line-row last:border-0">
            {groups.length > 1 ? (
              <div className="flex items-center gap-3 bg-surface-alt px-4 py-1.5">
                <Checkbox
                  checked={on}
                  onChange={(e) =>
                    setLeft((x) => {
                      const n = new Set(x);
                      if (e.target.checked) n.delete(o.id);
                      else n.add(o.id);
                      return n;
                    })
                  }
                  label={<span className="num font-medium">{orderNo(o)}</span>}
                />
                <span className="text-caption text-ink-subtle">{orderDate(o.placedAt)}</span>
                {on ? null : <span className="text-caption text-ink-subtle">· not on this truck</span>}
              </div>
            ) : null}
            <ul className={on ? undefined : "opacity-40"}>
              {g.map((r) => (
                <li key={key(r)} className="flex flex-wrap items-center gap-3 px-4 py-2">
                  {groups.length > 1 ? null : <span className="num w-20 font-medium text-ink">{orderNo(r.order)}</span>}
                  <span className="min-w-40 flex-1 truncate text-ink">
                    {r.line.productName} <span className="text-label text-ink-subtle">{r.line.packLabel}</span>
                  </span>
                  <Stepper label={`${orderNo(r.order)} ${r.line.productName}`} value={value(r)} max={r.packs} disabled={!on} onChange={(v) => setTyped((t) => ({ ...t, [key(r)]: v }))} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <footer className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder="Truck / driver (optional)" className="max-w-xs" aria-label="Truck note" />
        <span className="flex-1" />
        <Button variant="primary" icon={<Truck />} onClick={() => void send()} disabled={busy || total === 0} loading={busy}>
          Send {total || ""}
        </Button>
      </footer>
      {error ? (
        <Banner tone="danger" className="mx-4 mb-3">
          {error}
        </Banner>
      ) : null}
    </section>
  );
}

/** The office marks a dispatch received for the distributor (they're told; points are added). */
function ReceiveButton({ shipmentId }: { shipmentId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        size="sm"
        variant="ghost"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await markReceived(shipmentId);
          } catch (e) {
            setError(e instanceof Error ? e.message : "Couldn't save.");
          } finally {
            setBusy(false);
          }
        }}
      >
        Mark received
      </Button>
      {error ? <span className="text-caption text-danger">{error}</span> : null}
    </span>
  );
}
