"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useDealerOrders } from "@/lib/hooks/useDealerOrders";
import { cancelDealerOrder } from "@/lib/services/dealerOrderService";
import { useAuth } from "@/lib/useAuth";
import type { DealerOrder } from "@/types/dealerOrder";
import { DealerOrderBuilder } from "./DealerOrderBuilder";
import { DealerOrderLines } from "./DealerOrderLines";
import { dealerOrderStatus } from "./statusText";

function when(v: DealerOrder["createdAt"]): string {
  const d = v && typeof v === "object" && "toDate" in v ? (v as { toDate: () => Date }).toDate() : null;
  return d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";
}

/**
 * A dealer's sent lists and what their distributor did with each. `mine="salesperson"`: the
 * lists a salesperson made for their dealers (30 Dec 2026).
 */
export function DealerLists({ mine = "dealer" }: { mine?: "dealer" | "salesperson" }) {
  const { userData } = useAuth();
  const uid = userData?.uid ?? null;
  const { dealerOrders: all, isLoading, error } = useDealerOrders(uid ? (mine === "dealer" ? { dealerId: uid } : { salespersonId: uid }) : null);
  // A salesperson sees the lists still waiting, and declined ones; accepted ones are orders now.
  const dealerOrders = mine === "dealer" ? all : all.filter((d) => d.madeBy?.uid === uid && (d.status === "sent" || d.status === "declined"));
  const [editing, setEditing] = useState<DealerOrder | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const cancel = async (id: string) => {
    setCancelling(id);
    setActionError(null);
    try {
      await cancelDealerOrder(id);
    } catch {
      setActionError(mine === "dealer" ? "Couldn't cancel: your distributor may have just acted on this list." : "Couldn't cancel: the distributor may have just acted on this list.");
    } finally {
      setCancelling(null);
    }
  };

  if (editing) return <DealerOrderBuilder key={editing.id} editing={editing} onDone={() => setEditing(null)} />;
  if (isLoading) return <p className="py-6 text-sm text-textSecondary">Loading lists…</p>;
  if (error) return <p className="py-6 text-sm text-danger">Couldn&apos;t load the lists: {error}</p>;
  if (dealerOrders.length === 0)
    return mine === "dealer" ? (
      <Card>
        <p className="py-2 text-sm text-textSecondary">You haven&apos;t sent any lists yet.</p>
      </Card>
    ) : null;

  return (
    <section className="space-y-4">
      {mine === "salesperson" ? <h3 className="text-base font-semibold text-textPrimary">Dealer orders with distributors</h3> : null}
      {actionError ? (
        <p className="text-sm text-danger" role="alert">
          {actionError}
        </p>
      ) : null}
      {dealerOrders.map((d) => {
        const s = dealerOrderStatus(d, "dealer");
        return (
          <Card key={d.id}>
            <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-textPrimary">
                  {mine === "salesperson" ? `${d.dealerName} · ` : ""}Sent {when(d.createdAt)} · {d.lines.length} {d.lines.length === 1 ? "product" : "products"}
                </p>
                {mine === "salesperson" ? <p className="text-xs text-textSecondary">To {d.distributorName}</p> : d.madeBy ? <p className="text-xs text-textSecondary">Made by {d.madeBy.name}</p> : null}
                {d.status === "declined" && d.declineReason ? <p className="text-sm text-danger">Reason: {d.declineReason}</p> : null}
              </div>
              <Badge variant={s.tone} asWritten>{s.label}</Badge>
            </div>
            {d.note ? <p className="mb-2 rounded-lg bg-page px-3 py-2 text-sm text-textSecondary">Note: {d.note}</p> : null}
            <DealerOrderLines lines={d.lines} />
            {d.status === "sent" ? (
              <div className="mt-3 flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => void cancel(d.id)} isLoading={cancelling === d.id}>
                  Cancel list
                </Button>
                <Button size="sm" onClick={() => setEditing(d)} disabled={cancelling === d.id}>
                  Change
                </Button>
              </div>
            ) : null}
          </Card>
        );
      })}
    </section>
  );
}
