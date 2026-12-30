// File: frontend/lib/validation/contact.ts
// One set of checks for phone, email, PIN code and GSTIN, used by every form (26 Dec 2026).

/** The 10-digit Indian mobile number inside whatever was typed or stored ("+91 98765 43210", "09876543210" …). */
export function mobileDigits(value: string | null | undefined): string {
  const d = String(value ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) return d.slice(2);
  if (d.length === 11 && d.startsWith("0")) return d.slice(1);
  return d;
}

/** A real Indian mobile: 10 digits starting 6–9. */
export const isValidMobile = (value: string | null | undefined) => /^[6-9]\d{9}$/.test(mobileDigits(value));

export const MOBILE_ERROR = "Enter a 10-digit mobile number (starting 6, 7, 8 or 9).";

export const isValidEmail = (value: string | null | undefined) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value ?? "").trim());

export const EMAIL_ERROR = "Enter a valid email, like name@company.com.";

/** An Indian PIN code: 6 digits, not starting with 0. */
export const isValidPincode = (value: string | null | undefined) => /^[1-9]\d{5}$/.test(String(value ?? "").trim());

export const PINCODE_ERROR = "Enter the 6-digit PIN code.";

/** A GSTIN's shape: 2-digit state, 10-character PAN, entity, Z, check character. */
export const isValidGstin = (value: string | null | undefined) =>
  /^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(value ?? "").trim().toUpperCase());

export const GSTIN_ERROR = "Enter a valid 15-character GSTIN, like 06AAKFK2021L1ZG.";
