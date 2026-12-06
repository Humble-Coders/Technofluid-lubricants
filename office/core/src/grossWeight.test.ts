import { describe, expect, it } from "vitest";
import { formatKg, grossWeight, missingPackingWeights, packingFor, type WeightItem, type WeightProduct } from "./grossWeight";

const oil = (over: Partial<WeightProduct>): WeightProduct => ({
  sku: "AIR220-4X5",
  name: "AIR COMPRESSOR OILS",
  grade: "Air 220",
  packLabel: "5 liter (4x5 liter case)",
  packQty: 20,
  baseUnit: "L",
  densityKgPerL: 0.88,
  ...over,
});
const keys = (p: WeightProduct) => packingFor(p).parts.map((x) => `${x.count}×${x.key}`);

describe("gross weight of one pack", () => {
  it("client's example 1: 4 × 5 L case = 17.6 kg oil + 4 cans + 4 caps + 4 wads + carton", () => {
    const g = grossWeight(oil({}), []);
    expect(g.netGrams).toBe(17_600);
    expect(g.lines.map((l) => [l.key, l.count, l.eachGrams, l.source])).toEqual([
      ["can-5l", 4, 250, "sheet"],
      ["cap", 4, 4, "sheet"],
      ["wad", 4, 0, "missing"],
      ["carton-4x5l", 1, 700, "sheet"],
    ]);
    expect(g.grossGrams).toBe(17_600 + 1000 + 16 + 0 + 700);
    expect(formatKg(g.grossGrams)).toBe("19.316 kg");
    expect(g.warnings.join(" ")).toContain("Wad");
  });

  it("client's example 2: a single 26 L cane = 26 × 0.88 + the cane (+ cap and wad)", () => {
    const g = grossWeight(oil({ packLabel: "26L cane", packQty: 26 }), []);
    expect(g.netGrams).toBe(22_880);
    expect(keys(oil({ packLabel: "26L cane", packQty: 26 }))).toEqual(["1×cane-26l", "1×cap", "1×wad"]);
    expect(g.grossGrams).toBe(22_880 + 960 + 4);
  });

  it("a weight set in the app wins over Sheet1; a new part is found by name", () => {
    const items: WeightItem[] = [
      { id: "cons-empty-cane-5-liter", kind: "consumable", name: "empty cane 5 liter", emptyWeightGrams: 260 },
      { id: "abc", kind: "consumable", name: "Wad", emptyWeightGrams: 2 },
    ];
    const g = grossWeight(oil({}), items);
    expect(g.lines.find((l) => l.key === "can-5l")).toMatchObject({ eachGrams: 260, source: "app" });
    expect(g.lines.find((l) => l.key === "wad")).toMatchObject({ eachGrams: 2, source: "app" });
    expect(g.grossGrams).toBe(17_600 + 1040 + 16 + 8 + 700);
    expect(g.warnings).toEqual([]);
  });

  it("2 L, 2.5 L and 3 L use the same can", () => {
    expect(keys(oil({ packLabel: "2.5 liter (4x2.5 liter case)", packQty: 10 }))).toEqual(["4×can-3l", "4×cap", "4×wad", "1×carton-4x3l"]);
  });

  it("starter oil uses its own cartons", () => {
    const starter = oil({ name: "ELECTRICAL INSULATING OIL", grade: "Submersible motor starter oil", packLabel: "3.5 liter (4x3.5 liter case)", packQty: 14 });
    expect(keys(starter)).toContain("1×starter-4x3.5l");
    expect(keys(oil({ packLabel: "3.5 liter (4x3.5 liter case)", packQty: 14 }))).toContain("1×carton-4x3l");
  });

  it("buckets and the barrel carry no caps or wads", () => {
    expect(keys(oil({ packLabel: "20L bucket", packQty: 20 }))).toEqual(["1×bucket-20l"]);
    expect(keys(oil({ packLabel: "210L barrel", packQty: 210 }))).toEqual(["1×barrel-210l"]);
    expect(keys(oil({ packLabel: "6 liter Bucket (2x6 liter case)", packQty: 12 }))).toEqual(["2×bucket-6l", "1×carton-2x6l"]);
  });

  it("grease: net kg + jars / bucket / drum + carton, no caps or wads", () => {
    const grease = (packLabel: string, packQty: number) => oil({ name: "GREASE", grade: "MP3", baseUnit: "kg", densityKgPerL: null, packLabel, packQty });
    expect(keys(grease("12 x 1 Kg (12 kg)", 12))).toEqual(["12×jar-1kg", "1×carton-12x1kg"]);
    expect(keys(grease("24 x 500 g (12 kg)", 12))).toEqual(["24×jar-500g", "1×carton-35x500ml"]);
    expect(keys(grease("18 kg Bucket (18 kg)", 18))).toEqual(["1×bucket-18kg"]);
    expect(keys(grease("180 kg", 180))).toEqual(["1×drum-180kg"]);
    expect(grossWeight(grease("12 x 1 Kg (12 kg)", 12), []).grossGrams).toBe(12_000 + 630);
  });

  it("no density: the oil counts as 0 and it says so", () => {
    const g = grossWeight(oil({ densityKgPerL: null }), []);
    expect(g.noDensity).toBe(true);
    expect(g.netGrams).toBe(0);
    expect(g.warnings[0]).toMatch(/density/);
  });

  it("a label that doesn't match the pack size is pointed out", () => {
    expect(grossWeight(oil({ packLabel: "4x3.5 liter case", packQty: 12 }), []).warnings.join(" ")).toContain("adds up to 14 L");
  });

  it("lists the packing weights still missing, with the packs that use them", () => {
    const missing = missingPackingWeights([oil({}), oil({ sku: "B", packLabel: "26L cane", packQty: 26 })], []);
    expect(missing.map((m) => m.part.key)).toEqual(["wad"]);
    expect(missing[0]!.packs).toEqual(["26L cane", "5 liter (4x5 liter case)"]);
  });
});
