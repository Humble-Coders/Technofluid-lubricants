"use client";

import { useRouter } from "next/navigation";

import { DealerOrderBuilder } from "@/components/dealerOrders/DealerOrderBuilder";
import { useAuth } from "@/lib/useAuth";

/** A dealer's home: make an order list and send it to their distributor (26 Dec 2026). */
export default function DealerHomePage() {
  const { userData } = useAuth();
  const router = useRouter();
  return (
    <section className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-textPrimary">Welcome, {userData?.name}</h1>
        <p className="text-sm text-textSecondary">Your distributor: {userData?.distributorName || "-"}</p>
      </div>
      <DealerOrderBuilder onDone={() => router.push("/dealer/lists")} />
    </section>
  );
}
