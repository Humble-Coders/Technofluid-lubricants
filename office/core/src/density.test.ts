import { describe, expect, it } from "vitest";
import { densityResolver, type DensityItem } from "./density";

const raw = (code: string, d: number | null): DensityItem => ({ id: `rm-${code}`, kind: "raw_material", name: code, code, densityKgPerL: d });

describe("density: measured → calculated → given (Gaurav, 13–14 Dec)", () => {
  const items: DensityItem[] = [
    raw("w150", 0.816),
    raw("w70", 0.822),
    raw("wbt100", 0.956),
    raw("ppd", null),
    // A premix whose Sheet 2 density (0.9) is ignored once it can be calculated.
    { id: "pm", kind: "premix", name: "w150vi10kg", code: "w150vi10kg", densityKgPerL: 0.9, recipe: ["w150/50", "w70/50"] },
    // A blend that can't be calculated yet (ppd has no density): its given density is used meanwhile.
    { id: "bl", kind: "blend", name: "r5", code: "r5", densityKgPerL: 0.88, recipe: ["w150/99.8", "ppd/0.2"] },
    { id: "loop-a", kind: "blend", name: "a", code: "a", densityKgPerL: null, recipe: ["b/100"] },
    { id: "loop-b", kind: "blend", name: "b", code: "b", densityKgPerL: null, recipe: ["a/100"] },
    { id: "pool-wo22", kind: "product_pool", name: "WARPING OIL 22", productKey: "wo22", densityKgPerL: 0.833 },
  ];
  const recipes: Record<string, string[]> = { wo22: ["w150/44", "w70/44", "wbt100/12"] };
  const r = densityResolver(items, (k) => recipes[k] ?? null);
  const item = (id: string) => r.ofItem(items.find((i) => i.id === id)!);

  it("Warping Oil 22: 44×0.816 + 44×0.822 + 12×0.956 = 0.83544, over the master's 0.833", () => {
    expect(item("pool-wo22")).toMatchObject({ densityKgPerL: 0.8354, source: "calculated" });
    expect(r.ofProduct({ recipe: recipes.wo22, densityKgPerL: 0.833 })?.text).toBe("w150 44% (0.816) + w70 44% (0.822) + wbt100 12% (0.956)");
  });

  it("a premix/blend is calculated from its own recipe, and used that way inside a product", () => {
    expect(item("pm")).toMatchObject({ densityKgPerL: 0.819, source: "calculated" });
    expect(r.calculate(["w150vi10kg/100"])?.densityKgPerL).toBe(0.819);
  });

  it("can't be calculated yet → the given density; nothing at all → null", () => {
    expect(item("bl")).toMatchObject({ densityKgPerL: 0.88, source: "given" });
    expect(r.calculate(["r5/100"])?.densityKgPerL).toBe(0.88);
    expect(item("rm-ppd")).toBeNull();
    expect(r.ofProduct({ recipe: ["ppd/100"], densityKgPerL: null })).toBeNull();
    expect(r.ofProduct({ recipe: ["w150/60", "w70/30"], densityKgPerL: null })).toBeNull(); // adds up to 90%
  });

  it("a measured density always wins, and flows into whatever uses it", () => {
    const withMeasured = items.map((i) => (i.id === "pm" ? { ...i, measuredDensityKgPerL: 0.83 } : i));
    const m = densityResolver(withMeasured);
    expect(m.ofItem(withMeasured.find((i) => i.id === "pm")!)).toMatchObject({ densityKgPerL: 0.83, source: "measured" });
    expect(m.calculate(["w150vi10kg/50", "w150/50"])?.densityKgPerL).toBe(0.823);
  });

  it("a loop (a → b → a) is never worked out", () => {
    expect(item("loop-a")).toBeNull();
  });
});
