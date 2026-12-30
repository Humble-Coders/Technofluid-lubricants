"use client";

import { useEffect, useState } from "react";

import { OrderBuilder } from "@/components/orders/OrderBuilder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DeleteConfirmModal } from "@/components/ui/DeleteConfirmModal";
import { changeOrder, markReceived } from "@/lib/api/orders";
import { formatPaise } from "@/lib/format";
import { orderStatusKey, orderStatusLabel, orderStatusTone } from "@/lib/orderStatus";
import { asUrgency, urgencyLabel } from "@/lib/urgency";
import type { Order } from "@/types/order";

const when = (d: Date | null | undefined) =>
  d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";

const placedAt = (o: Order): Date | null => {
  const v = o.createdAt as unknown;
  if (v && typeof (v as { toDate?: () => Date }).toDate === "function") return (v as { toDate: () => Date }).toDate();
  return v instanceof Date ? v : typeof v === "string" ? new Date(v) : null;
};

/**
 * An order's details in a side panel (Sharnya, 29 Dec 2026): products, packs, prices, how soon
 * each is needed, the invoices so far and what happened to it. Whoever placed it can change
 * its products or delete it until the office accepts it (changeOrder checks this again).
 */
export function OrderDetailPanel({ order, myUid, onClose }: { order: Order; myUid: string | null; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !editing && !deleting && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [editing, deleting, onClose]);

  const waiting = orderStatusKey(order.status) === "pending";
  // Older orders don't say who placed them: only newer ones offer change / delete here.
  const mine = Boolean(myUid && order.placedBy?.uid === myUid);
  const canChange = waiting && mine && Boolean(order.lines?.length);
  const lines = order.lines ?? [];
  const total = typeof order.totalPaise === "number" ? order.totalPaise : Math.round(order.totalAmount * 100);

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-textPrimary/30" onClick={() => !editing && !deleting && onClose()} role="presentation">
      <aside
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Order ${order.id.slice(0, 8)}`}
      >
        <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-textPrimary">Order {order.id.slice(0, 8)}</h2>
            <p className="text-sm text-textSecondary">
              {order.distributorName} · placed {when(placedAt(order))}
              {order.placedBy?.name ? ` by ${order.placedBy.name}` : ""}
            </p>
            <div className="mt-2">
              <Badge variant={orderStatusTone(order.status)}>{orderStatusLabel(order.status)}</Badge>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-xl leading-none text-textSecondary hover:bg-page" aria-label="Close">
            ×
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {done ? <p className="rounded-xl border border-success/30 bg-success/5 px-4 py-2.5 text-sm text-success">{done}</p> : null}

          {editing ? (
            <section>
              <h3 className="mb-3 text-base font-semibold text-textPrimary">Change the order</h3>
              <OrderBuilder
                distributorId={order.placedBy?.role === "salesperson" ? order.distributorId : undefined}
                initialLines={lines.map((l) => ({ sku: l.sku, packs: l.packs, urgency: asUrgency(order.urgencyBySku?.[l.sku] ?? l.urgency) }))}
                onPlaced={() => undefined}
                onSave={async (newLines) => {
                  await changeOrder(order.id, { action: "edit", lines: newLines });
                  setEditing(false);
                  setDone("Order changed. The office sees the new products and packs.");
                }}
                onCancel={() => setEditing(false)}
              />
            </section>
          ) : (
            <>
              {canChange ? (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-page px-4 py-3">
                  <p className="min-w-0 flex-1 text-sm text-textSecondary">You placed this order. You can change it or delete it until the office accepts it.</p>
                  <Button variant="secondary" onClick={() => setEditing(true)}>
                    Change order
                  </Button>
                  <Button variant="danger" onClick={() => setDeleting(true)}>
                    Delete order
                  </Button>
                </div>
              ) : waiting && !mine && order.placedBy?.name ? (
                <p className="text-sm text-textSecondary">Only {order.placedBy.name}, who placed this order, can change or delete it before it&apos;s accepted.</p>
              ) : !waiting && mine ? (
                <p className="text-sm text-textSecondary">The office has accepted this order, so it can&apos;t be changed here. Ask the office for any change.</p>
              ) : null}

              <section>
                <h3 className="mb-2 text-base font-semibold text-textPrimary">Products</h3>
                {lines.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-xs text-textSecondary">
                          <th className="py-2 pr-3 font-medium">Product</th>
                          <th className="py-2 pr-3 text-right font-medium">Packs</th>
                          <th className="py-2 pr-3 font-medium">Needed</th>
                          <th className="py-2 pr-3 text-right font-medium">Price / pack</th>
                          <th className="py-2 text-right font-medium">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l) => (
                          <tr key={l.sku} className="border-b border-border last:border-0">
                            <td className="py-2 pr-3">
                              <p className="text-textPrimary">{l.productName}</p>
                              <p className="text-xs text-textSecondary">{l.packLabel}</p>
                            </td>
                            <td className="py-2 pr-3 text-right">{l.packs}</td>
                            <td className="py-2 pr-3">{urgencyLabel(order.urgencyBySku?.[l.sku] ?? l.urgency)}</td>
                            <td className="py-2 pr-3 text-right text-textSecondary">
                              <p>{formatPaise(l.packPricePaise)}</p>
                              {typeof l.listPricePaise === "number" && l.pricePer && l.pricePer !== "per pack" ? (
                                <p className="text-xs">
                                  {formatPaise(l.listPricePaise)} {l.pricePer}
                                </p>
                              ) : null}
                            </td>
                            <td className="py-2 text-right font-medium text-textPrimary">{formatPaise(l.lineTotalPaise)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-textSecondary">{order.itemsSummary || "No products recorded."}</p>
                )}
                <div className="mt-3 flex justify-between border-t border-border pt-3 text-base font-bold text-textPrimary">
                  <span>Total before GST</span>
                  <span>{formatPaise(total)}</span>
                </div>
                <p className="text-xs text-textSecondary">GST is added on the invoice. Prices are the ones when the order was placed.</p>
              </section>

              {order.dispatches?.length ? (
                <section>
                  <h3 className="mb-2 text-base font-semibold text-textPrimary">Dispatches</h3>
                  <ul className="divide-y divide-border rounded-xl border border-border text-sm">
                    {order.dispatches.map((d) => (
                      <DispatchRow key={d.id || d.no} d={d} canReceive={Boolean(myUid && order.distributorId === myUid)} />
                    ))}
                  </ul>
                </section>
              ) : null}

              {order.history?.length ? (
                <section>
                  <h3 className="mb-2 text-base font-semibold text-textPrimary">History</h3>
                  <ol className="space-y-3 border-l border-border pl-4">
                    {order.history.map((h, i) => (
                      <li key={i}>
                        <p className="text-sm font-medium text-textPrimary">{h.text}</p>
                        <p className="text-xs text-textSecondary">
                          {h.by ? `${h.by} · ` : ""}
                          {when(h.at)}
                        </p>
                        {h.note ? <p className="mt-0.5 text-sm text-textSecondary">{h.note}</p> : null}
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}
            </>
          )}
        </div>
      </aside>

      <DeleteConfirmModal
        open={deleting}
        name={`order ${order.id.slice(0, 8)}`}
        title="Delete this order?"
        description="It's removed from your orders and the office won't make it. Dealer lists it was made from go back to waiting."
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          await changeOrder(order.id, { action: "delete" });
          onClose();
        }}
      />
    </div>
  );
}

/** One dispatch: packs, invoice, and Received (the distributor marks it; points are added). */
function DispatchRow({ d, canReceive }: { d: NonNullable<Order["dispatches"]>[number]; canReceive: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [points, setPoints] = useState<number | null>(null);
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <span className="font-medium text-textPrimary">Dispatch {d.shipmentNo ? `#${d.shipmentNo}` : d.no}</span>
      <span className="text-textSecondary">
        {d.packs} pack{d.packs === 1 ? "" : "s"}
        {d.invoiceNo ? ` · invoice ${d.invoiceNo}` : ""}
      </span>
      <span className="flex-1" />
      {d.received ? (
        <Badge variant="success" asWritten>
          Received
        </Badge>
      ) : canReceive && d.shipmentNo ? (
        <Button
          size="sm"
          isLoading={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const r = await markReceived(d.id);
              setPoints(r.points);
            } catch (e) {
              setError(e instanceof Error ? e.message : "Couldn't save. Please try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          Mark received
        </Button>
      ) : (
        <span className="text-xs text-textSecondary">On the way</span>
      )}
      {points !== null ? <span className="w-full text-xs font-medium text-success">+{points} points</span> : null}
      {error ? <span className="w-full text-xs text-danger">{error}</span> : null}
    </li>
  );
}
