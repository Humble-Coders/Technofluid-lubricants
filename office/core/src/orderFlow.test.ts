import { describe, expect, it } from "vitest";
import { needByProduct, pointsFor, suggestAllocation, toMake, toSend, type WaitingLine } from "./orderFlow";

const line = (over: Partial<WaitingLine>): WaitingLine => ({ orderId: "o1", sku: "A-20L", productKey: "a", packQtyMilli: 20_000, urgency: "regular", placedAtMs: 1, packsLeft: 1, ...over });

describe("toMake", () => {
  it("takes free stock off the most urgent first", () => {
    expect(toMake({ very_urgent: 30_000, urgent: 20_000, regular: 50_000 }, 40_000)).toEqual({ very_urgent: 0, urgent: 10_000, regular: 50_000 });
  });
  it("never below zero; stock below zero counts as none", () => {
    expect(toMake({ very_urgent: 10_000, urgent: 0, regular: 0 }, 99_000)).toEqual({ very_urgent: 0, urgent: 0, regular: 0 });
    expect(toMake({ very_urgent: 10_000, urgent: 0, regular: 0 }, -5_000)).toEqual({ very_urgent: 10_000, urgent: 0, regular: 0 });
  });
});

describe("toSend", () => {
  it("is what orders need less free stock and what's already sent", () => {
    expect(toSend({ very_urgent: 40_000, urgent: 0, regular: 60_000 }, 10_000, 20_000)).toEqual({ very_urgent: 10_000, urgent: 0, regular: 60_000 });
  });
});

describe("needByProduct", () => {
  it("adds up packs left per product and urgency", () => {
    const m = needByProduct([line({ packsLeft: 2 }), line({ orderId: "o2", urgency: "urgent", packsLeft: 1 }), line({ packsLeft: 0 })]);
    expect(m.get("a")).toEqual({ very_urgent: 0, urgent: 20_000, regular: 40_000 });
  });
});

describe("suggestAllocation", () => {
  it("most urgent first, then oldest; whole packs; never more than free", () => {
    const lines = [
      line({ orderId: "old-regular", placedAtMs: 1, packsLeft: 3 }),
      line({ orderId: "new-very", urgency: "very_urgent", placedAtMs: 9, packsLeft: 2 }),
      line({ orderId: "mid-regular", placedAtMs: 5, packsLeft: 2 }),
    ];
    const s = suggestAllocation(lines, new Map([["a", 90_000]]));
    // 90 L: 2 very urgent (40 L), then 2 of the oldest regular (40 L); 10 L left isn't a 20 L pack.
    expect([...s.entries()]).toEqual([["new-very|A-20L", 2], ["old-regular|A-20L", 2]]);
  });
});

describe("pointsFor", () => {
  it("0 / 1 / 2 points a pack for very urgent / urgent / regular", () => {
    expect(pointsFor([{ urgency: "very_urgent", packs: 10 }, { urgency: "urgent", packs: 3 }, { urgency: "regular", packs: 4 }])).toBe(11);
  });
});
