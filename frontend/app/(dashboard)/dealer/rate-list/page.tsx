"use client";

import { PriceList } from "@/components/prices/PriceList";

/** The dealer's Rate list: their Dealer prices from the office app. */
export default function DealerRateListPage() {
  return (
    <section className="space-y-4">
      <PriceList />
    </section>
  );
}
