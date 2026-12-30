"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useDealerOrders } from "@/lib/hooks/useDealerOrders";
import { declineDealerOrder } from "@/lib/services/dealerOrderService";
import { markSentToDealer } from "@/lib/api/orders";
import { useAuth } from "@/lib/useAuth";
import type { DealerOrder } from "@/types/dealerOrder";
import { DealerOrderLines } from "./DealerOrderLines";
import { dealerOrderStatus } from "./statusText";

function when(v: DealerOrder["createdAt"]): string {
  const d = v && typeof v === "object" && "toDate" in v ? (v as { toDate: () => Date }).toDate() : null;
  return d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
}

/**
 * A distributor's dealer lists (26 Dec 2026): each needs their permission. Pick one or more
 * and make an order from them (they can be changed and put together first), or decline one.
 */
export function DistributorDealerOrders() {
  const router = useRouter();
  const { userData } = useAuth();
  const { dealerOrders, isLoading, error } = useDealerOrders(userData?.uid ? { distributorId: userData.uid } : null);
  const [picked, setPicked] = useState<string[]>([]);
  const [declining, setDeclining] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  const waiting = useMemo(() => dealerOrders.filter((d) => d.status === "sent"), [dealerOrders]);
  // Goods on their way to the distributor or received: waiting to be sent on to the dealer (30 Dec 2026).
  const toSend = useMemo(() => dealerOrders.filter((d) => d.status === "accepted" && !d.sentToDealer && ["part_dispatched", "dispatched", "delivered"].includes(d.orderStatus ?? "")), [dealerOrders]);
  const done = useMemo(() => dealerOrders.filter((d) => d.status !== "sent" && !toSend.includes(d)), [dealerOrders, toSend]);
  const pickedOpen = picked.filter((id) => waiting.some((d) => d.id === id));

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const decline = async (id: string) => {
    if (!userData?.uid) return;
    setBusy(true);
    setActionError(null);
    try {
      await declineDealerOrder(id, reason, { uid: userData.uid, name: userData.name ?? "" });
      setDeclining(null);
      setReason("");
      setPicked((p) => p.filter((x) => x !== id));
    } catch {
      setActionError("Couldn't decline the list. It may have just changed; please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <p className="py-6 text-sm text-textSecondary">Loading dealer orders…</p>;
  if (error) return <p className="py-6 text-sm text-danger">Couldn&apos;t load dealer orders: {error}</p>;

  return (
    <section className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-textPrimary">Waiting for your permission ({waiting.length})</h2>
            <p className="text-sm text-textSecondary">Pick one or more lists to make an order. You can change quantities and put lists together before placing it.</p>
          </div>
          <Button disabled={pickedOpen.length === 0} onClick={() => router.push(`/distributor/place-order?from=${pickedOpen.map(encodeURIComponent).join(",")}`)}>
            {pickedOpen.length > 1 ? `Make one order from ${pickedOpen.length} lists` : "Make order"}
          </Button>
        </div>
        {actionError ? (
          <p className="mt-3 text-sm text-danger" role="alert">
            {actionError}
          </p>
        ) : null}
      </Card>

      {waiting.length === 0 ? (
        <Card>
          <p className="py-2 text-sm text-textSecondary">No dealer lists are waiting.</p>
        </Card>
      ) : (
        waiting.map((d) => (
          <Card key={d.id}>
            <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
              <label className="flex cursor-pointer items-start gap-3">
                <input type="checkbox" checked={picked.includes(d.id)} onChange={() => toggle(d.id)} className="mt-1 h-4 w-4 accent-[color:var(--color-accent)]" />
                <span>
                  <span className="block font-semibold text-textPrimary">{d.dealerName}</span>
                  <span className="block text-xs text-textSecondary">
                    Sent {when(d.createdAt)} · {d.lines.length} {d.lines.length === 1 ? "product" : "products"}
                    {d.madeBy ? ` · by ${d.madeBy.name}` : ""}
                  </span>
                </span>
              </label>
              {declining === d.id ? null : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setDeclining(d.id);
                    setReason("");
                  }}
                >
                  Decline
                </Button>
              )}
            </div>
            {d.note ? <p className="mb-2 rounded-lg bg-page px-3 py-2 text-sm text-textSecondary">Note: {d.note}</p> : null}
            <DealerOrderLines lines={d.lines} />
            {declining === d.id ? (
              <div className="mt-3 space-y-2 rounded-xl border border-border p-3">
                <label htmlFor={`reason-${d.id}`} className="block text-sm font-medium text-textPrimary">
                  Reason (the dealer sees it, optional)
                </label>
                <input
                  id={`reason-${d.id}`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value.slice(0, 200))}
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-textPrimary outline-none focus:border-accent"
                />
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setDeclining(null)} disabled={busy}>
                    Keep it
                  </Button>
                  <Button size="sm" onClick={() => void decline(d.id)} isLoading={busy}>
                    Decline list
                  </Button>
                </div>
              </div>
            ) : null}
          </Card>
        ))
      )}

      {toSend.length ? (
        <Card>
          <h3 className="mb-2 text-base font-semibold text-textPrimary">To send to dealers</h3>
          <ul className="divide-y divide-border">
            {toSend.map((d) => (
              <SendOnRow key={d.id} d={d} />
            ))}
          </ul>
        </Card>
      ) : null}

      {done.length ? (
        <Card>
          <button type="button" onClick={() => setShowDone((v) => !v)} className="text-sm font-medium text-textPrimary">
            {showDone ? "Hide" : "Show"} earlier lists ({done.length})
          </button>
          {showDone ? (
            <ul className="mt-3 divide-y divide-border">
              {done.map((d) => {
                const s = dealerOrderStatus(d, "distributor");
                return (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="text-textPrimary">
                      {d.dealerName} <span className="text-xs text-textSecondary">· {when(d.createdAt)} · {d.lines.length} products</span>
                    </span>
                    <Badge variant={s.tone} asWritten>{s.label}</Badge>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </Card>
      ) : null}
    </section>
  );
}

/** A dealer's goods: mark them sent on once received (the dealer is told). */
function SendOnRow({ d }: { d: DealerOrder }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = dealerOrderStatus(d, "distributor");
  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
      <span className="font-medium text-textPrimary">{d.dealerName}</span>
      <Badge variant={s.tone} asWritten>
        {s.label}
      </Badge>
      <span className="flex-1" />
      <Button
        size="sm"
        isLoading={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await markSentToDealer(d.id);
          } catch (e) {
            setError(e instanceof Error ? e.message : "Couldn't save. Please try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        Sent to dealer
      </Button>
      {error ? <span className="w-full text-xs text-danger">{error}</span> : null}
    </li>
  );
}

