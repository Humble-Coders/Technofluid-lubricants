// File: frontend/app/(dashboard)/dashboard/orders/page.tsx
"use client";

import SalespersonOrdersPage from "@/app/(dashboard)/salesperson/orders/page";

/** A salesperson's orders (the Admin version moved to the office app, 30 Dec 2026). */
export default function DashboardOrdersPage() {
  return <SalespersonOrdersPage />;
}
