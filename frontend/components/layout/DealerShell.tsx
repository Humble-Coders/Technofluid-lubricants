// File: frontend/components/layout/DealerShell.tsx
"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";

import { DistributorSidebar, type SidebarItem } from "@/components/layout/DistributorSidebar";
import { Topbar } from "@/components/layout/Topbar";

const icon = (paths: ReactNode) => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {paths}
  </svg>
);

/** The dealer's menu (same look as the distributor's). */
const DEALER_ITEMS: SidebarItem[] = [
  {
    href: "/dealer",
    label: "New Order List",
    icon: icon(
      <>
        <circle cx="9" cy="21" r="1" />
        <circle cx="20" cy="21" r="1" />
        <path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6" />
      </>,
    ),
  },
  {
    href: "/dealer/lists",
    label: "My Lists",
    icon: icon(
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
        <path d="M8 13h8M8 17h5" />
      </>,
    ),
  },
  {
    href: "/dealer/rate-list",
    label: "Rate List",
    icon: icon(
      <>
        <path d="M12 2 2 7l10 5 10-5-10-5z" />
        <path d="m2 17 10 5 10-5" />
        <path d="m2 12 10 5 10-5" />
      </>,
    ),
  },
];

const titleMap: Record<string, string> = {
  "/dealer": "New Order List",
  "/dealer/lists": "My Lists",
  "/dealer/rate-list": "Rate List",
};

/** The dealer's area, laid out like the distributor's: sidebar, top bar, page. */
export function DealerShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const title = titleMap[pathname] ?? "Dealer";
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const handleToggleSidebar = () => {
    if (window.matchMedia("(max-width: 1023px)").matches) {
      setIsMobileSidebarOpen((prev) => !prev);
      return;
    }
    setIsSidebarCollapsed((prev) => !prev);
  };

  return (
    <div className="flex h-screen overflow-hidden bg-page" style={{ ["--admin-sidebar-width" as string]: isSidebarCollapsed ? "5rem" : "16rem" }}>
      <DistributorSidebar
        items={DEALER_ITEMS}
        roleLabel="Dealer"
        homeHref="/dealer"
        isCollapsed={isSidebarCollapsed}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar title={title} isSidebarCollapsed={isSidebarCollapsed} onToggleSidebar={handleToggleSidebar} />
        <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
