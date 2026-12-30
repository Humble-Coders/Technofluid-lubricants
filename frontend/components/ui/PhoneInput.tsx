"use client";

import { MOBILE_ERROR, isValidMobile, mobileDigits } from "@/lib/validation/contact";

type PhoneInputProps = {
  id: string;
  label: string;
  /** The 10 digits (any stored form is accepted and shown as 10 digits). */
  value: string;
  onChange: (tenDigits: string) => void;
  /** An error from the form; otherwise the 10-digit check shows once something is typed. */
  error?: string;
  disabled?: boolean;
  required?: boolean;
};

/** An Indian mobile number: "+91" is fixed in front; only 10 digits can be typed. */
export function PhoneInput({ id, label, value, onChange, error, disabled, required }: PhoneInputProps) {
  const digits = mobileDigits(value);
  const own = digits.length > 0 && !isValidMobile(digits) ? MOBILE_ERROR : undefined;
  const shown = error ?? own;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium text-textPrimary">
        {label}
        {required ? <span className="text-danger"> *</span> : null}
      </label>
      <div className={`flex w-full overflow-hidden rounded-lg border bg-surface shadow-sm transition focus-within:ring-4 ${shown ? "border-danger focus-within:ring-danger/20" : "border-border focus-within:border-accent focus-within:ring-brandOrange/20"}`}>
        <span className="flex items-center border-r border-border bg-page px-3 text-sm text-textSecondary" aria-hidden>
          +91
        </span>
        <input
          id={id}
          value={digits}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 10))}
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="98765 43210"
          maxLength={10}
          disabled={disabled}
          aria-invalid={shown ? true : undefined}
          className="w-full bg-transparent px-3 py-2.5 text-sm text-textPrimary outline-none placeholder:text-textSecondary/70 disabled:cursor-not-allowed disabled:text-textSecondary/60"
        />
      </div>
      {shown ? (
        <p className="text-xs font-medium text-danger" role="alert">
          {shown}
        </p>
      ) : null}
    </div>
  );
}
