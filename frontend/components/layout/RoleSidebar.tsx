// File: frontend/components/layout/RoleSidebar.tsx
"use client";

import { logError } from "@/lib/log";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import type { ReactNode } from "react";

import { auth } from "@/lib/firebase";

export type SidebarItem = { href: string; label: string; icon: ReactNode };

export type RoleSidebarProps = {
  items: SidebarItem[];
  /** Shown under the company name, e.g. "Distributor". */
  roleLabel: string;
  /** The area's home page: only an exact match marks it as "where you are". */
  homeHref: string;
  isCollapsed: boolean;
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
};

/**
 * The side menu for every signed-in area of the website. It looks like the office app's
 * side menu (dark charcoal, logo mark, orange bar on the page you are on) so both apps
 * feel like one product.
 */
export function RoleSidebar({
  items,
  roleLabel,
  homeHref,
  isCollapsed,
  isMobileOpen = false,
  onCloseMobile,
}: RoleSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();

  const handleLogout = async () => {
    try {
      await signOut(auth);
      router.replace("/login");
    } catch (error) {
      logError("Failed to log out", error);
    }
  };

  const closeMobile = () => {
    onCloseMobile?.();
  };

  const renderNav = (collapsed: boolean, mobile = false) => (
    <>
      <Link
        href={homeHref}
        onClick={mobile ? closeMobile : undefined}
        className={`mb-5 flex min-w-0 items-center gap-2.5 pt-2 ${collapsed ? "justify-center" : "px-1"}`}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.08]">
          <Image src="/logo-mark.png" alt="" aria-hidden width={22} height={22} />
        </span>
        {!collapsed ? (
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-white">
              Technofluid Lubricants
            </span>
            <span className="block truncate text-xs text-white/45">{roleLabel}</span>
          </span>
        ) : null}
      </Link>

      <nav className="-mx-3 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-3" aria-label="Main">
        {items.map((item) => {
          const isActive =
            item.href === homeHref
              ? pathname === item.href
              : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.label}
              aria-current={isActive ? "page" : undefined}
              onClick={mobile ? closeMobile : undefined}
              className={`group relative flex h-10 items-center rounded-lg text-sm font-medium transition-colors ${
                collapsed ? "justify-center" : "px-3"
              } ${
                isActive
                  ? "bg-sidebarActive text-white"
                  : "text-white/70 hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              {isActive ? (
                <span
                  className="absolute -left-3 h-5 w-[3px] rounded-r bg-brandOrange"
                  aria-hidden
                />
              ) : null}
              <span
                className={`shrink-0 [&_svg]:h-[18px] [&_svg]:w-[18px] ${
                  isActive ? "opacity-100" : "opacity-70 group-hover:opacity-100"
                }`}
              >
                {item.icon}
              </span>
              {!collapsed ? <span className="ml-3 truncate">{item.label}</span> : null}
            </Link>
          );
        })}
      </nav>

      <div className="mt-3 border-t border-white/[0.08] pt-3">
        <button
          type="button"
          onClick={handleLogout}
          title="Logout"
          className={`flex h-10 w-full items-center rounded-lg text-sm font-medium text-white/70 transition-colors hover:bg-white/[0.06] hover:text-white ${
            collapsed ? "justify-center" : "px-3"
          }`}
        >
          <span className="shrink-0">
            <svg
              viewBox="0 0 24 24"
              className="h-[18px] w-[18px]"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <path d="M16 17l5-5-5-5" />
              <path d="M21 12H9" />
            </svg>
          </span>
          {!collapsed ? <span className="ml-3">Logout</span> : null}
        </button>
      </div>
    </>
  );

  return (
    <>
      <aside
        className="hidden h-full shrink-0 bg-sidebar px-3 pb-3 transition-all duration-200 lg:block"
        style={{ width: "var(--admin-sidebar-width, 16rem)" }}
      >
        <div className="flex h-full flex-col">{renderNav(isCollapsed)}</div>
      </aside>

      <div
        className={`fixed inset-0 z-40 bg-black/35 transition-opacity lg:hidden ${
          isMobileOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={closeMobile}
        aria-hidden="true"
      />

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[88vw] max-w-[20rem] bg-sidebar px-3 pb-3 transition-transform duration-200 lg:hidden ${
          isMobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
        aria-label={`${roleLabel} navigation`}
      >
        <div className="flex h-full flex-col">{renderNav(false, true)}</div>
      </aside>
    </>
  );
}
