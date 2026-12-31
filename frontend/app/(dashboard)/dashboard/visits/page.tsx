// File: frontend/app/(dashboard)/dashboard/visits/page.tsx
"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Visits live under the salesperson area (the Admin view moved to the office app, 30 Dec 2026). */
export default function DashboardVisitsPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/salesperson/visits");
  }, [router]);
  return null;
}
