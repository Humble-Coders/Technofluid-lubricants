import { doc, onSnapshot, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { DEFAULT_PRICING, type MarkupOverride, type PricingSettings } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";

/**
 * The % that turn a product's cost into its prices (16 Dec 2026): distributor = cost + X%,
 * dealer = distributor + Y%. Kept in pricingSettings/default (Admin-only reads), saved through
 * the savePricingSettings Cloud Function (Admin only).
 */

const bpOf = (x: unknown): number | null => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : null);
const overrides = (x: unknown): Record<string, MarkupOverride> => {
  if (!x || typeof x !== "object") return {};
  const out: Record<string, MarkupOverride> = {};
  for (const [k, v] of Object.entries(x as Record<string, Record<string, unknown>>)) out[k] = { distributorBp: bpOf(v?.distributorBp), dealerBp: bpOf(v?.dealerBp) };
  return out;
};

/** Live pricing settings (the defaults until an Admin saves any). */
export function watchPricingSettings(onChange: (s: PricingSettings) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(db, "pricingSettings", "default"),
    (snap) => {
      const d = snap.data() ?? {};
      onChange({
        distributorBp: bpOf(d.distributorBp) ?? DEFAULT_PRICING.distributorBp,
        dealerBp: bpOf(d.dealerBp) ?? DEFAULT_PRICING.dealerBp,
        byProduct: overrides(d.byProduct),
        bySku: overrides(d.bySku),
      });
    },
    onError,
  );
}

async function call(data: unknown): Promise<void> {
  try {
    await httpsCallable(functions, "savePricingSettings")(data);
  } catch (error) {
    throw new Error(await friendlyError(error));
  }
}

/** The % every product uses. */
export const savePricingDefaults = (distributorBp: number, dealerBp: number) => call({ defaults: { distributorBp, dealerBp } });

/** One product's own % (all pack sizes, by productKey) or one pack's (by SKU); null = back to the default. */
export const saveOwnMarkup = (target: { productKey: string } | { sku: string }, distributorBp: number | null, dealerBp: number | null) =>
  call({ ...target, distributorBp, dealerBp });
