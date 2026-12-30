// File: frontend/app/(dashboard)/distributor/place-order/page.tsx
"use client";

import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { OrderBuilder, type StartLine } from "@/components/orders/OrderBuilder";
import { Card } from "@/components/ui/card";
import { useDealerOrders } from "@/lib/hooks/useDealerOrders";
import { useAuth } from "@/lib/useAuth";
import { mostUrgent } from "@/lib/urgency";

/**
 * A distributor places an order for themselves. Prices come from the server (the product
 * master's Distributor price); the order is saved as pending (placeOrder, 26 Dec 2026).
 * Opened from "Dealer orders" (?from=list1,list2) it starts with those dealer lists put
 * together: the same product adds up and keeps the most urgent need. Everything can be
 * changed before placing; placing the order gives the dealers' lists permission.
 */
export default function PlaceOrderPage() {
  return (
    <Suspense fallback={<p className="py-6 text-sm text-textSecondary">Loading…</p>}>
      <PlaceOrder />
    </Suspense>
  );
}

function PlaceOrder() {
  const router = useRouter();
  const params = useSearchParams();
  const { userData } = useAuth();
  const [placed, setPlaced] = useState(false);
  const fromIds = useMemo(() => (params.get("from") ?? "").split(",").filter(Boolean), [params]);
  const { dealerOrders, isLoading } = useDealerOrders(fromIds.length && userData?.uid ? { distributorId: userData.uid } : null);

  const chosen = useMemo(() => dealerOrders.filter((d) => fromIds.includes(d.id) && d.status === "sent"), [dealerOrders, fromIds]);
  const startLines = useMemo(() => {
    const bySku = new Map<string, StartLine>();
    chosen.forEach((d) =>
      d.lines.forEach((l) => {
        const had = bySku.get(l.sku);
        bySku.set(l.sku, had ? { sku: l.sku, packs: had.packs + l.packs, urgency: mostUrgent(had.urgency, l.urgency) } : { sku: l.sku, packs: l.packs, urgency: l.urgency });
      }),
    );
    return [...bySku.values()];
  }, [chosen]);

  if (placed) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-success/15">
          <svg viewBox="0 0 24 24" className="h-7 w-7 text-success" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </div>
        <h2 className="text-xl font-semibold text-textPrimary">Order placed</h2>
        <p className="mt-2 text-sm text-textSecondary">Redirecting to your orders…</p>
      </div>
    );
  }

  if (fromIds.length && isLoading) return <p className="py-6 text-sm text-textSecondary">Loading the dealer lists…</p>;

  return (
    <section className="space-y-5">
      <Card>
        <h3 className="mb-1 text-base font-semibold text-textPrimary">New order</h3>
        {fromIds.length ? (
          chosen.length ? (
            <p className="mb-4 text-sm text-textSecondary">
              From {chosen.map((d) => d.dealerName).join(", ")}&apos;s {chosen.length === 1 ? "list" : "lists"}. Change anything you need, then place the order: that gives {chosen.length === 1 ? "the dealer" : "the dealers"} your permission.
            </p>
          ) : (
            <p className="mb-4 text-sm text-danger">Those dealer lists are no longer waiting (already ordered, declined or cancelled).</p>
          )
        ) : (
          <div className="mb-4" />
        )}
        <OrderBuilder
          key={chosen.map((d) => d.id).join(",")}
          initialLines={startLines}
          fromDealerOrders={chosen.map((d) => d.id)}
          onPlaced={() => {
            setPlaced(true);
            setTimeout(() => router.push(chosen.length ? "/distributor/dealer-orders" : "/distributor/orders"), 1500);
          }}
        />
      </Card>
    </section>
  );
}
