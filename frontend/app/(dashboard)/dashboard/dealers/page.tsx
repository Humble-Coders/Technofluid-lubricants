// File: frontend/app/(dashboard)/dashboard/dealers/page.tsx
"use client";

import { DealersPage } from "@/components/dealers/DealersPage";
import { USER_ROLES } from "@/lib/constants";
import { useAuth } from "@/lib/useAuth";

/** Dealers for an Admin (all, with approval) or a salesperson (under the distributors they added). */
export default function DashboardDealersPage() {
  const { userData } = useAuth();
  return <DealersPage viewer={userData?.role === USER_ROLES.ADMIN ? "admin" : "salesperson"} />;
}
