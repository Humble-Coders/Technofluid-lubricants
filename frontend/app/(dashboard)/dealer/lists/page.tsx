"use client";

import { DealerLists } from "@/components/dealerOrders/DealerLists";

/** The dealer's sent lists and their status. */
export default function DealerListsPage() {
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-semibold text-textPrimary">My lists</h1>
      <DealerLists />
    </section>
  );
}
