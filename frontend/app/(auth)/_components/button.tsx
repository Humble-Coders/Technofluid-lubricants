// File: frontend/app/(auth)/_components/button.tsx
import type { ButtonHTMLAttributes, ReactNode } from "react";

type ButtonProps = {
  isLoading?: boolean;
  children: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>;

export function Button({
  type = "button",
  isLoading = false,
  disabled,
  children,
  className = "",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={isLoading || disabled}
      className={`inline-flex w-full items-center justify-center rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accentContrast shadow-sm transition hover:bg-accentHover focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brandOrange/40 disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
      {...props}
    >
      {isLoading ? "Please wait..." : children}
    </button>
  );
}
