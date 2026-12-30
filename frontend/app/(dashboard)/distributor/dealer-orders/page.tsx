// File: frontend/app/(dashboard)/distributor/dealer-orders/page.tsx
"use client";

import { DistributorDealerOrders } from "@/components/dealerOrders/DistributorDealerOrders";

/** Dealer lists waiting for this distributor's permission. */
export default function DealerOrdersPage() {
  return <DistributorDealerOrders />;
}
