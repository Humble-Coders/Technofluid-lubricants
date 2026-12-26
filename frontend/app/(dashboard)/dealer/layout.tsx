// File: frontend/app/(dashboard)/dealer/layout.tsx
"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "firebase/auth";

import { USER_ROLES } from "@/lib/constants";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/lib/useAuth";

const TABS = [
  { href: "/dealer", label: "New order list" },
  { href: "/dealer/lists", label: "My lists" },
  { href: "/dealer/rate-list", label: "Rate list" },
];

/** The dealer's area: only an approved, active dealer gets in (the rules are the real gate). */
export default function DealerLayout({ children }: { children: ReactNode }) {
  const { user, userData, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const ok = !!user && !!userData && userData.isActive && userData.status === "approved" && userData.role === USER_ROLES.DEALER;

  useEffect(() => {
    if (loading) return;
    if (!user || !userData || !userData.isActive || userData.status !== "approved") {
      router.push("/login");
      return;
    }
    if (userData.role !== USER_ROLES.DEALER) router.replace("/dashboard");
  }, [user, userData, loading, router]);

  if (loading || !ok) return <div className="flex h-screen items-center justify-center">Checking access...</div>;

  return (
    <div className="min-h-screen bg-page">
      <header className="flex items-center justify-between border-b border-border bg-surface px-5 py-3">
        <span className="text-base font-semibold text-textPrimary">Technofluid Lubricants</span>
        <button
          type="button"
          onClick={() => void signOut(auth).then(() => router.push("/login"))}
          className="rounded-lg px-3 py-1.5 text-sm text-textSecondary hover:bg-page hover:text-textPrimary"
        >
          Log out
        </button>
      </header>
      <nav className="border-b border-border bg-surface px-5" aria-label="Dealer menu">
        <div className="mx-auto flex max-w-4xl gap-1">
          {TABS.map((t) => {
            const active = pathname === t.href;
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={`border-b-2 px-3 py-2.5 text-sm font-medium ${active ? "border-accent text-textPrimary" : "border-transparent text-textSecondary hover:text-textPrimary"}`}
              >
                {t.label}
              </Link>
            );
          })}
        </div>
      </nav>
      <main className="mx-auto max-w-4xl p-5">{children}</main>
    </div>
  );
}
