"use client";

import { useState, type InputHTMLAttributes } from "react";

type PasswordInputProps = {
  id: string;
  label?: string;
  error?: string;
  /** Start with the password visible (an Admin reading out a suggested password). */
  defaultShown?: boolean;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

/** A password field with an eye button to show or hide what was typed (starts hidden). */
export function PasswordInput({ id, label, error, defaultShown = false, className = "", ...props }: PasswordInputProps) {
  const [shown, setShown] = useState(defaultShown);
  return (
    <div className="space-y-2">
      {label ? (
        <label htmlFor={id} className="block text-sm font-medium text-textPrimary">
          {label}
        </label>
      ) : null}
      <div className="relative">
        <input
          id={id}
          type={shown ? "text" : "password"}
          className={`w-full rounded-lg border border-border bg-surface py-2.5 pl-4 pr-11 text-sm text-textPrimary shadow-sm outline-none transition placeholder:text-textSecondary/70 focus:border-accent focus:ring-4 focus:ring-brandOrange/20 ${className}`}
          {...props}
        />
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          title={shown ? "Hide password" : "Show password"}
          className="absolute inset-y-0 right-1 my-auto flex h-8 w-8 items-center justify-center rounded-lg text-textSecondary hover:text-textPrimary"
        >
          {shown ? (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M3 3l18 18" />
              <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
              <path d="M9.9 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.2 2.3-2.4 3.5M6.6 6.6C4.4 8 2.8 10.1 2 12c1 2.5 5 7 10 7 1.6 0 3.1-.4 4.4-1.1" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          )}
        </button>
      </div>
      {error ? (
        <p className="text-xs font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
