/**
 * Website accounts managed from the office app (Sharnya, 29 Dec 2026: the website's Admin side
 * moves into the office app): distributors, dealers and salespeople.
 *
 *  - Distributors: a segment (which products they see) and the PIN codes they cover. Two
 *    distributors covering the same PIN code is allowed but warned about (Gaurav, 26 Dec 2026).
 *  - Dealers belong to one distributor. Only an Admin approves (approveAccount).
 *  - Mobile numbers are stored as the 10 digits the website uses.
 * Pure — no Firebase, no UI.
 */

import { checkGstin } from "./gst";

export const DISTRIBUTOR_SEGMENTS = ["Automotive", "Industrial", "Combined"] as const;
export type DistributorSegment = (typeof DISTRIBUTOR_SEGMENTS)[number];

export const SEGMENT_HELP: Record<DistributorSegment, string> = {
  Automotive: "Sees automotive products",
  Industrial: "Sees industrial products",
  Combined: "Sees automotive and industrial products",
};

export const segmentOf = (v: unknown): DistributorSegment | null =>
  typeof v === "string" && (DISTRIBUTOR_SEGMENTS as readonly string[]).includes(v) ? (v as DistributorSegment) : null;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_LOGIN_PASSWORD = 8;
export const MAX_SERVICE_PINCODES = 500;

/** "+91 98765 43210" / "098765 43210" → "9876543210"; null unless a 10-digit Indian mobile (6-9 first). */
export function mobileOf(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  const ten = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

export const isValidEmail = (s: string): boolean => EMAIL.test(s.trim());
export const isValidPincode = (s: string): boolean => /^[1-9]\d{5}$/.test(s.trim());

export interface AccountDetails {
  name: string;
  phone: string;
  email: string;
  gstNumber: string;
  address: string;
  pincode: string;
}

export type DetailErrors = Partial<Record<keyof AccountDetails, string>>;

/**
 * Checks a distributor's or dealer's details. Name, mobile and email are needed (the email is
 * their login ID); GSTIN and PIN code are checked only when typed. `savedGstin`: a GSTIN already
 * on record is kept as it is even if it doesn't pass the check (older records), so it never
 * blocks saving something else; a new or changed one must be valid.
 */
export function checkAccountDetails(d: AccountDetails, savedGstin?: string): { ok: true; value: AccountDetails } | { ok: false; errors: DetailErrors } {
  const errors: DetailErrors = {};
  const name = d.name.replace(/\s+/g, " ").trim();
  if (!name) errors.name = "Type the name.";
  else if (name.length > 120) errors.name = "Keep the name under 120 characters.";
  const phone = mobileOf(d.phone);
  if (!phone) errors.phone = "Enter a 10-digit mobile number (starting 6, 7, 8 or 9).";
  const email = d.email.trim().toLowerCase();
  if (!isValidEmail(email)) errors.email = "Enter a valid email, like name@company.com.";
  let gstNumber = d.gstNumber.trim().toUpperCase();
  if (gstNumber && gstNumber !== (savedGstin ?? "").trim().toUpperCase()) {
    const g = checkGstin(gstNumber);
    if (!g.valid) errors.gstNumber = `${g.reason}.`;
    else gstNumber = g.gstin;
  }
  const pincode = d.pincode.trim();
  if (pincode && !isValidPincode(pincode)) errors.pincode = "Enter the 6-digit PIN code.";
  const address = d.address.replace(/\s+/g, " ").trim();
  if (address.length > 300) errors.address = "Keep the address under 300 characters.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, phone: phone!, email, gstNumber, address, pincode } };
}

/**
 * The PIN codes a distributor covers, typed any way ("132001, 132002 132003"): each 6-digit
 * code once, in order. `bad` = anything typed that isn't a PIN code.
 */
export function parsePincodes(input: string): { pincodes: string[]; bad: string[] } {
  const parts = input.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean);
  const pincodes: string[] = [];
  const bad: string[] = [];
  for (const p of parts) {
    if (!isValidPincode(p)) bad.push(p);
    else if (!pincodes.includes(p)) pincodes.push(p);
  }
  return { pincodes, bad };
}

/** Other distributors that also cover any of these PIN codes, with the codes they share. */
export function pincodeOverlaps(
  ownId: string | null,
  pincodes: readonly string[],
  others: readonly { id: string; name: string; servicePincodes: readonly string[] }[],
): { id: string; name: string; shared: string[] }[] {
  const mine = new Set(pincodes);
  return others
    .filter((o) => o.id !== ownId)
    .map((o) => ({ id: o.id, name: o.name, shared: o.servicePincodes.filter((p) => mine.has(p)) }))
    .filter((o) => o.shared.length > 0)
    .sort((a, b) => b.shared.length - a.shared.length || a.name.localeCompare(b.name));
}

/** A WhatsApp chat for an Indian mobile (no message in the link: the password stays out of URLs). */
export function whatsAppChatUrl(phone: string): string | null {
  const ten = mobileOf(phone);
  return ten ? `https://wa.me/91${ten}` : null;
}

/** The message the Admin sends on WhatsApp after approving (26 Dec 2026: no email link). */
export function loginMessage(o: { name: string; loginUrl: string; loginId: string; password: string | null }): string {
  const lines = [`Hello ${o.name}, your Technofluid Lubricants account is ready.`, "", `Website: ${o.loginUrl}`, `Login ID: ${o.loginId}`];
  lines.push(o.password ? `Password: ${o.password}` : "Password: the one you chose when you signed up");
  if (o.password) lines.push("", "Please keep your password private.");
  return lines.join("\n");
}
