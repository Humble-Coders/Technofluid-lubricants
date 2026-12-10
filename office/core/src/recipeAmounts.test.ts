import { describe, expect, it } from "vitest";
import { batchKg, kgOf, litresFromPercents, litresOf, percentsFromLitres, scaleBatch } from "./recipeAmounts";

// Warping Oil 22 (master row 769): w150 44%, w70 44%, wbt100 12%; Sheet1 densities 0.816, 0.822, 0.956.
const densities = [0.816, 0.822, 0.956];

describe("recipe in litres and kg", () => {
  it("100 L of Warping Oil 22: litres = the percentages, kg = litres × density", () => {
    const litres = litresFromPercents([44, 44, 12], 100);
    expect(litres).toEqual([44, 44, 12]);
    expect(litres.map((l, i) => kgOf(l, densities[i]!))).toEqual([35.904, 36.168, 11.472]);
    // The batch weighs 83.544 kg → density 0.8354 kg/L, the same as gross weight uses.
    expect(batchKg(litres, densities)).toBe(83.544);
  });

  it("a kg figure goes back to litres", () => {
    expect(litresOf(35.904, 0.816)).toBe(44);
    expect(litresOf(10, null)).toBeNull();
    expect(kgOf(10, null)).toBeNull();
  });

  it("amounts in litres give the percentages, always adding up to 100%", () => {
    expect(percentsFromLitres([440, 440, 120])).toEqual([44, 44, 12]);
    const thirds = percentsFromLitres([1, 1, 1]);
    expect(thirds.reduce((s, p) => s! + p!, 0)).toBeCloseTo(100, 10);
    expect(thirds).toEqual([33.34, 33.33, 33.33]);
    // A line with nothing in it has no percent; nothing at all → no percents.
    expect(percentsFromLitres([50, 0, 50])).toEqual([50, null, 50]);
    expect(percentsFromLitres([0, 0])).toEqual([null, null]);
  });

  it("a line with no percent gets no litres", () => {
    expect(litresFromPercents([null, null, 100], 100)).toEqual([0, 0, 100]);
  });

  it("the batch scales every line, keeping the recipe", () => {
    expect(scaleBatch([44, 44, 12], 100, 1000)).toEqual([440, 440, 120]);
    // By kg: 83.544 kg → 167.088 kg doubles everything.
    expect(scaleBatch([44, 44, 12], 83.544, 167.088)).toEqual([88, 88, 24]);
    expect(scaleBatch([0, 0], 0, 50)).toEqual([0, 0]);
  });

  it("the batch has no kg while a line in use has no density", () => {
    expect(batchKg([44, 56], [0.816, null])).toBeNull();
    expect(batchKg([44, 0], [0.816, null])).toBe(35.904);
  });
});
