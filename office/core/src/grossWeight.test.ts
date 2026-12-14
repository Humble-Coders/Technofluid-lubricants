import { describe, expect, it } from "vitest";
import { formatGrams, formatKg, grossWeight, missingPackingWeights, packingFor, recipeDensity, type WeightItem, type WeightProduct } from "./grossWeight";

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
      ["wad", 4, 0.42, "sheet"],
      ["carton-4x5l", 1, 700, "sheet"],
    ]);
    expect(g.grossGrams).toBe(17_600 + 1000 + 16 + 1.68 + 700);
    expect(formatKg(g.grossGrams)).toBe("19.318 kg");
    expect(g.warnings).toEqual([]);
  });

  it("client's example 2: a single 26 L cane = 26 × 0.88 + the cane, no cap or wad (Gaurav, 8 Dec)", () => {
    const g = grossWeight(oil({ packLabel: "26L cane", packQty: 26 }), []);
    expect(g.netGrams).toBe(22_880);
    expect(keys(oil({ packLabel: "26L cane", packQty: 26 }))).toEqual(["1×cane-26l"]);
    expect(keys(oil({ packLabel: "50L cane", packQty: 50 }))).toEqual(["1×cane-50l"]);
    expect(g.grossGrams).toBe(22_880 + 960);
    // A single small can still has its cap and wad.
    expect(keys(oil({ packLabel: "5 liter", packQty: 5 }))).toEqual(["1×can-5l", "1×cap", "1×wad"]);
  });

  it("an oil with no density takes it from its recipe: 2T = nh 100%, nh 0.825", () => {
    const nh: WeightItem = { id: "bl-nh", kind: "blend", name: "nh", code: "nh", emptyWeightGrams: null, densityKgPerL: 0.825 };
    const twoT = oil({ sku: "500ML2T-35X500ML", name: "2T ENGINE OIL", grade: "", packLabel: "500 ml (35x500 ml case)", packQty: 17.5, densityKgPerL: null, recipe: ["n4/", "nvi10kg/", "nh/100"] });
    const g = grossWeight(twoT, [nh]);
    expect(g.noDensity).toBe(false);
    expect(g.netGrams).toBe(14_438); // 17.5 × 0.825 = 14.4375 kg
    expect(g.netText).toContain("from the recipe: nh 100% (0.825)");
    expect(g.grossGrams).toBe(14_438 + 35 * 50 + 35 * 4 + 35 * 0.42 + 640);
    // A mix: weighted by percent; a material without density, or percents not adding to 100, gives none.
    const w150: WeightItem = { id: "w", kind: "raw_material", name: "Base oil 150", code: "w150", emptyWeightGrams: null, densityKgPerL: 0.86 };
    expect(recipeDensity(["nh/50", "w150/50"], [nh, w150])?.densityKgPerL).toBe(0.8425);
    expect(recipeDensity(["nh/60", "w150/30"], [nh, w150])).toBeNull();
    expect(recipeDensity(["nh/50", "x/50"], [nh])).toBeNull();
    // Gaurav, 14 Dec: the calculated density wins over the master's; a measured one wins over both.
    expect(grossWeight({ ...twoT, densityKgPerL: 0.88 }, [nh]).netGrams).toBe(14_438);
    const measured = grossWeight({ ...twoT, densityKgPerL: 0.88, measuredDensityKgPerL: 0.83 }, [nh]);
    expect(measured.netGrams).toBe(14_525);
    expect(measured.density?.source).toBe("measured");
    // Can't be calculated yet (a material has no density): the master's is used meanwhile.
    expect(grossWeight({ ...twoT, densityKgPerL: 0.88, recipe: ["nh/50", "x/50"] }, [nh]).density).toMatchObject({ densityKgPerL: 0.88, source: "given" });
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
    expect(formatGrams(0.42)).toBe("0.42 g");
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

  const grease = (sku: string, packLabel: string, packQty: number) => oil({ sku, name: "CALCIUM BASE GREASE", grade: "C Red Gel", baseUnit: "kg", densityKgPerL: null, packLabel, packQty });

  it("grease packs: the pack size is the filled jars or bucket; a case's carton comes on top (Gaurav, 11 Dec)", () => {
    expect(keys(grease("x", "12 x 1 Kg (12 kg)", 12))).toEqual(["12×jar-1kg", "1×carton-12x1kg"]);
    expect(keys(grease("x", "24 x 500 g (12 kg)", 12))).toEqual(["24×jar-500g", "1×carton-35x500ml"]);
    expect(keys(grease("x", "18 kg Bucket (18 kg)", 18))).toEqual(["1×bucket-18kg"]);
    // 10 kg bucket: 10 − 0.53 = 9.47 kg grease (the master's 9.45 was a mistake), gross 10 kg.
    const bucket = grossWeight(grease("10KGBUC-10KG-6", "10 kg Bucket (10 kg)", 10), []);
    expect(bucket).toMatchObject({ grossGrams: 10_000, netGrams: 9_470, greaseFilledGrams: 10_000, warnings: [] });
    expect(bucket.notes.join(" ")).toContain("9.45");
    // 24 × 500 g: 12 − 24 × 27 g = 11.352 kg grease (column R 11.35, no note); + the 640 g carton.
    const jars = grossWeight(grease("24X500-12KG-4", "24 x 500 g (12 kg)", 12), []);
    expect(jars).toMatchObject({ netGrams: 11_352, packingGrams: 1_288, grossGrams: 12_640, warnings: [], notes: [] });
    // 18 kg bucket: 18 − 0.92 = 17.08.
    expect(grossWeight(grease("x", "18 kg Bucket (18 kg)", 18), []).netGrams).toBe(17_080);
  });

  it("grease drums are net: + the 18 kg drum, whether 170 or 180 kg (Gaurav, 8 Dec)", () => {
    expect(keys(grease("x", "180 kg", 180))).toEqual(["1×drum-180kg"]);
    const d170 = grossWeight(grease("GRECRED-170KG", "170 kg", 170), []);
    expect(d170).toMatchObject({ netGrams: 170_000, grossGrams: 188_000, greaseFilledGrams: null, warnings: [] });
    expect(grossWeight(grease("GREHIGTEM-180KG", "180 kg", 180), []).grossGrams).toBe(198_000);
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
    const missing = missingPackingWeights([oil({}), oil({ sku: "B", packLabel: "4 liter (4x4 liter case)", packQty: 16 }), oil({ sku: "C", packLabel: "4 liter", packQty: 4 })], []);
    expect(missing.map((m) => m.part.key)).toEqual(["can-4l", "carton-4x4l"]);
    expect(missing[0]!.packs).toEqual(["4 liter", "4 liter (4x4 liter case)"]);
  });
});
