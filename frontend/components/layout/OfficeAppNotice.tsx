"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { signOut } from "firebase/auth";

import { Button } from "@/components/ui/button";
import { ASSETS } from "@/content/assets";
import { auth } from "@/lib/firebase";
import { logError } from "@/lib/log";

/**
 * Office logins (Admin, Accounts, Stock & Production) work in the Technofluid Office app; the
 * website's Admin pages are retired (Sharnya, 30 Dec 2026).
 */
export function OfficeAppNotice() {
  const router = useRouter();
  const logout = async () => {
    try {
      await signOut(auth);
      router.replace("/login");
    } catch (error) {
      logError("Failed to log out", error);
    }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-page px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-8 text-center shadow-sm">
        <Image src={ASSETS.logoSrc} alt="Technofluid Lubricants" width={180} height={50} className="mx-auto h-9 w-auto" />
        <h1 className="mt-6 text-lg font-semibold text-textPrimary">Office work is in the Technofluid Office app</h1>
        <p className="mt-2 text-sm text-textSecondary">Orders, distributors, dealers, salespeople, products and prices are all there now.</p>
        <Button className="mt-6 w-full" variant="secondary" onClick={() => void logout()}>
          Log out
        </Button>
      </div>
    </div>
  );
}
