// File: frontend/app/(dashboard)/distributor/place-order/page.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { OrderBuilder } from "@/components/orders/OrderBuilder";
import { Card } from "@/components/ui/card";

/**
 * A distributor places an order for themselves. Prices come from the server (the product
 * master's Distributor price); the order is saved as pending (placeOrder, 26 Dec 2026).
 */
export default function PlaceOrderPage() {
  const router = useRouter();
  const [placed, setPlaced] = useState(false);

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

  return (
    <section className="space-y-5">
      <Card>
        <h3 className="mb-4 text-base font-semibold text-textPrimary">New order</h3>
        <OrderBuilder
          onPlaced={() => {
            setPlaced(true);
            setTimeout(() => router.push("/distributor/orders"), 1500);
          }}
        />
      </Card>
    </section>
  );
}
