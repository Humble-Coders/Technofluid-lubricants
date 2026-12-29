import { PackageCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button, Checkbox, Field, FormError, Input, Select } from "@/components/ui";
import { orderNo, orderTime } from "@/features/orders/orderText";
import { createDispatch, markOrderReady, newDispatchRequestId, watchDistributorOpenOrders, type WebsiteOrder } from "@/services/orderService";

const clean = (s: string) => s.replace(/\D/g, "").slice(0, 6);
const toInt = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);

/**
 * New sale → From an order (Sharnya, 29 Dec 2026): bill packs still to send on one of this
 * distributor's open orders. Makes the dispatch (marking packs ready first when needed, once
 * you confirm they're packed) and then fills the invoice from that dispatch, linked to the
 * order at the order's prices, the same as "Make invoice" on the order.
 */
export function FromOrderBox({ distributorId, distributorName }: { distributorId: string; distributorName: string }) {
  const navigate = useNavigate();
  const [orders, setOrders] = useState<WebsiteOrder[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [orderId, setOrderId] = useState("");
  const [send, setSend] = useState<Record<string, string>>({});
  const [packed, setPacked] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(newDispatchRequestId());

  useEffect(() => watchDistributorOpenOrders(distributorId, setOrders, (e) => setLoadError(e.message)), [distributorId]);
  // One open order: picked straight away.
  useEffect(() => {
    if (orders && orders.length === 1 && !orderId) setOrderId(orders[0]!.id);
  }, [orders, orderId]);

  if (loadError) return <FormError className="mt-3">Couldn&apos;t load {distributorName}&apos;s orders. {loadError}</FormError>;
  if (!orders || orders.length === 0) return null;

  const order = orders.find((o) => o.id === orderId) ?? null;
  const lines = order ? order.lines.filter((l) => l.packs > l.sentPacks) : [];
  const left = (sku: string) => {
    const l = lines.find((x) => x.sku === sku)!;
    return l.packs - l.sentPacks;
  };
  const readyNotSent = (sku: string) => {
    const l = lines.find((x) => x.sku === sku)!;
    return Math.max(0, l.readyPacks - l.sentPacks);
  };
  // Starts at everything still to send.
  const sendOf = (sku: string) => (sku in send ? toInt(send[sku]!) : left(sku));
  const total = lines.reduce((s, l) => s + (sendOf(l.sku) || 0), 0);
  const bad = lines.some((l) => {
    const n = sendOf(l.sku);
    return Number.isNaN(n) || n < 0 || n > left(l.sku);
  });
  const notReady = lines.filter((l) => (sendOf(l.sku) || 0) > readyNotSent(l.sku));

  const go = async () => {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      if (notReady.length) {
        // Packs not marked ready yet: marked ready first (you confirmed they're packed).
        // Ready in total = sent + the larger of (ready now, billing now), per product.
        const ready = order.lines.map((l) => {
          const readyNow = Math.max(0, l.readyPacks - l.sentPacks);
          const billing = l.packs > l.sentPacks ? sendOf(l.sku) || 0 : 0;
          return [l.sku, l.sentPacks + Math.max(readyNow, billing)] as const;
        });
        await markOrderReady(order.id, Object.fromEntries(ready));
      }
      const picks = Object.fromEntries(lines.map((l) => [l.sku, sendOf(l.sku) || 0]).filter(([, n]) => (n as number) > 0));
      const id = requestId.current;
      await createDispatch(order.id, id, picks, note);
      requestId.current = newDispatchRequestId();
      // The same screen, now invoicing that dispatch (lines locked, order prices, linked).
      navigate(`/sales/new?order=${encodeURIComponent(order.id)}&dispatch=${encodeURIComponent(id)}`, { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-sheet border border-accent-100 bg-accent-50 p-4">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <PackageCheck className="size-4 text-accent" aria-hidden />
        From an order
      </p>
      <p className="mt-0.5 text-label text-ink-muted">
        {distributorName} has {orders.length} open order{orders.length === 1 ? "" : "s"}. Bill what&apos;s still to send so the invoice is linked to the order and nothing is billed twice.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Field label="Order" htmlFor="from-order">
          <Select
            id="from-order"
            value={orderId}
            onChange={(e) => {
              setOrderId(e.target.value);
              setSend({});
              setPacked(false);
            }}
            disabled={busy}
          >
            <option value="">Choose an order…</option>
            {orders.map((o) => {
              const n = o.lines.reduce((s, l) => s + l.packs - l.sentPacks, 0);
              return (
                <option key={o.id} value={o.id}>
                  {orderNo(o)} · {orderTime(o.placedAt)} · {n} pack{n === 1 ? "" : "s"} to send
                </option>
              );
            })}
          </Select>
        </Field>
        {order ? (
          <Field label="Dispatch note" htmlFor="from-order-note" optional>
            <Input id="from-order-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. truck number" disabled={busy} />
          </Field>
        ) : null}
      </div>

      {order ? (
        <>
          <table className="mt-3 w-full text-body">
            <thead>
              <tr className="text-left text-label text-ink-muted">
                <th className="py-1 font-medium">Product</th>
                <th className="py-1 text-right font-medium">Left to send</th>
                <th className="py-1 text-right font-medium">Ready</th>
                <th className="py-1 text-right font-medium">Bill now</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const n = sendOf(l.sku);
                return (
                  <tr key={l.sku} className="border-t border-accent-100">
                    <td className="py-1.5">
                      <span className="font-medium text-ink">{l.productName}</span> <span className="text-ink-muted">· {l.packLabel}</span>
                    </td>
                    <td className="num py-1.5 text-right">{left(l.sku)}</td>
                    <td className="num py-1.5 text-right">{readyNotSent(l.sku)}</td>
                    <td className="py-1.5 text-right">
                      <Input
                        aria-label={`Packs of ${l.productName} ${l.packLabel} to bill now`}
                        value={l.sku in send ? send[l.sku] : String(left(l.sku))}
                        onChange={(e) => setSend((x) => ({ ...x, [l.sku]: clean(e.target.value) }))}
                        inputMode="numeric"
                        className="num ml-auto w-20 text-right"
                        invalid={Number.isNaN(n) || n < 0 || n > left(l.sku)}
                        disabled={busy}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {notReady.length ? (
            <div className="mt-3">
              <Checkbox
                checked={packed}
                onChange={(e) => setPacked(e.target.checked)}
                label={`${notReady.map((l) => l.productName).join(", ")}: more than marked ready. These packs are packed and ready to go`}
              />
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={() => void go()} loading={busy} disabled={total === 0 || bad || (notReady.length > 0 && !packed)}>
              Make dispatch {order.dispatches.length + 1} and fill the invoice ({total} pack{total === 1 ? "" : "s"})
            </Button>
            {bad ? <span className="text-caption text-danger">Whole numbers, not more than what&apos;s left to send.</span> : null}
          </div>
        </>
      ) : null}
      {error ? <FormError className="mt-3">{error}</FormError> : null}
    </div>
  );
}
