// File: frontend/app/(dashboard)/dashboard/layout.tsx
"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { OfficeAppNotice } from "@/components/layout/OfficeAppNotice";
import { SalespersonShell } from "@/components/layout/SalespersonShell";
import { DistributorShell } from "@/components/layout/DistributorShell";
import { useAuth } from "@/lib/useAuth";
import { USER_ROLES } from "@/lib/constants";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const { user, userData, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (
      !user ||
      !userData ||
      !userData.isActive ||
      userData.status !== "approved"
    ) {
      router.push("/login");
    } else if (userData.role === USER_ROLES.DEALER) {
      // A dealer has their own area, never the staff or distributor screens.
      router.replace("/dealer");
    }
  }, [user, userData, loading, router]);

  if (
    loading ||
    !user ||
    !userData ||
    !userData.isActive ||
    userData.status !== "approved"
  ) {
    return (
      <div className="flex h-screen items-center justify-center">
        Checking access...
      </div>
    );
  }

  if (userData.role === USER_ROLES.DEALER) {
    return (
      <div className="flex h-screen items-center justify-center">
        Opening your account...
      </div>
    );
  }

  if (userData.role === USER_ROLES.DISTRIBUTOR) {
    return <DistributorShell>{children}</DistributorShell>;
  }

  if (userData.role === USER_ROLES.SALESPERSON) {
    return <SalespersonShell>{children}</SalespersonShell>;
  }

  // Admin, Accounts, Stock & Production: their work is in the office app (30 Dec 2026).
  return <OfficeAppNotice />;
}
