// File: frontend/app/(dashboard)/dealer/page.tsx
"use client";

import { Card } from "@/components/ui/card";
import { useAuth } from "@/lib/useAuth";

/** A dealer's home. Prices and the cart (sent to their distributor) come next. */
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
        <p className="mt-3 text-sm text-textSecondary">Soon you&apos;ll see your prices here and send your order list to your distributor.</p>
      </Card>
    </section>
  );
}
