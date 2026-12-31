// File: frontend/app/(dashboard)/dashboard/page.tsx
"use client";

import { useAuth } from "@/lib/useAuth";
import { USER_ROLES } from "@/lib/constants";

import SalespersonDashboardPage from "@/app/(dashboard)/salesperson/page";
import DistributorDashboardPage from "@/app/(dashboard)/distributor/page";

export default function DashboardPage() {
  const { userData, loading } = useAuth();

  if (loading) return null;

  if (userData?.role === USER_ROLES.SALESPERSON) {
    return <SalespersonDashboardPage />;
  }

  if (userData?.role === USER_ROLES.DISTRIBUTOR) {
    return <DistributorDashboardPage />;
  }

  // Office logins never get here (the layout shows the office-app note).
  return null;
}
