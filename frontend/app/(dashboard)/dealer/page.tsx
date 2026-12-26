"use client";

import { PriceList } from "@/components/prices/PriceList";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/lib/useAuth";

/** A dealer's home: their distributor and their Dealer prices. The order list comes next. */
export default function DealerHomePage() {
  const { userData } = useAuth();
  return (
    <section className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-textPrimary">Welcome, {userData?.name}</h1>
        <p className="text-sm text-textSecondary">Your dealer account is active.</p>
      </div>
      <Card>
        <p className="text-sm text-textSecondary">Your distributor</p>
        <p className="mt-1 text-lg font-semibold text-textPrimary">{userData?.distributorName || "-"}</p>
      </Card>
      <div>
        <h2 className="mb-3 text-lg font-semibold text-textPrimary">Rate list</h2>
        <PriceList />
      </div>
    </section>
  );
}
