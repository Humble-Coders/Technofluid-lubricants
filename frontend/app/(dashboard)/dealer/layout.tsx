// File: frontend/app/(dashboard)/dealer/layout.tsx
"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { USER_ROLES } from "@/lib/constants";
import { DealerShell } from "@/components/layout/DealerShell";
import { useAuth } from "@/lib/useAuth";

/** The dealer's area: only an approved, active dealer gets in (the rules are the real gate). */
export default function DealerLayout({ children }: { children: ReactNode }) {
  const { user, userData, loading } = useAuth();
  const router = useRouter();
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

  return <DealerShell>{children}</DealerShell>;
}
