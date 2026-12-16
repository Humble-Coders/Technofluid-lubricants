import { describe, expect, it } from "vitest";
import { DEFAULT_PRICING, markupFor, suggestedPrices } from "./priceFromCost";

describe("distributor = cost + X%, dealer = distributor + Y% (16 Dec)", () => {
  const oil = { packQty: 26, baseUnit: "L" as const, packLabel: "26L cane", pricePer: "per litre" };

  it("10% / 20% by default; cost keeps paise, prices rounded off to the rupee", () => {
    // ₹2,273.18 for 26 L = ₹87.43/L → distributor 96.17 → ₹96; dealer 96 × 1.2 = 115.2 → ₹115.
    expect(suggestedPrices(227_318, oil, DEFAULT_PRICING)).toEqual({ basis: "PER_BASE_UNIT", pricePer: "per litre", costPaise: 8_743, distributorPaise: 9_600, dealerPaise: 11_500 });
  });

  it("quoted per case / per piece; no 'price per' yet → per litre", () => {
    expect(suggestedPrices(100_000, { ...oil, pricePer: "per case" }, DEFAULT_PRICING)).toMatchObject({ costPaise: 100_000, distributorPaise: 110_000, dealerPaise: 132_000 });
    const piece = suggestedPrices(70_000, { packQty: 17.5, baseUnit: "L", packLabel: "500 ml (35x500 ml case)", pricePer: "per piece" }, DEFAULT_PRICING);
    expect(piece).toMatchObject({ costPaise: 2_000, distributorPaise: 2_200, dealerPaise: 2_600 }); // ₹20 → ₹22 → 26.4 → ₹26
    expect(suggestedPrices(227_318, { ...oil, pricePer: null }, DEFAULT_PRICING)?.pricePer).toBe("per litre");
  });

  it("a pack's own % wins over its product's, which wins over the default", () => {
    const s = { ...DEFAULT_PRICING, byProduct: { wo22: { distributorBp: 1200 } }, bySku: { "WO22-210": { dealerBp: 2500 } } };
    expect(markupFor(s, "WO22-26", "wo22")).toEqual({ distributorBp: 1200, dealerBp: 2000, distributorFrom: "product", dealerFrom: "default" });
    expect(markupFor(s, "WO22-210", "wo22")).toEqual({ distributorBp: 1200, dealerBp: 2500, distributorFrom: "product", dealerFrom: "pack" });
    expect(markupFor(s, "X", "other")).toMatchObject({ distributorFrom: "default", dealerFrom: "default" });
  });
});
