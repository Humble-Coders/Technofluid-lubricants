import { describe, expect, it } from "vitest";
import { averageCosts } from "./averageCost";

describe("running average cost (Gaurav, 16 Dec)", () => {
  const bill = (id: string, qtyMilli: number, taxablePaise: number) => ({ id, lines: [{ itemId: "w150", qtyMilli, taxablePaise }] });
  const mv = (purchaseId: string, qtyMilli: number, onHandAfterMilli: number, at: number) => ({ itemId: "w150", purchaseId, purchaseLine: 0, qtyMilli, onHandAfterMilli, at });

  it("(stock in hand value + new purchase value) ÷ (stock in hand + new quantity)", () => {
    // Typed tonight: ₹80/L, 1000 L in hand. Buy 500 L for ₹45,000 (₹90/L): (80,000 + 45,000) ÷ 1500 = ₹83.33/L.
    const r = averageCosts([mv("p1", 500_000, 1_500_000, 1)], [bill("p1", 500_000, 4_500_000)], new Map([["w150", 8_000]]));
    expect(r.get("w150")).toEqual({ avgPaise: 8_333, lastPurchaseAt: 1, purchases: 1 });
    // Then 700 L used, buy 1000 L at ₹95: (800 × 83.33 + 95,000) ÷ 1800 = ₹89.81/L.
    const r2 = averageCosts(
      [mv("p2", 1_000_000, 1_800_000, 2), mv("p1", 500_000, 1_500_000, 1)],
      [bill("p1", 500_000, 4_500_000), bill("p2", 1_000_000, 9_500_000)],
      new Map([["w150", 8_000]]),
    );
    expect(r2.get("w150")).toMatchObject({ avgPaise: 8_981, purchases: 2 });
  });

  it("no starting price: the first purchase sets it; a cancelled bill is skipped; below zero counts as 0", () => {
    expect(averageCosts([mv("p1", 500_000, 500_000, 1)], [bill("p1", 500_000, 4_500_000)], new Map()).get("w150")?.avgPaise).toBe(9_000);
    expect(averageCosts([mv("gone", 500_000, 500_000, 1)], [], new Map([["w150", 8_000]])).get("w150")).toEqual({ avgPaise: 8_000, lastPurchaseAt: null, purchases: 0 });
    expect(averageCosts([mv("p1", 500_000, 300_000, 1)], [bill("p1", 500_000, 4_500_000)], new Map([["w150", 8_000]])).get("w150")?.avgPaise).toBe(9_000);
  });
});
