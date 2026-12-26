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

/** A dealer's sent lists and what their distributor did with each. */
export function DealerLists() {
  const { userData } = useAuth();
  const { dealerOrders, isLoading, error } = useDealerOrders(userData?.uid ? { dealerId: userData.uid } : null);
  const [editing, setEditing] = useState<DealerOrder | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const cancel = async (id: string) => {
    setCancelling(id);
    setActionError(null);
    try {
      await cancelDealerOrder(id);
    } catch {
      setActionError("Couldn't cancel: your distributor may have just acted on this list.");
    } finally {
      setCancelling(null);
    }
  };

  if (editing) return <DealerOrderBuilder key={editing.id} editing={editing} onDone={() => setEditing(null)} />;
  if (isLoading) return <p className="py-6 text-sm text-textSecondary">Loading your lists…</p>;
  if (error) return <p className="py-6 text-sm text-danger">Couldn&apos;t load your lists: {error}</p>;
  if (dealerOrders.length === 0)
    return (
      <Card>
        <p className="py-2 text-sm text-textSecondary">You haven&apos;t sent any lists yet.</p>
      </Card>
    );

  return (
    <section className="space-y-4">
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
                  Sent {when(d.createdAt)} · {d.lines.length} {d.lines.length === 1 ? "product" : "products"}
                </p>
                {d.status === "declined" && d.declineReason ? <p className="text-sm text-danger">Reason: {d.declineReason}</p> : null}
              </div>
              <Badge variant={s.tone} asWritten>{s.label}</Badge>
            </div>
            {d.note ? <p className="mb-2 rounded-lg bg-page px-3 py-2 text-sm text-textSecondary">Your note: {d.note}</p> : null}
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
