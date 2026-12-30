// File: frontend/app/(auth)/layout.tsx
import Image from "next/image";
import Link from "next/link";

import { ASSETS } from "@/content/assets";
import { BRAND } from "@/content/brand";

/** Login and signup: the same logo, colours and backdrop as the product pages. */
export default function AuthLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-white px-4 py-10 sm:py-14">
      {/* Dot-grid texture, top-right (as on the product pages) */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-16 h-72 w-72 opacity-[0.12]"
        style={{
          backgroundImage: `radial-gradient(${BRAND.orange} 1.5px, transparent 1.5px)`,
          backgroundSize: "18px 18px",
        }}
      />
      {/* Soft glow behind the box */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-24 h-96 w-96 -translate-x-1/2 rounded-full opacity-[0.14] blur-3xl"
        style={{
          background: `conic-gradient(from 20deg, ${BRAND.red} 0deg, ${BRAND.orange} 150deg, ${BRAND.peach} 260deg, transparent 340deg)`,
        }}
      />
      {/* Angled shape, bottom-left */}
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-20 -left-24 h-72 w-72 rotate-12 opacity-[0.06]"
        style={{
          background: BRAND.orange,
          clipPath: "polygon(0 0, 100% 0, 70% 100%, 0 100%)",
        }}
      />

      <div className="relative mx-auto w-full max-w-md">
        <div className="mb-8 flex flex-col items-center text-center">
          <Link href="/" aria-label="Technofluid Lubricants home">
            <Image
              src={ASSETS.logoSrc}
              alt="Technofluid Lubricants"
              width={220}
              height={60}
              priority
              className="h-10 w-auto"
            />
          </Link>
          <p className="mt-3 text-sm text-textSecondary">
            Order, track your orders and see your prices
          </p>
        </div>
        {children}
        <p className="mt-6 text-center text-sm">
          <Link
            href="/"
            className="font-medium text-textSecondary transition-colors hover:text-accent"
          >
            ← Back to the website
          </Link>
        </p>
      </div>
    </div>
  );
}
