import { describe, expect, it } from "vitest";
import { dataGaps, GAP_QUESTIONS, gapCode, gapQuestion, openGapCounts, WEIGHT_QUESTIONS, type GapProduct, type GapStockItem } from "./dataGaps";
import { caseTotal } from "./grossWeight";

const product = (over: Partial<GapProduct>): GapProduct => ({
  sku: "X-26L",
  name: "HYDRAULIC OIL",
  grade: "68",
  productKey: "hydraulic-oil-68",
  packLabel: "26L cane",
  baseUnit: "L",
  dealerPricePaise: 10000,
  distributorPricePaise: 9000,
  hsnCode: "27101980",
  densityKgPerL: 0.87,
  recipe: ["h68/100"],
  fromMaster: true,
  ...over,
});
const item = (over: Partial<GapStockItem>): GapStockItem => ({
  id: "bl-h68",
  kind: "blend",
  name: "h68",
  code: "h68",
  unitSet: true,
  baseUnit: "L",
  densityKgPerL: 0.822,
  aliases: [],
  recipe: ["w150/100"],
  ...over,
});
const w150 = item({ id: "rm-w150", kind: "raw_material", name: "w150", code: "w150", recipe: [] });
const ids = (gaps: ReturnType<typeof dataGaps>) => gaps.filter((g) => !g.id.startsWith("question:")).map((g) => g.id);

describe("data gaps (To fill in)", () => {
  it("densities (Gaurav, 14 Dec): only asked for when none can be found; raw materials in kg too", () => {
    // No master density, but the recipe gives one (h68 → w150 0.822): not asked.
    expect(ids(dataGaps({ products: [product({ densityKgPerL: null })], items: [item({}), w150], decisions: [] }))).not.toContain("density:hydraulic-oil-68");
    // A raw material with no density blocks the calculation: the raw material is asked for (even in kg),
    // and the product too when it has no master density either.
    const ppd = item({ id: "rm-ppd", kind: "raw_material", name: "ppd", code: "ppd", baseUnit: "kg", densityKgPerL: null, recipe: [] });
    const blocked = ids(dataGaps({ products: [product({ densityKgPerL: null, recipe: ["w150/99.8", "ppd/0.2"] })], items: [w150, ppd], decisions: [] }));
    expect(blocked).toEqual(expect.arrayContaining(["itemDensity:rm-ppd", "density:hydraulic-oil-68"]));
    // A blend with no Sheet 2 density but a recipe that works out: not asked.
    expect(ids(dataGaps({ products: [product({})], items: [item({ densityKgPerL: null }), w150], decisions: [] }))).not.toContain("itemDensity:bl-h68");
  });

  it("a complete product and its materials leave only the questions", () => {
    const gaps = dataGaps({ products: [product({})], items: [item({}), w150], decisions: [] });
    expect(ids(gaps)).toEqual([]);
    expect(gaps.filter((g) => g.section === "question").map((g) => g.id)).toEqual(GAP_QUESTIONS.map((q) => `question:${q.key}`));
  });

  it("price per pack; HSN, density and recipe once per product with all its packs", () => {
    const a = product({ sku: "A-26L", dealerPricePaise: null, hsnCode: null, densityKgPerL: null, recipe: [] });
    const b = product({ sku: "A-210L", packLabel: "210L barrel", hsnCode: "27101980", recipe: [] });
    const gaps = dataGaps({ products: [a, b], items: [item({}), w150], decisions: [] });
    expect(ids(gaps)).toEqual(["price:A-26L", "hsn:hydraulic-oil-68", "density:hydraulic-oil-68", "recipe:hydraulic-oil-68"]);
    const hsn = gaps.find((g) => g.id === "hsn:hydraulic-oil-68")!;
    expect(hsn.skus).toEqual(["A-26L", "A-210L"]);
    expect(hsn.title).toBe("HYDRAULIC OIL 68");
    expect(hsn.detail).toBe("2 packs: 26L cane, 210L barrel");
  });

  it("density only matters for litre products", () => {
    const gaps = dataGaps({ products: [product({ baseUnit: "kg", densityKgPerL: null })], items: [item({}), w150], decisions: [] });
    expect(ids(gaps)).toEqual([]);
  });

  it("stock items: unit not set; liquids without density (not packing items, not pools)", () => {
    const items = [
      item({}),
      w150,
      item({ id: "rm-tor", kind: "raw_material", name: "tor", code: "tor", unitSet: false, densityKgPerL: 0.824, recipe: [] }),
      item({ id: "rm-toy", kind: "raw_material", name: "toy", code: "toy", densityKgPerL: null, recipe: [] }),
      item({ id: "cons-cap", kind: "consumable", name: "cap", code: null, baseUnit: "L", densityKgPerL: null, recipe: [] }),
      item({ id: "pool_x", kind: "product_pool", name: "x", code: null, unitSet: false, densityKgPerL: null, recipe: [] }),
    ];
    expect(ids(dataGaps({ products: [product({})], items, decisions: [] }))).toEqual(["unit:rm-tor", "itemDensity:rm-toy"]);
  });

  it("unknown recipe codes, matched like the stock screens (code, other name or name; no case, no spaces)", () => {
    const products = [
      product({ recipe: ["EP Additive/5", "w150/95"] }),
      product({ sku: "B-26L", name: "GEAR OIL", grade: "90", productKey: "gear-oil-90", recipe: ["epadditive/4", "Toy/96"] }),
      product({ sku: "B-210L", name: "GEAR OIL", grade: "90", productKey: "gear-oil-90", recipe: ["epadditive/4", "Toy/96"] }),
    ];
    const items = [item({ recipe: ["w60/100"] }), item({ id: "rm-w150", kind: "raw_material", name: "base oil 150", code: "w150n", aliases: ["W 150"], recipe: [] })];
    const gaps = dataGaps({ products, items, decisions: [] }).filter((g) => g.section === "code");
    expect(gaps.map((g) => [g.id, g.title, g.usedBy])).toEqual([
      ["code:epadditive", "ep additive", ["GEAR OIL 90", "HYDRAULIC OIL 68"]],
      ["code:toy", "toy", ["GEAR OIL 90"]],
      ["code:w60", "w60", ["h68"]],
    ]);
    expect(gaps[0]!.detail).toBe("Used in 2 recipes");
    expect(gapCode(" EP  Additive ")).toBe("epadditive");
  });

  it("older products (not from the cleaned master) wait for keep/remove and aren't checked otherwise", () => {
    const old = product({ sku: "OLD-1", name: "Engine Oil 20W", grade: "", productKey: "engine-oil-20w", dealerPricePaise: null, hsnCode: null, recipe: [], fromMaster: false });
    const gaps = dataGaps({ products: [product({}), old], items: [item({}), w150], decisions: [] });
    expect(ids(gaps)).toEqual(["old:OLD-1"]);
    expect(gaps.find((g) => g.id === "old:OLD-1")!.detail).toBe("OLD-1 · 26L cane");
  });

  it("decisions mark gaps done; a value filled in removes the gap whatever was decided", () => {
    const a = product({ sku: "A-26L", dealerPricePaise: null, hsnCode: null });
    const decisions = [
      { gapId: "price:A-26L", action: "notNeeded" as const, value: null, note: "Not sold loose", byName: "Gaurav", at: null },
      { gapId: "question:recipe-basis", action: "answer" as const, value: "By litre", note: null, byName: "Gaurav", at: null },
      { gapId: "hsn:gone-product", action: "notNeeded" as const, value: null, note: null, byName: "Gaurav", at: null },
    ];
    const gaps = dataGaps({ products: [a], items: [item({}), w150], decisions });
    expect(gaps.find((g) => g.id === "price:A-26L")).toMatchObject({ done: true, decision: { note: "Not sold loose" } });
    expect(gaps.find((g) => g.id === "hsn:hydraulic-oil-68")!.done).toBe(false);
    expect(gaps.find((g) => g.id === "question:recipe-basis")!.decision!.value).toBe("By litre");
    expect(gaps.some((g) => g.id === "hsn:gone-product")).toBe(false);
    const counts = openGapCounts(gaps);
    expect(counts.price).toBe(0);
    expect(counts.hsn).toBe(1);
    expect(counts.question).toBe(GAP_QUESTIONS.length - 1);
  });

  it("a recipe code linked to a product's stock (sold and used in blending, e.g. TOY) is no longer unknown", () => {
    const withToy = product({ recipe: ["toy/100"] });
    expect(ids(dataGaps({ products: [withToy], items: [], decisions: [] }))).toContain("code:toy");
    const toyStock = item({ id: "pool_toy", kind: "product_pool", name: "TOY", code: null, aliases: ["toy"], recipe: [] });
    expect(ids(dataGaps({ products: [withToy], items: [toyStock], decisions: [] }))).not.toContain("code:toy");
  });

  it("For gross weight: its questions sit in their own section", () => {
    const gaps = dataGaps({ products: [product({})], items: [], decisions: [] });
    expect(gaps.filter((g) => g.section === "weight").map((g) => g.id)).toEqual(WEIGHT_QUESTIONS.map((q) => `question:${q.key}`));
    expect(gapQuestion("question:weight-starter-oil")?.question).toMatch(/starter/);
    expect(gapQuestion("question:recipe-basis")).not.toBeNull();
  });

  it("reads what a case label adds up to", () => {
    expect(caseTotal("5 liter (4x5 liter case)")).toMatchObject({ qty: 20, unit: "L", count: 4 });
    expect(caseTotal("500 ml (35x500 ml case)")).toMatchObject({ qty: 17.5, unit: "L" });
    expect(caseTotal("24 x 500 g (12 kg)")).toMatchObject({ qty: 12, unit: "kg" });
    expect(caseTotal("6 liter Bucket (2x6 liter case)")).toMatchObject({ qty: 12, unit: "L" });
    expect(caseTotal("26L cane")).toBeNull();
    expect(caseTotal("210L barrel")).toBeNull();
  });

  it("flags a case whose label doesn't add up to its pack size", () => {
    const ok = product({ sku: "A", packLabel: "4x3.5 liter case", packQty: 14 });
    const wrong = product({ sku: "B", packLabel: "4x3.5 liter case", packQty: 12 });
    const single = product({ sku: "C", packLabel: "26L cane", packQty: 26 });
    const gaps = dataGaps({ products: [ok, wrong, single], items: [item({}), w150], decisions: [] });
    const flagged = gaps.filter((g) => g.id.startsWith("packSize:"));
    expect(flagged.map((g) => g.id)).toEqual(["packSize:B"]);
    expect(flagged[0]!.section).toBe("weight");
    expect(flagged[0]!.detail).toContain("= 14 L");
  });
});
