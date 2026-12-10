import { describe, expect, it } from "vitest";
import { amountsFromPercents, amountsIn, batchIn, convert, percentsFromAmounts } from "./recipeAmounts";

// Warping Oil 22 (master row 769): w150 44%, w70 44%, wbt100 12%; Sheet1 densities 0.816, 0.822, 0.956.
const recipe = [44, 44, 12];
const densities = [0.816, 0.822, 0.956];

describe("recipe in litres and kg", () => {
  it("Gaurav's example: 100 kg uses 44 + 44 + 12 kg, the litres from each density", () => {
    const kg = amountsFromPercents(recipe, 100);
    expect(kg).toEqual([44, 44, 12]);
    expect(amountsIn(kg, "kg", "L", densities)).toEqual([53.922, 53.528, 12.552]); // 44/0.816, 44/0.822, 12/0.956
    expect(batchIn(kg, "kg", "L", densities)).toBe(120.002);
  });

  it("100 L uses 44 + 44 + 12 L, the kg from each density", () => {
    const litres = amountsFromPercents(recipe, 100);
    expect(amountsIn(litres, "L", "kg", densities)).toEqual([35.904, 36.168, 11.472]);
    // The batch weighs 83.544 kg → 0.83544 kg/L, the product's density from its recipe.
    expect(batchIn(litres, "L", "kg", densities)).toBe(83.544);
  });

  it("converts one amount either way, and not without a density", () => {
    expect(convert(44, "kg", "L", 0.816)).toBe(53.922);
    expect(convert(53.922, "L", "kg", 0.816)).toBe(44);
    expect(convert(10, "L", "L", null)).toBe(10);
    expect(convert(10, "L", "kg", null)).toBeNull();
    expect(convert(0, "L", "kg", null)).toBe(0);
  });

  it("amounts give the shares, always adding up to 100%", () => {
    expect(percentsFromAmounts([440, 440, 120])).toEqual([44, 44, 12]);
    const thirds = percentsFromAmounts([1, 1, 1]);
    expect(thirds).toEqual([33.34, 33.33, 33.33]);
    expect(percentsFromAmounts([50, 0, 50])).toEqual([50, null, 50]);
    expect(percentsFromAmounts([0, 0])).toEqual([null, null]);
  });

  it("a line with no percent gets nothing", () => {
    expect(amountsFromPercents([null, null, 100], 100)).toEqual([0, 0, 100]);
  });

  it("the batch has no figure in the other unit while a line in use has no density", () => {
    expect(batchIn([44, 56], "L", "kg", [0.816, null])).toBeNull();
    expect(batchIn([44, 0], "L", "kg", [0.816, null])).toBe(35.904);
  });
});
