// File: frontend/app/(dashboard)/dashboard/dealers/page.tsx
"use client";

import { DealersPage } from "@/components/dealers/DealersPage";

/** A salesperson's dealers: under the distributors they added (Admin moved to the office app). */
export default function DashboardDealersPage() {
  return <DealersPage viewer="salesperson" />;
}
