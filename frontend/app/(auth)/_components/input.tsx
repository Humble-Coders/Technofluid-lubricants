// File: frontend/app/(auth)/_components/input.tsx
import type { InputHTMLAttributes } from "react";

type InputProps = {
  id: string;
  label: string;
  error?: string;
} & InputHTMLAttributes<HTMLInputElement>;

export function Input({
  id,
  label,
  error,
  className = "",
  ...props
}: InputProps) {
  return (
    <div className="space-y-2">
      <label
        htmlFor={id}
        className="block text-sm font-medium text-textPrimary"
      >
        {label}
      </label>
      <input
        id={id}
        className={`w-full rounded-lg border border-border bg-surface px-4 py-2.5 text-sm text-textPrimary shadow-sm outline-none transition placeholder:text-textSecondary/70 focus:border-accent focus:ring-4 focus:ring-brandOrange/20 ${className}`}
        {...props}
      />
      {error ? (
        <p className="text-xs font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
