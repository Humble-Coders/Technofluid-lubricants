/**
 * Distributor and dealer prices from cost (Gaurav & Sharnya, 16 Dec 2026):
 *
 *   distributor price = cost + X%           (X = 10% for every product unless changed)
 *   dealer price      = distributor + Y%    (Y = 20%: what the distributor earns from the dealer)
 *
 *  - X and Y are flexible: one default for all products, and any product can have its own, for
 *    all its pack sizes or for one pack only. A pack's own % wins over its product's, which wins
 *    over the default.
 *  - Cost keeps its paise; distributor and dealer prices are rounded off to the rupee (half up),
 *    in the unit the product's price is quoted in (per litre, per kg, per case, per piece). The
 *    dealer price is worked out from the rounded distributor price — what the distributor pays.
 *  - The app only suggests; an Admin reviews and applies them. Pure — no Firebase, no UI.
 */
import { priceBasisFromLabel, piecesPerPackFromLabel, type PriceBasis } from "./pricing";
import { mulDivRound } from "./reports";

/** Markups in basis points (10% → 1000). */
export interface Markup {
  distributorBp: number;
  dealerBp: number;
}

export interface MarkupOverride {
  distributorBp?: number | null;
  dealerBp?: number | null;
}

export interface PricingSettings extends Markup {
  /** A product's own %, by productKey (all its pack sizes). */
  byProduct: Readonly<Record<string, MarkupOverride>>;
  /** One pack's own %, by SKU. */
  bySku: Readonly<Record<string, MarkupOverride>>;
}

export const DEFAULT_PRICING: PricingSettings = { distributorBp: 1000, dealerBp: 2000, byProduct: {}, bySku: {} };

export type MarkupFrom = "default" | "product" | "pack";

/** The % a pack uses, and where each came from. */
export function markupFor(s: PricingSettings, sku: string, productKey: string | null): Markup & { distributorFrom: MarkupFrom; dealerFrom: MarkupFrom } {
  const pack = s.bySku[sku] ?? {};
  const prod = productKey ? (s.byProduct[productKey] ?? {}) : {};
  const pick = (k: "distributorBp" | "dealerBp"): [number, MarkupFrom] =>
    typeof pack[k] === "number" ? [pack[k]!, "pack"] : typeof prod[k] === "number" ? [prod[k]!, "product"] : [s[k], "default"];
  const [distributorBp, distributorFrom] = pick("distributorBp");
  const [dealerBp, dealerFrom] = pick("dealerBp");
  return { distributorBp, dealerBp, distributorFrom, dealerFrom };
}

export interface SuggestedPrices {
  /** How the price is quoted, and the text to store with it. */
  basis: PriceBasis;
  pricePer: string;
  /** Cost in that unit, paise (not rounded to the rupee). */
  costPaise: number;
  /** Rounded to the rupee, in paise. */
  distributorPaise: number;
  dealerPaise: number;
}

/** A pack's cost turned into distributor / dealer prices in the unit its price is quoted in. */
export function suggestedPrices(
  packCostPaise: number,
  p: { packQty: number; baseUnit: "L" | "kg" | "piece"; packLabel: string; pricePer: string | null },
  markup: Markup,
): SuggestedPrices | null {
  // No "price per" yet: quote per litre / per kg (per piece for pieces).
  const pricePer = p.pricePer ?? (p.baseUnit === "L" ? "per litre" : p.baseUnit === "kg" ? "per kg" : "per piece");
  let basis: PriceBasis;
  try {
    basis = priceBasisFromLabel(pricePer);
  } catch {
    return null;
  }
  // Cost of one unit = packCost × num ÷ den, kept exact until the rupee rounding.
  let num = 1;
  let den = 1;
  if (basis === "PER_BASE_UNIT") {
    num = 1000;
    den = Math.round(p.packQty * 1000);
  } else if (basis === "PER_PIECE") {
    const pieces = piecesPerPackFromLabel(p.packLabel) ?? (p.baseUnit === "piece" ? Math.round(p.packQty) : null);
    if (!pieces) return null;
    den = pieces;
  }
  if (den <= 0 || packCostPaise < 0) return null;
  const costPaise = mulDivRound(packCostPaise, num, den);
  // Distributor in whole rupees = round(cost × (10000 + X) ÷ 10000 ÷ 100).
  const distributorRupees = mulDivRound(packCostPaise * num, 10_000 + markup.distributorBp, den * 1_000_000);
  const dealerRupees = mulDivRound(distributorRupees, 10_000 + markup.dealerBp, 10_000);
  return { basis, pricePer, costPaise, distributorPaise: distributorRupees * 100, dealerPaise: dealerRupees * 100 };
}
