/**
 * "To fill in" (Sharnya, 27 Nov 2026): everything in the product master that only Gaurav
 * can supply, worked out live from the products and stock items, so a gap disappears the
 * moment its value is saved. Pure — no Firebase, no UI.
 *
 * Some details are genuinely not needed (a product that's never sold loose has no
 * price…), so a gap can be marked "not needed" instead; questions get an answer, and the
 * old products not in the cleaned master get a keep/remove decision. Those decisions are
 * stored by the `resolveDataGap` Cloud Function in `dataGaps/{gapId}`; this module only
 * reads them. A gap whose value is filled in is gone, whatever was decided.
 *
 * Gap ids are stable, and the Cloud Function checks the same shapes:
 *   price:<sku>  hsn:<productKey>  density:<productKey>  recipe:<productKey>
 *   unit:<itemId>  itemDensity:<itemId>  code:<code, no spaces>  question:<key>  old:<sku>
 *   packSize:<sku>  packWeight:<packing part key>
 *
 * "For gross weight" (client, 6 Dec 2026): questions about packing weights (ids
 * question:weight-…) and packs whose label doesn't match their pack size (packSize:<sku>).
 */

import { caseTotal, missingPackingWeights } from "./grossWeight";
import { densityResolver } from "./density";

export type GapSection = "price" | "hsn" | "density" | "unit" | "itemDensity" | "code" | "recipe" | "question" | "weight" | "old";

export const GAP_SECTIONS: readonly GapSection[] = ["price", "hsn", "density", "unit", "itemDensity", "code", "recipe", "question", "weight", "old"];

/** What a product needs to be checked. Prices are integer paise or null. */
export interface GapProduct {
  sku: string;
  name: string;
  grade: string;
  productKey: string;
  packLabel: string;
  /** Total in one pack, in baseUnit (20 for a 4×5 L case). Checked against the label when given. */
  packQty?: number;
  baseUnit: "L" | "kg" | "piece";
  dealerPricePaise: number | null;
  distributorPricePaise: number | null;
  hsnCode: string | null;
  densityKgPerL: number | null;
  recipe: readonly string[];
  /** From the cleaned master (6 Oct 2026). False = an older product, waiting for a keep/remove. */
  fromMaster: boolean;
}

export interface GapStockItem {
  id: string;
  /** Consumables: empty weight in grams once set in the app (gross weight). */
  emptyWeightGrams?: number | null;
  kind: "product_pool" | "raw_material" | "consumable" | "premix" | "blend";
  name: string;
  code: string | null;
  /** False = imported without a unit; an Admin sets it. */
  unitSet: boolean;
  baseUnit: "L" | "kg" | "piece";
  densityKgPerL: number | null;
  aliases: readonly string[];
  recipe: readonly string[];
  /** Premixes, blends, product stock: the measured density, when typed in (density.ts). */
  measuredDensityKgPerL?: number | null;
  productKey?: string | null;
}

export type GapAction = "notNeeded" | "answer" | "keep" | "remove";

/** A decision from dataGaps/{gapId}. `open` ones (undone) are passed in or left out alike. */
export interface GapDecision {
  gapId: string;
  action: GapAction;
  /** The answer (questions) or null. */
  value: string | null;
  note: string | null;
  byName: string;
  at: Date | null;
}

export interface DataGap {
  id: string;
  section: GapSection;
  /** Product name + grade, item name, the code, or the question. */
  title: string;
  /** Pack, kind, "used in …", why it matters. */
  detail: string;
  /** Products the gap is about (one for a price, every pack of the product for the rest). */
  skus: string[];
  itemId: string | null;
  /** Unknown code: what uses it. */
  usedBy: string[];
  decision: GapDecision | null;
  /** True when nothing is left to do: decided (not needed / answered / keep / remove). */
  done: boolean;
}

/** Questions only Gaurav can answer. Keys are part of the gap id; the function knows them too. */
export const GAP_QUESTIONS: readonly { key: string; question: string; why: string; choices: readonly string[] }[] = [
  {
    key: "blank-percent",
    question: "A recipe line with no % (for example \"w70/\"): what does it mean?",
    why: "Many recipes have such lines. Until we know, the app never takes stock for them automatically.",
    choices: ["It can be used instead of the line before (an alternative)", "A small top-up; the amount varies", "It's a mistake; it should have a %"],
  },
  {
    key: "recipe-basis",
    question: "Are recipe percentages by litre (volume) or by kg (weight)?",
    why: "Production now splits a batch in the unit it's typed in (Gaurav, 10 Dec): 100 kg → 44 kg, 44 kg, 12 kg. But the density worked out from a recipe adds up litres (Warping Oil 22: 0.83544); by kg it would be 0.83332.",
    choices: ["By litre", "By kg", "Oils by litre, greases by kg"],
  },
  {
    key: "brake-fluid",
    question: "Brake fluid has no recipe. Is it bought in ready-made and only packed here?",
    why: "If yes, it's bought and sold as it is; if not, we need its recipe.",
    choices: ["Yes, bought in ready-made", "No, we make it (recipe to follow)"],
  },
];

/**
 * "For gross weight" (client, 6 Dec 2026): gross weight of a pack = the oil or grease + its
 * cans or jars, caps, wads and carton. These are the packing details Sheet1 doesn't give yet.
 * Same shape as GAP_QUESTIONS (ids question:<key>); the function knows these keys too.
 */
export const WEIGHT_QUESTIONS: readonly { key: string; question: string; why: string; choices: readonly string[] }[] = [
  // weight-caps and weight-grease-rule were answered by Gaurav on 8 Dec 2026 (see grossWeight.ts).
  // weight-barrel answered 10 Dec 2026: use the barrel in the stock list (the 210 L plastic one).
  {
    key: "weight-starter-oil",
    question: "Which products use the starter-oil cartons?",
    why: "Starter oil has its own cartons in Sheet1. For now the app uses them for Electrical insulating oil (submersible motor starter oil).",
    choices: ["Only Electrical insulating oil"],
  },
];

/** Every question To fill in asks (Questions + For gross weight), by gap id. */
export const gapQuestion = (gapId: string) => [...GAP_QUESTIONS, ...WEIGHT_QUESTIONS].find((q) => `question:${q.key}` === gapId) ?? null;

/** Ignoring case and spaces: "EP Additive" = "ep additive" = "epadditive" (same as the stock screens). */
export const gapCode = (code: string) => code.toLowerCase().replace(/\s+/g, "");

const fullName = (p: { name: string; grade: string }) => [p.name, p.grade].filter((x) => x.trim()).join(" ");
const codeOf = (line: string) => {
  const slash = line.lastIndexOf("/");
  return (slash >= 0 ? line.slice(0, slash) : line).trim();
};

export function dataGaps(input: { products: readonly GapProduct[]; items: readonly GapStockItem[]; decisions: readonly GapDecision[] }): DataGap[] {
  const decided = new Map(input.decisions.map((d) => [d.gapId, d]));
  const out: DataGap[] = [];
  const add = (g: Omit<DataGap, "decision" | "done">) => {
    const decision = decided.get(g.id) ?? null;
    out.push({ ...g, decision, done: decision !== null });
  };

  const master = input.products.filter((p) => p.fromMaster);
  const pools = new Map<string, GapProduct[]>();
  for (const p of master) {
    if (!p.productKey) continue;
    pools.set(p.productKey, [...(pools.get(p.productKey) ?? []), p]);
  }
  const packs = (list: GapProduct[]) => `${list.length} pack${list.length === 1 ? "" : "s"}: ${list.map((p) => p.packLabel).join(", ")}`;

  // 1. Prices: per pack (each pack has its own price).
  for (const p of master) {
    if (p.dealerPricePaise !== null && p.distributorPricePaise !== null) continue;
    add({ id: `price:${p.sku}`, section: "price", title: fullName(p), detail: p.packLabel, skus: [p.sku], itemId: null, usedBy: [] });
  }
  // Densities (Gaurav, 14 Dec): measured → calculated from the recipe → from the master. Only
  // something with none of the three is asked for — and the raw materials a calculation needs.
  const densities = densityResolver(input.items, (k) => pools.get(k)?.find((p) => p.recipe.length > 0)?.recipe ?? null);
  const poolOf = new Map(input.items.filter((i) => i.kind === "product_pool" && i.productKey).map((i) => [i.productKey!, i]));

  // 2–4. Per product (every pack shares it): HSN, density (litre products), recipe.
  for (const [key, list] of pools) {
    const title = fullName(list[0]!);
    const skus = list.map((p) => p.sku);
    if (list.some((p) => !p.hsnCode)) add({ id: `hsn:${key}`, section: "hsn", title, detail: packs(list), skus, itemId: null, usedBy: [] });
    const measured = poolOf.get(key)?.measuredDensityKgPerL ?? null;
    if (list.some((p) => p.baseUnit === "L" && !densities.ofProduct({ ...p, measuredDensityKgPerL: measured }))) add({ id: `density:${key}`, section: "density", title, detail: packs(list), skus, itemId: null, usedBy: [] });
    if (list.every((p) => p.recipe.length === 0)) add({ id: `recipe:${key}`, section: "recipe", title, detail: packs(list), skus, itemId: null, usedBy: [] });
  }

  // 5–6. Stock items: unit not set; raw materials (L or kg — recipes need them for the calculation),
  // premixes and blends with no density at all.
  const materials = input.items.filter((i) => i.kind !== "product_pool");
  for (const i of materials) {
    const what = i.kind.replace("_", " ");
    if (!i.unitSet) add({ id: `unit:${i.id}`, section: "unit", title: i.name, detail: what, skus: [], itemId: i.id, usedBy: [] });
    const needs = i.kind === "raw_material" ? i.baseUnit !== "piece" && i.densityKgPerL === null : i.baseUnit === "L" && !densities.ofItem(i);
    if (i.kind !== "consumable" && i.unitSet && needs) {
      add({ id: `itemDensity:${i.id}`, section: "itemDensity", title: i.name, detail: what, skus: [], itemId: i.id, usedBy: [] });
    }
  }

  // 7. Recipe codes no stock item has (by code, other name or name — like the stock screens).
  const known = new Set<string>();
  for (const i of materials) for (const n of [i.code, ...i.aliases, i.name]) if (n) known.add(gapCode(n));
  // Codes linked to a product's stock (a product also used in blending, e.g. TOY).
  for (const i of input.items) if (i.kind === "product_pool") for (const a of i.aliases) if (a) known.add(gapCode(a));
  const unknown = new Map<string, { shown: string; users: Set<string> }>();
  const check = (recipe: readonly string[], user: string) => {
    for (const line of recipe) {
      const shown = codeOf(line);
      const c = gapCode(shown);
      if (!c || known.has(c)) continue;
      const u = unknown.get(c) ?? { shown: shown.toLowerCase(), users: new Set<string>() };
      u.users.add(user);
      unknown.set(c, u);
    }
  };
  for (const [, list] of pools) check(list.find((p) => p.recipe.length > 0)?.recipe ?? [], fullName(list[0]!));
  for (const i of materials) check(i.recipe, i.name);
  for (const [c, u] of [...unknown].sort((a, b) => b[1].users.size - a[1].users.size || a[0].localeCompare(b[0]))) {
    const users = [...u.users].sort();
    add({ id: `code:${c}`, section: "code", title: u.shown, detail: `Used in ${users.length} recipe${users.length === 1 ? "" : "s"}`, skus: [], itemId: null, usedBy: users });
  }

  // 8. Questions.
  for (const q of GAP_QUESTIONS) add({ id: `question:${q.key}`, section: "question", title: q.question, detail: q.why, skus: [], itemId: null, usedBy: [] });

  // 8b. For gross weight: packing questions, then packs whose case label doesn't add up to their pack size.
  for (const q of WEIGHT_QUESTIONS) add({ id: `question:${q.key}`, section: "weight", title: q.question, detail: q.why, skus: [], itemId: null, usedBy: [] });
  // Packing weights not known yet (counted as 0 until filled in); typed in, they're saved on the stock item.
  const weighed = master.filter((p): p is GapProduct & { packQty: number } => p.packQty !== undefined);
  const weightItems = input.items.map((i) => ({ id: i.id, kind: i.kind, name: i.name, emptyWeightGrams: i.emptyWeightGrams ?? null }));
  for (const { part, packs } of missingPackingWeights(weighed, weightItems)) {
    add({
      id: `packWeight:${part.key}`,
      section: "weight",
      title: `Empty weight: ${part.label}`,
      detail: `Counted as 0 until it's filled in. Used in: ${packs.join(", ")}.`,
      skus: [],
      itemId: null,
      usedBy: [],
    });
  }
  for (const p of master) {
    const c = p.packQty === undefined ? null : caseTotal(p.packLabel);
    if (!c || c.unit !== p.baseUnit || Math.abs(c.qty - p.packQty!) < 0.0005) continue;
    add({
      id: `packSize:${p.sku}`,
      section: "weight",
      title: `${fullName(p)} · ${p.packLabel}`,
      detail: `The label adds up to ${c.count} × ${c.each} = ${c.qty} ${c.unit}, but the pack size is ${p.packQty} ${p.baseUnit}.`,
      skus: [p.sku],
      itemId: null,
      usedBy: [],
    });
  }

  // 9. Older products not in the cleaned master: keep or remove (removal itself is done later, by Ansh).
  for (const p of input.products.filter((x) => !x.fromMaster)) {
    add({ id: `old:${p.sku}`, section: "old", title: fullName(p) || p.sku, detail: `${p.sku} · ${p.packLabel}`, skus: [p.sku], itemId: null, usedBy: [] });
  }
  return out;
}

/** Open (still to do) gaps per section. */
export function openGapCounts(gaps: readonly DataGap[]): Record<GapSection, number> {
  const counts = Object.fromEntries(GAP_SECTIONS.map((s) => [s, 0])) as Record<GapSection, number>;
  for (const g of gaps) if (!g.done) counts[g.section] += 1;
  return counts;
}
