import {HttpsError} from "firebase-functions/v2/https";

/**
 * Charges on a bill or invoice besides the goods (25 Dec 2026). The server's copy of
 * office/core/src/charges.ts — keep the two in step.
 *
 *  - Before GST (sales and purchases): freight, loading, labour… taxed at the goods' rate;
 *    together they are the bill's freightPaise.
 *  - After GST (purchases only): passed on with no GST.
 */

export interface Charge {label: string; amountPaise: number}

export const MAX_CHARGES = 6;
export const MAX_CHARGE_LABEL_LENGTH = 30;
export const MAX_CHARGE_PAISE = 10_000_000_000;

export type ChargeErrorCode = "TOO_MANY_CHARGES" | "BAD_CHARGE";

export const CHARGE_ERROR_TEXT: Record<ChargeErrorCode, string> = {
  TOO_MANY_CHARGES: `At most ${MAX_CHARGES} charges of each kind.`,
  BAD_CHARGE: `Each charge needs a name (up to ${MAX_CHARGE_LABEL_LENGTH} letters) and an amount above ₹0.`,
};

export const chargesTotal = (cs: readonly Charge[]): number => cs.reduce((s, c) => s + c.amountPaise, 0);

export function chargesError(cs: readonly Charge[]): ChargeErrorCode | null {
  if (cs.length > MAX_CHARGES) return "TOO_MANY_CHARGES";
  for (const c of cs) {
    if (typeof c.label !== "string" || !c.label.trim() || c.label.trim().length > MAX_CHARGE_LABEL_LENGTH) return "BAD_CHARGE";
    if (!Number.isInteger(c.amountPaise) || c.amountPaise <= 0 || c.amountPaise > MAX_CHARGE_PAISE) return "BAD_CHARGE";
  }
  return null;
}

/**
 * Reads a list of charges from a call. `legacyFreight` is what an older app sends instead
 * (one freight amount); it becomes one "Freight" charge. Throws invalid-argument.
 */
export function parseCharges(raw: unknown, legacyFreight?: unknown): Charge[] {
  if (raw === undefined || raw === null) {
    if (legacyFreight === undefined || legacyFreight === null) return [];
    const f = Number(legacyFreight);
    if (!Number.isInteger(f) || f < 0) throw new HttpsError("invalid-argument", "Freight must be ₹0 or more.", {code: "BAD_FREIGHT"});
    return f > 0 ? [{label: "Freight", amountPaise: f}] : [];
  }
  if (!Array.isArray(raw)) throw new HttpsError("invalid-argument", CHARGE_ERROR_TEXT.BAD_CHARGE, {code: "BAD_CHARGE"});
  const cs = raw.map((c) => {
    const x = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    return {label: typeof x.label === "string" ? x.label.replace(/\s+/g, " ").trim() : "", amountPaise: typeof x.amountPaise === "number" ? x.amountPaise : NaN};
  });
  const code = chargesError(cs);
  if (code) throw new HttpsError("invalid-argument", CHARGE_ERROR_TEXT[code], {code});
  return cs;
}

/** "Freight + Loading": the names in one line (the e-invoice's charges line). */
export const chargesName = (cs: readonly Charge[]): string => (cs.length ? cs.map((c) => c.label).join(" + ") : "Freight");
