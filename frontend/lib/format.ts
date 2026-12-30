// File: frontend/lib/format.ts

/**
 * Formats integer paise as rupees, Indian style: 15000 -> "₹150", 1234550 -> "₹12,345.50",
 * 10000000 -> "₹1,00,000". Paise show only when there are some (26 Dec 2026).
 */
export function formatPaise(paise: number): string {
  const whole = Math.round(paise) % 100 === 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(paise / 100);
}

/** Formats a rupee amount (older records keep rupees, not paise) the same way. */
export function formatRupees(rupees: number): string {
  return formatPaise(Math.round((Number(rupees) || 0) * 100));
}

/** Converts a ₹ amount (string or number, as typed in a form) to integer paise. */
export function rupeesToPaise(rupees: string | number): number {
  const n = typeof rupees === "string" ? Number(rupees) : rupees;
  return Math.round(n * 100);
}

/** Converts integer paise to a ₹ amount suitable for a numeric form input. */
export function paiseToRupees(paise: number): number {
  return paise / 100;
}
