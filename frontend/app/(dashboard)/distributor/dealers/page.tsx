// File: frontend/app/(dashboard)/distributor/dealers/page.tsx
"use client";

import { DealersPage } from "@/components/dealers/DealersPage";

/** A distributor's own dealers; they add dealers under themselves (an Admin approves). */
export default function DistributorDealersPage() {
  return <DealersPage viewer="distributor" />;
}
