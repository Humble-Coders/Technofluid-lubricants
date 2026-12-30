// File: frontend/app/(dashboard)/dashboard/orders/new/page.tsx
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { DealerOrderBuilder } from "@/components/dealerOrders/DealerOrderBuilder";
import { OrderBuilder } from "@/components/orders/OrderBuilder";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { USER_ROLES } from "@/lib/constants";
import { useDealers } from "@/lib/hooks/useDealers";
import { useAuth } from "@/lib/useAuth";
import { useSalespersonDistributors } from "@/lib/useSalespersonDistributors";

/**
 * A salesperson places an order for an approved distributor they onboarded, on a full
 * page laid out like the distributor's Place Order. Prices come from the server. Or, for a
 * dealer (30 Dec 2026): at Dealer prices, sent to the dealer's distributor to approve.
 */
export default function SalespersonPlaceOrderPage() {
  const router = useRouter();
  const { userData, loading } = useAuth();
  const isSalesperson = userData?.role === USER_ROLES.SALESPERSON;
  const { distributors } = useSalespersonDistributors(isSalesperson ? (userData?.uid ?? null) : null);
  const [distributorId, setDistributorId] = useState("");
  const [forWhom, setForWhom] = useState<"distributor" | "dealer">("distributor");
  const [dealerId, setDealerId] = useState("");
  const [placed, setPlaced] = useState<"order" | "list" | null>(null);
  const { dealers: allDealers } = useDealers(isSalesperson && userData?.uid ? { salespersonId: userData.uid } : null);
  const dealers = allDealers.filter((d) => d.status === "approved" && d.isActive).sort((a, b) => a.name.localeCompare(b.name));
  const dealer = dealers.find((d) => d.id === dealerId);

  useEffect(() => {
    if (!loading && userData && !isSalesperson) router.replace("/dashboard/orders");
  }, [loading, userData, isSalesperson, router]);

  const approved = distributors.filter((d) => d.status === "approved");
  const waiting = distributors.length - approved.length;

  if (placed) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-success/15">
          <svg viewBox="0 0 24 24" className="h-7 w-7 text-success" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </div>
        <h2 className="text-xl font-semibold text-textPrimary">{placed === "list" ? "Sent to the distributor" : "Order placed"}</h2>
        <p className="mt-2 text-sm text-textSecondary">Redirecting to orders…</p>
      </div>
    );
  }

  return (
    <section className="space-y-5">
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-textPrimary">New order</h3>
          <div role="radiogroup" aria-label="Order for" className="inline-flex rounded-xl border border-border bg-page p-1 text-sm">
            {(["distributor", "dealer"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={forWhom === k}
                onClick={() => setForWhom(k)}
                className={`rounded-lg px-4 py-1.5 font-medium ${forWhom === k ? "bg-surface text-textPrimary shadow-sm" : "text-textSecondary hover:text-textPrimary"}`}
              >
                {k === "distributor" ? "For a distributor" : "For a dealer"}
              </button>
            ))}
          </div>
        </div>
        {forWhom === "dealer" ? (
          <>
            <div className="mb-5 max-w-md">
              <Select
                id="order-dealer"
                label="Dealer"
                options={[{ label: dealers.length ? "Choose the dealer…" : "No approved dealers yet", value: "" }, ...dealers.map((d) => ({ label: `${d.name} · ${d.distributorName}`, value: d.id }))]}
                value={dealerId}
                onChange={(e) => setDealerId(e.target.value)}
              />
            </div>
            {dealer ? (
              <DealerOrderBuilder
                key={dealer.id}
                forDealer={{ dealerId: dealer.id, dealerName: dealer.name, distributorId: dealer.distributorId, distributorName: dealer.distributorName, salespersonId: dealer.salespersonId }}
                onDone={() => {
                  setPlaced("list");
                  setTimeout(() => router.push("/dashboard/orders"), 1500);
                }}
              />
            ) : null}
          </>
        ) : (
          <>
        <div className="mb-5 max-w-md space-y-2">
          <Select
            id="order-distributor"
            label="Distributor"
            options={[{ label: approved.length ? "Choose the distributor…" : "No approved distributors yet", value: "" }, ...approved.map((d) => ({ label: d.name, value: d.uid }))]}
            value={distributorId}
            onChange={(e) => setDistributorId(e.target.value)}
          />
          {waiting > 0 ? <p className="text-xs text-textSecondary">{waiting === 1 ? "1 distributor is" : `${waiting} distributors are`} waiting for approval and can&apos;t order yet.</p> : null}
        </div>
        <OrderBuilder
          key={distributorId}
          distributorId={distributorId || undefined}
          needsDistributor={!distributorId}
          onPlaced={() => {
            setPlaced("order");
            setTimeout(() => router.push("/dashboard/orders"), 1500);
          }}
        />
          </>
        )}
      </Card>
    </section>
  );
}
