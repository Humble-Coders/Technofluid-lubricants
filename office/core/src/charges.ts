/**
 * Charges on a bill or invoice besides the goods (25 Dec 2026).
 *
 *  - Before GST: freight, loading, labour, packing, insurance… charged on the same bill.
 *    In law they're part of the price of the goods, so GST is charged on them at the
 *    goods' rate. Each one has a name; together they make the bill's `freightPaise`
 *    (taxed at the highest line rate, as freight always was).
 *  - After GST (purchases only): a cost the supplier passes on with no GST on it (a toll
 *    or transport paid on our behalf), or a bill that adds freight after the tax. No
 *    input GST on these; they go into the cost of the stock with the rest of the bill.
 *
 * Pure. Mirrored in firebase/functions/src/sales/charges.ts — keep the two in step.
 */

export interface Charge {
  label: string;
  amountPaise: number;
}

/** Names offered in the form; any other short name can be typed. */
export const CHARGE_LABELS: readonly string[] = ["Freight", "Loading", "Labour", "Packing", "Insurance"];
export const MAX_CHARGES = 6;
export const MAX_CHARGE_LABEL_LENGTH = 30;
/** At most ₹10 crore a charge, as a purchase line. */
export const MAX_CHARGE_PAISE = 10_000_000_000;

export type ChargeErrorCode = "TOO_MANY_CHARGES" | "BAD_CHARGE";

export const CHARGE_ERROR_TEXT: Record<ChargeErrorCode, string> = {
  TOO_MANY_CHARGES: `At most ${MAX_CHARGES} charges of each kind.`,
  BAD_CHARGE: `Each charge needs a name (up to ${MAX_CHARGE_LABEL_LENGTH} letters) and an amount above ₹0.`,
};

export const chargesTotal = (cs: readonly Charge[]): number => cs.reduce((s, c) => s + c.amountPaise, 0);

/** The first problem with a list of charges (names already trimmed), or null. */
export function chargesError(cs: readonly Charge[]): ChargeErrorCode | null {
  if (cs.length > MAX_CHARGES) return "TOO_MANY_CHARGES";
  for (const c of cs) {
    if (typeof c.label !== "string" || !c.label.trim() || c.label.trim().length > MAX_CHARGE_LABEL_LENGTH) return "BAD_CHARGE";
    if (!Number.isInteger(c.amountPaise) || c.amountPaise <= 0 || c.amountPaise > MAX_CHARGE_PAISE) return "BAD_CHARGE";
  }
  return null;
}

/**
 * The before-GST charges of a stored sale or purchase. Older ones have only a freight
 * amount, which reads as one "Freight" charge.
 */
export function storedCharges(raw: unknown, freightTaxablePaise: number | null | undefined): Charge[] {
  if (Array.isArray(raw)) {
    const cs = raw
      .map((c) => ({ label: String((c as { label?: unknown })?.label ?? "").trim(), amountPaise: Number((c as { amountPaise?: unknown })?.amountPaise) }))
      .filter((c) => c.label && Number.isInteger(c.amountPaise) && c.amountPaise > 0);
    if (cs.length) return cs;
  }
  return freightTaxablePaise && freightTaxablePaise > 0 ? [{ label: "Freight", amountPaise: freightTaxablePaise }] : [];
}

/** "Freight + Loading": the charges' names in one line (e-invoice line, short displays). */
export const chargesName = (cs: readonly Charge[]): string => (cs.length ? cs.map((c) => c.label).join(" + ") : "Freight");
