import { describe, expect, it } from "vitest";
import { productCost, type CostItem } from "./productCost";
import { billAverages, stockValue } from "./reports";

const raw = (code: string, baseUnit: "L" | "kg", d: number): CostItem => ({ id: `rm-${code}`, kind: "raw_material", name: code, code, baseUnit, densityKgPerL: d, emptyWeightGrams: null });
const ITEMS: CostItem[] = [
  raw("w150", "L", 0.816),
  raw("w70", "L", 0.822),
  raw("wbt100", "kg", 0.956),
  { id: "pm-mix", kind: "premix", name: "mix", code: "mix", baseUnit: "L", densityKgPerL: null, recipe: ["w150/50", "w70/50"], emptyWeightGrams: null },
  { id: "cons-empty-cane-26-liter", kind: "consumable", name: "empty cane 26 liter", baseUnit: "piece", emptyWeightGrams: null },
];
const wo22 = { sku: "WO22-26L", name: "WARPING OIL 22", grade: "", packLabel: "26L cane", packQty: 26, baseUnit: "L" as const, densityKgPerL: null, recipe: ["w150/44", "w70/44", "wbt100/12"] };
const typed = new Map([
  ["rm-w150", 8_000], // ₹80 / L
  ["rm-w70", 8_500], // ₹85 / L
  ["rm-wbt100", 12_000], // ₹120 / kg
  ["cons-empty-cane-26-liter", 15_000], // ₹150 a cane
]);

describe("cost to make one pack (Sharnya, 16 Dec)", () => {
  it("Warping Oil 22, 26 L cane: recipe split in litres, wbt100 bought in kg, plus the cane", () => {
    const c = productCost(wo22, ITEMS, { typed });
    expect(c.materials.map((l) => [l.label, l.qtyMilli, l.costPaise])).toEqual([
      ["w150", 11_440, 91_520], // 11.44 L × ₹80
      ["w70", 11_440, 97_240], // 11.44 L × ₹85
      ["wbt100", 2_983, 35_796], // 3.12 L × 0.956 = 2.983 kg × ₹120
    ]);
    expect(c.packing.map((l) => [l.label, l.costPaise])).toEqual([["Empty cane 26 L", 15_000]]);
    expect(c).toMatchObject({ materialsPaise: 224_556, packingPaise: 15_000, totalPaise: 239_556, complete: true });
  });

  it("a premix is followed to its raw materials; a missing price makes it incomplete", () => {
    const c = productCost({ ...wo22, recipe: ["mix/100"] }, ITEMS, { typed: new Map([["rm-w150", 8_000]]) });
    expect(c.materials.map((l) => [l.label, l.via, l.costPaise, l.problem])).toEqual([
      ["w150", ["mix"], 104_000, null],
      ["w70", ["mix"], null, "no cost price yet"],
    ]);
    expect(c.complete).toBe(false);
  });

  it("the typed price wins over the bill average; the bill average fills in when nothing is typed", () => {
    const bills = new Map([["rm-w150", 9_000], ["rm-w70", 9_000]]);
    const c = productCost(wo22, ITEMS, { typed: new Map([["rm-w150", 8_000]]), bills });
    expect(c.materials.slice(0, 2).map((l) => [l.pricePaise, l.priceFrom])).toEqual([[8_000, "typed"], [9_000, "bills"]]);
  });

  it("lines it can't count are listed, never guessed", () => {
    const c = productCost({ ...wo22, recipe: ["w150/90", "ppd/10", "sn500/"] }, ITEMS, { typed });
    expect(c.materials.filter((l) => l.problem).map((l) => [l.label, l.problem])).toEqual([
      ["ppd", "not in the stock list"],
      ["sn500", "no % in the recipe, not counted"],
    ]);
    expect(c.complete).toBe(false);
  });
});

describe("stock value with typed cost prices", () => {
  const items = [
    { id: "a", name: "a", kind: "raw_material", baseUnit: "L" as const, onHandMilli: 10_000 },
    { id: "b", name: "b", kind: "raw_material", baseUnit: "L" as const, onHandMilli: 5_000 },
    { id: "c", name: "c", kind: "consumable", baseUnit: "piece" as const, onHandMilli: 4_000 },
  ];
  const purchases = [{ status: "ACTIVE" as const, lines: [{ itemId: "a", qtyMilli: 100_000, taxablePaise: 900_000 }] }];

  it("typed cost wins; bills fill in; nothing → no cost yet", () => {
    const r = stockValue(items, purchases, new Map([["a", 8_000], ["c", 1_500]]));
    const row = (id: string) => r.rows.find((x) => x.id === id)!;
    expect(row("a")).toMatchObject({ avgPricePaise: 9_000, typedCostPaise: 8_000, costPaise: 8_000, costFrom: "typed", valuePaise: 80_000 });
    expect(row("c")).toMatchObject({ costFrom: "typed", valuePaise: 6_000 });
    expect(row("b")).toMatchObject({ state: "noCost", valuePaise: null });
    expect(r.totalPaise).toBe(86_000);
    expect(stockValue(items, purchases).rows.find((x) => x.id === "a")).toMatchObject({ costFrom: "bills", valuePaise: 90_000 });
    expect(billAverages(purchases).get("a")).toBe(9_000);
  });
});
