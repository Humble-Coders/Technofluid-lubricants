/**
 * Gross weight of one pack (client, 6 Dec 2026):
 *
 *   oils:   oil (pack size × density) + cans + caps + wads + carton
 *   grease: the pack size is the FILLED jars or bucket — grease + container (Gaurav, 8 + 11 Dec).
 *           Grease inside = pack size − the empty jars/bucket; a case's carton comes on top.
 *           10 kg bucket: 10 − 0.53 = 9.47 kg grease, gross 10 kg. 24 × 500 g: 12 − 24 × 27 g
 *           = 11.352 kg grease, gross 12 kg + the 640 g carton. (Master column R is the same
 *           sum and is only used as a cross-check.) The 170 / 180 kg drums are net: drum
 *           gross = grease + the 18 kg drum.
 *
 * e.g. AIR 220, 4×5 L case: 20 L × 0.88 = 17.6 kg + 4 cans of 5 L + 4 caps + 4 wads + the 4×5 L
 * carton. A single 26 L cane: 26 × 0.88 + the cane only (26 L and 50 L canes carry no cap or
 * wad, Gaurav 8 Dec). An oil with no density of its own takes it from its recipe (2T = nh 100%,
 * and nh is 0.825 in Sheet3).
 *
 * The client's rule for now: any packing weight we don't have yet counts as 0, and the result
 * updates as soon as it's filled in (To fill in → For gross weight). Each pack shows how its
 * weight was worked out, so a 0 is never hidden.
 *
 * Packing weights live on the consumable stock items (`emptyWeightGrams`, set in the app);
 * until one is set, Gaurav's Sheet1 column E value is used. Pure — no Firebase, no UI.
 */

import { GREASE_NET_KG } from "./greaseNetWeights";
import { parseRecipe } from "./recipe";

const UNIT_MILLI: Record<string, { unit: "L" | "kg"; milli: number }> = {
  ml: { unit: "L", milli: 1 },
  l: { unit: "L", milli: 1000 },
  liter: { unit: "L", milli: 1000 },
  litre: { unit: "L", milli: 1000 },
  ltr: { unit: "L", milli: 1000 },
  g: { unit: "kg", milli: 1 },
  gm: { unit: "kg", milli: 1 },
  kg: { unit: "kg", milli: 1000 },
};

/**
 * What a case label adds up to: "5 liter (4x5 liter case)" → 20 L, "24 x 500 g (12 kg)" → 12 kg.
 * Null when the label has no "N x size" part (a single cane, bucket or barrel).
 */
export function caseTotal(label: string): { qty: number; unit: "L" | "kg"; count: number; each: string; eachQty: number } | null {
  const m = /(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(ml|liter|litre|ltr|l|kg|gm|g)\b/i.exec(label);
  if (!m) return null;
  const u = UNIT_MILLI[m[3]!.toLowerCase()];
  if (!u) return null;
  const count = Number(m[1]);
  return { qty: Math.round(count * Number(m[2]) * u.milli) / 1000, unit: u.unit, count, each: `${m[2]} ${m[3]}`, eachQty: (Number(m[2]) * u.milli) / 1000 };
}


export interface PackingPart {
  key: string;
  /** Shown in the working: "Empty can 5 L". */
  label: string;
  /** The consumable this is, when it's already in the stock list (ids from the master import). */
  itemId: string | null;
  /** Its name in the stock list — used to find it, or to add it when a weight is first typed. */
  itemName: string;
  /** Gaurav's weight (Sheet1 column E, or as he told us), used until one is set in the app; null = not known. */
  sheetGrams: number | null;
  /** Where sheetGrams comes from, shown in the working. */
  sheetFrom: string;
}

const part = (key: string, label: string, itemName: string, sheetGrams: number | null, itemId: string | null = null, sheetFrom = "Sheet1"): PackingPart => ({
  key,
  label,
  itemId,
  itemName,
  sheetGrams,
  sheetFrom,
});

/** Every packing part a pack can use. Sheet1 names and weights as Gaurav wrote them. */
export const PACKING_PARTS: readonly PackingPart[] = [
  part("cap", "Cap (beri cap)", "beri cap", 4, "cons-beri-cap"),
  part("wad", "Wad", "wad", 0.42, "cons-wad", "Gaurav, 8 Dec"),
  part("can-500ml", "Empty can 500 ml", "empty cane 500 ml", 50, "cons-empty-cane-500-ml"),
  part("can-800ml", "Empty can 800 ml", "empty cane 800 ml", null),
  part("can-900ml", "Empty can 900 ml", "empty cane 900 ml", null),
  part("can-1l", "Empty can 1 L", "empty cane 1 liter", 70, "cons-empty-cane-1-liter"),
  // The client: 2 L, 2.5 L and 3 L packs use the same can.
  part("can-3l", "Empty can 3 L (also 2 L / 2.5 L)", "empty cane 3 liter", 200, "cons-empty-cane-3-liter"),
  part("can-3.5l", "Empty can 3.5 L", "empty cane 3.5 liter", null),
  part("can-4l", "Empty can 4 L", "empty cane 4 liter", null),
  part("can-4.5l", "Empty can 4.5 L", "empty cane 4.5 liter", null),
  part("can-5l", "Empty can 5 L", "empty cane 5 liter", 250, "cons-empty-cane-5-liter"),
  part("cane-26l", "Empty cane 26 L", "empty cane 26 liter", 960, "cons-empty-cane-26-liter"),
  part("cane-50l", "Empty cane 50 L", "empty cane 50 liter", 2360, "cons-empty-cane-50-liter"),
  part("bucket-6l", "Empty bucket 6 L", "empty bucket 6 liter", 380, "cons-empty-bucket-6-liter"),
  part("bucket-7.5l", "Empty bucket 7.5 L", "empty bucket 7.5 liter", 440, "cons-empty-bucket-7-5-liter"),
  part("bucket-10l", "Empty bucket 10 L / 10 kg", "empty bucket 10 liter", 530, "cons-empty-bucket-10-liter"),
  part("bucket-15l", "Empty bucket 15 L", "empty bucket 15 liter", null),
  part("bucket-18kg", "Empty bucket 18 kg", "empty bucket 18 kg", 920, "cons-empty-bucket-18-kg", "Gaurav, 11 Dec"),
  part("bucket-20l", "Empty bucket 20 L", "empty bucket 20 liter", 920, "cons-empty-bucket-20-liter"),
  part("barrel-210l", "Empty plastic barrel 210 L", "empty plastic barrel 210 liter", 7925, "cons-empty-plastic-barrel-210-liter"),
  part("jar-500g", "Grease jar 500 g", "grease jar 500 g", 27, "cons-grease-jar-500-g", "Gaurav, 11 Dec"),
  part("jar-1kg", "Grease jar 1 kg", "grease jar 1 kg", 50, "cons-grease-jar-1-kg", "Gaurav, 11 Dec"),
  part("jar-2kg", "Grease jar 2 kg", "grease jar 2 kg", 117, "cons-grease-jar-2-kg", "Gaurav, 11 Dec"),
  part("jar-3kg", "Grease jar 3 kg", "grease jar 3 kg", 163, "cons-grease-jar-3-kg", "Gaurav, 11 Dec"),
  part("jar-5kg", "Grease jar 5 kg", "grease jar 5 kg", 223, "cons-grease-jar-5-kg", "Gaurav, 11 Dec"),
  // Gaurav, 8 Dec: the drum weighs 18 kg whether it holds 170 or 180 kg (170 kg → 188 kg gross).
  part("drum-170kg", "Grease drum 170 kg", "grease drum 170 kg", 18_000, null, "Gaurav, 8 Dec"),
  part("drum-180kg", "Grease drum 180 kg", "grease drum 180 kg", 18_000, null, "Gaurav, 8 Dec"),
  // The 205 kg drum (rubber process oil): master column Q says 18 kg.
  part("drum-205kg", "Drum 205 kg", "drum 205 kg", 18_000, null, "the master"),
  part("carton-20x1l", "Carton 20 × 1 L / 900 ml", "empty carton 20x1 liter / 900 ml", 880, "cons-empty-carton-20x1-liter-900-ml"),
  part("carton-20x800ml", "Carton 20 × 800 ml", "empty carton 20x800 ml", null),
  part("carton-4x3l", "Carton 4 × 3 L / 3.5 L / 2.5 L", "empty carton 4x3 liter/3.5 liter/ 2.5 liter", 590, "cons-empty-carton-4x3-liter-3-5-liter-2-5-liter"),
  part("carton-4x4l", "Carton 4 × 4 L", "empty carton 4x4 liter", null),
  part("carton-4x4.5l", "Carton 4 × 4.5 L", "empty carton 4x4.5 liter", null),
  part("carton-4x5l", "Carton 4 × 5 L", "empty carton 4x5 liter", 700, "cons-empty-carton-4x5-liter"),
  part("carton-2x6l", "Carton 2 × 6 L bucket", "empty carton 2x6 liter", null),
  part("carton-2x7.5l", "Carton 2 × 7.5 L bucket", "empty carton 2x7.5 liter", null),
  part("carton-35x500ml", "Carton 35 × 500 ml / 6 × 2 kg / 24 × 500 g", "empty carton 35x500 ml / 6x2 kg/ 24x500 gm", 640, "cons-empty-carton-35x500-ml-6x2-kg-24x500-gm"),
  part("carton-12x1kg", "Carton 12 × 1 kg", "empty carton 12x1 kg", 630, "cons-empty-carton-12x1-kg"),
  part("carton-4x3kg", "Carton 4 × 3 kg", "empty carton 4x3 kg", 740, "cons-empty-carton-4x3-kg"),
  part("carton-4x5kg", "Carton 4 × 5 kg", "empty carton 4x5 kg", 910, "cons-empty-carton-4x5-kg"),
  part("starter-20x800ml", "Starter-oil carton 20 × 800 / 900 ml", "empty carton for starter oil 20x800ml/900ml", 380, "cons-empty-carton-for-starter-oil-20x800ml-900ml"),
  part("starter-20x1l", "Starter-oil carton 20 × 1 L", "empty carton for starter oil 20x1 liter", 330, "cons-empty-carton-for-starter-oil-20x1-liter"),
  part("starter-4x3.5l", "Starter-oil carton 4 × 3.5 L", "empty carton for starter oil 4x3.5 liter", null, "cons-empty-carton-for-starter-oil-4x3-5-liter"),
  part("starter-4x4l", "Starter-oil carton 4 × 4 L", "empty carton for starter oil 4x4 liter", null, "cons-empty-carton-for-starter-oil-4x4-liter"),
  part("starter-4x4.5l", "Starter-oil carton 4 × 4.5 L", "empty carton for starter oil 4x4.5 liter", null, "cons-empty-carton-for-starter-oil-4x4-5-liter"),
  part("starter-4x5l", "Starter-oil carton 4 × 5 L", "empty carton for starter oil 4x5 liter", null, "cons-empty-carton-for-starter-oil-4x5-liter"),
];

const PART = new Map(PACKING_PARTS.map((p) => [p.key, p]));

/** What a pack needs from the product. */
export interface WeightProduct {
  sku: string;
  name: string;
  grade: string;
  packLabel: string;
  /** Total in one pack, in baseUnit. */
  packQty: number;
  baseUnit: "L" | "kg" | "piece";
  densityKgPerL: number | null;
  /** Gaurav's recipe ("code/percent") — gives the density when the product has none. */
  recipe?: readonly string[];
}

/** What a pack needs from the stock list: consumables (packing) and recipe materials (density). */
export interface WeightItem {
  id: string;
  kind: string;
  name: string;
  emptyWeightGrams: number | null;
  code?: string | null;
  aliases?: readonly string[];
  densityKgPerL?: number | null;
}

const lower = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The stock item a packing part is: by its import id, else by name. */
export function partItem<T extends WeightItem>(p: PackingPart, items: readonly T[]): T | null {
  return (
    (p.itemId ? items.find((i) => i.id === p.itemId) : undefined) ??
    items.find((i) => i.kind === "consumable" && lower(i.name) === lower(p.itemName)) ??
    null
  );
}

export type WeightSource = "app" | "sheet" | "missing";

/** A packing part's empty weight in grams, and where it came from (missing = 0 for now). */
export function partWeight(p: PackingPart, items: readonly WeightItem[]): { grams: number; source: WeightSource } {
  const item = partItem(p, items);
  if (item && item.emptyWeightGrams !== null && item.emptyWeightGrams !== undefined) return { grams: item.emptyWeightGrams, source: "app" };
  if (p.sheetGrams !== null) return { grams: p.sheetGrams, source: "sheet" };
  return { grams: 0, source: "missing" };
}

const codeKey = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/**
 * Density from the recipe, for an oil with none of its own: the materials' densities, weighted
 * by their percentages (by volume, as production uses them). Only when the percentages add up to
 * 100% and every one of those materials has a density. e.g. 2T = nh 100% → 0.825.
 */
export function recipeDensity(recipe: readonly string[], items: readonly WeightItem[]): { densityKgPerL: number; text: string } | null {
  const used = parseRecipe(recipe).filter((i) => i.percentBp !== null && i.percentBp > 0);
  if (!used.length || used.reduce((s, i) => s + i.percentBp!, 0) !== 10_000) return null;
  const materials = items.filter((i) => i.kind !== "product_pool");
  const find = (code: string) => {
    const c = codeKey(code);
    return (
      materials.find((i) => i.code && codeKey(i.code) === c) ??
      materials.find((i) => (i.aliases ?? []).some((a) => codeKey(a) === c)) ??
      materials.find((i) => codeKey(i.name) === c) ??
      null
    );
  };
  let density = 0;
  const parts: string[] = [];
  for (const ing of used) {
    const d = find(ing.code)?.densityKgPerL;
    if (!d) return null;
    density += (d * ing.percentBp!) / 10_000;
    parts.push(`${ing.code} ${ing.percentBp! / 100}% (${d})`);
  }
  return { densityKgPerL: Math.round(density * 10_000) / 10_000, text: parts.join(" + ") };
}

/**
 * Starter oil has its own cartons (Sheet1). In the master it's Electrical insulating oil
 * ("submersible motor starter oil"); anything named starter oil counts too.
 */
export const usesStarterCartons = (p: { name: string; grade: string }) => /starter|electrical insulating/i.test(`${p.name} ${p.grade}`);

const near = (a: number, b: number) => Math.abs(a - b) < 0.0005;
const pick = (size: number, table: readonly [number, string][]) => table.find(([s]) => near(s, size))?.[1] ?? null;

const OIL_CANS: readonly [number, string][] = [
  [0.5, "can-500ml"],
  [0.8, "can-800ml"],
  [0.9, "can-900ml"],
  [1, "can-1l"],
  [2, "can-3l"],
  [2.5, "can-3l"],
  [3, "can-3l"],
  [3.5, "can-3.5l"],
  [4, "can-4l"],
  [4.5, "can-4.5l"],
  [5, "can-5l"],
];
const OIL_BUCKETS: readonly [number, string][] = [
  [6, "bucket-6l"],
  [7.5, "bucket-7.5l"],
  [10, "bucket-10l"],
  [15, "bucket-15l"],
  [20, "bucket-20l"],
];
const GREASE_JARS: readonly [number, string][] = [
  [0.5, "jar-500g"],
  [1, "jar-1kg"],
  [2, "jar-2kg"],
  [3, "jar-3kg"],
  [5, "jar-5kg"],
];
const GREASE_SINGLE: readonly [number, string][] = [
  [10, "bucket-10l"],
  [18, "bucket-18kg"],
  [170, "drum-170kg"],
  [180, "drum-180kg"],
  [205, "drum-205kg"],
];

function oilCarton(count: number, each: number, starter: boolean): string | null {
  const is = (n: number, s: number) => count === n && near(each, s);
  if (starter) {
    if (is(20, 0.8) || is(20, 0.9)) return "starter-20x800ml";
    if (is(20, 1)) return "starter-20x1l";
    if (is(4, 3.5)) return "starter-4x3.5l";
    if (is(4, 4)) return "starter-4x4l";
    if (is(4, 4.5)) return "starter-4x4.5l";
    if (is(4, 5)) return "starter-4x5l";
  }
  if (is(20, 1) || is(20, 0.9)) return "carton-20x1l";
  if (is(20, 0.8)) return "carton-20x800ml";
  if (is(4, 2.5) || is(4, 3) || is(4, 3.5)) return "carton-4x3l";
  if (is(4, 4)) return "carton-4x4l";
  if (is(4, 4.5)) return "carton-4x4.5l";
  if (is(4, 5)) return "carton-4x5l";
  if (is(35, 0.5)) return "carton-35x500ml";
  if (is(2, 6)) return "carton-2x6l";
  if (is(2, 7.5)) return "carton-2x7.5l";
  return null;
}

function greaseCarton(count: number, each: number): string | null {
  const is = (n: number, s: number) => count === n && near(each, s);
  if (is(24, 0.5) || is(6, 2)) return "carton-35x500ml";
  if (is(12, 1)) return "carton-12x1kg";
  if (is(4, 3)) return "carton-4x3kg";
  if (is(4, 5)) return "carton-4x5kg";
  return null;
}

/** Which packing parts one pack uses, and how many — or why it can't be told from the label. */
export function packingFor(p: WeightProduct): { parts: { key: string; count: number }[]; problem: string | null } {
  const parts: { key: string; count: number }[] = [];
  const add = (key: string | null, count: number) => {
    if (key) parts.push({ key, count });
  };
  const c = caseTotal(p.packLabel);
  if (p.baseUnit === "L") {
    if (c && c.unit === "L") {
      const can = pick(c.eachQty, OIL_CANS);
      const bucket = can ? null : pick(c.eachQty, OIL_BUCKETS);
      if (!can && !bucket) return { parts: [], problem: `No can or bucket is known for ${c.each}.` };
      add(can ?? bucket, c.count);
      // Cans have a cap and a wad; buckets have their lid (taken as part of the bucket).
      if (can) {
        add("cap", c.count);
        add("wad", c.count);
      }
      const carton = oilCarton(c.count, c.eachQty, usesStarterCartons(p));
      if (!carton) return { parts, problem: `No carton is known for ${c.count} × ${c.each}.` };
      add(carton, 1);
      return { parts, problem: null };
    }
    const label = p.packLabel.toLowerCase();
    if (/barrel|drum/.test(label) || near(p.packQty, 210)) {
      add("barrel-210l", 1);
      return { parts, problem: near(p.packQty, 210) ? null : `Only a 210 L barrel is known, not ${p.packQty} L.` };
    }
    if (/bucket/.test(label)) {
      const bucket = pick(p.packQty, OIL_BUCKETS);
      if (!bucket) return { parts, problem: `No bucket is known for ${p.packQty} L.` };
      add(bucket, 1);
      return { parts, problem: null };
    }
    // Gaurav, 8 Dec: the 26 L and 50 L canes carry no cap or wad — just the oil and the cane.
    if (near(p.packQty, 26) || near(p.packQty, 50)) {
      add(near(p.packQty, 26) ? "cane-26l" : "cane-50l", 1);
      return { parts, problem: null };
    }
    const can = pick(p.packQty, OIL_CANS);
    if (!can) return { parts, problem: `No can or cane is known for ${p.packQty} L.` };
    add(can, 1);
    add("cap", 1);
    add("wad", 1);
    return { parts, problem: null };
  }
  if (p.baseUnit === "kg") {
    if (c && c.unit === "kg") {
      const jar = pick(c.eachQty, GREASE_JARS);
      if (!jar) return { parts: [], problem: `No grease jar is known for ${c.each}.` };
      add(jar, c.count);
      const carton = greaseCarton(c.count, c.eachQty);
      if (!carton) return { parts, problem: `No carton is known for ${c.count} × ${c.each}.` };
      add(carton, 1);
      return { parts, problem: null };
    }
    const single = pick(p.packQty, GREASE_SINGLE);
    if (!single) return { parts, problem: `No bucket or drum is known for ${p.packQty} kg.` };
    add(single, 1);
    return { parts, problem: null };
  }
  return { parts, problem: "Sold by the piece — no weight worked out." };
}

export interface WeightLine {
  key: string;
  label: string;
  count: number;
  eachGrams: number;
  totalGrams: number;
  source: WeightSource;
  /** Where a "sheet" weight comes from: "Sheet1", "Gaurav, 8 Dec"… */
  from: string;
}

export interface GrossWeight {
  /** The oil or grease itself, in grams (0 while an oil has no density). */
  netGrams: number;
  /** "20 L × 0.88 kg/L", "17.5 L × 0.825 kg/L (from the recipe…)" or "from the master". */
  netText: string;
  noDensity: boolean;
  lines: WeightLine[];
  packingGrams: number;
  grossGrams: number;
  /** Grease (not drums): the pack size, i.e. the filled jars or bucket (grease + container), in grams. */
  greaseFilledGrams: number | null;
  /** Anything that makes the gross weight less than complete: no density, weights still 0, unknown packing. */
  warnings: string[];
  /** Worth knowing but doesn't change the gross weight (e.g. the master's column R differs from the worked-out grease). */
  notes: string[];
  /** An oil with no density of its own: the one worked out from its recipe, if it could be. */
  recipeDensity: { densityKgPerL: number; text: string } | null;
}

/** Gross weight of one pack, with every step of how it was worked out. */
export function grossWeight(p: WeightProduct, items: readonly WeightItem[]): GrossWeight {
  const warnings: string[] = [];
  const notes: string[] = [];
  const c = caseTotal(p.packLabel);
  if (c && c.unit === p.baseUnit && !near(c.qty, p.packQty)) {
    warnings.push(`The label adds up to ${trim(c.qty)} ${c.unit}, but the pack size is ${trim(p.packQty)} ${p.baseUnit}.`);
  }
  const plan = packingFor(p);
  if (plan.problem) warnings.push(plan.problem);
  const lines: WeightLine[] = plan.parts.map(({ key, count }) => {
    const part = PART.get(key)!;
    const w = partWeight(part, items);
    return { key, label: part.label, count, eachGrams: w.grams, totalGrams: round2(count * w.grams), source: w.source, from: part.sheetFrom };
  });
  const packingGrams = round2(lines.reduce((s, l) => s + l.totalGrams, 0));
  const missing = lines.filter((l) => l.source === "missing").map((l) => l.label);

  // Grease, not a drum (Gaurav, 8 + 11 Dec): the pack size is the filled jars or bucket.
  const drum = plan.parts.some((x) => x.key.startsWith("drum-"));
  if (p.baseUnit === "kg" && !drum) {
    const filled = Math.round(p.packQty * 1000);
    const containers = lines.filter((l) => !l.key.startsWith("carton-"));
    const containerGrams = round2(containers.reduce((s, l) => s + l.totalGrams, 0));
    const netGrams = Math.max(0, round2(filled - containerGrams));
    const what = containers.map((l) => `${l.count} empty ${l.count > 1 ? "jars" : l.label.replace(/^Empty /, "").toLowerCase()}`).join(" + ");
    const netText = containers.length ? `${trim(p.packQty)} kg filled − ${what} (${formatGrams(containerGrams)})` : `${trim(p.packQty)} kg`;
    if (missing.length) warnings.push(`Not known yet, counted as 0: ${missing.join(", ")}.`);
    const masterNet = GREASE_NET_KG[p.sku];
    if (masterNet !== undefined && !missing.length && Math.abs(masterNet * 1000 - netGrams) >= 5) {
      notes.push(`The master (column R) says ${trim(masterNet)} kg of grease; the empty weights give ${formatKg(netGrams)}.`);
    }
    return { netGrams, netText, noDensity: false, lines, packingGrams, grossGrams: round2(filled + packingGrams - containerGrams), greaseFilledGrams: filled, warnings, notes, recipeDensity: null };
  }

  let netGrams = 0;
  let netText = "";
  let noDensity = false;
  let fromRecipe: { densityKgPerL: number; text: string } | null = null;
  if (p.baseUnit === "L") {
    fromRecipe = p.densityKgPerL ? null : recipeDensity(p.recipe ?? [], items);
    const density = p.densityKgPerL ?? fromRecipe?.densityKgPerL ?? null;
    if (density) {
      netGrams = Math.round(p.packQty * density * 1000);
      netText = `${trim(p.packQty)} L × ${density} kg/L${fromRecipe ? ` (from the recipe: ${fromRecipe.text})` : ""}`;
    } else {
      noDensity = true;
      netText = `${trim(p.packQty)} L × no density yet`;
      warnings.push("No density yet, so the oil counts as 0 kg.");
    }
  } else if (p.baseUnit === "kg") {
    netGrams = Math.round(p.packQty * 1000);
    netText = `${trim(p.packQty)} kg`;
  }
  if (missing.length) warnings.push(`Not known yet, counted as 0: ${missing.join(", ")}.`);
  return { netGrams, netText, noDensity, lines, packingGrams, grossGrams: round2(netGrams + packingGrams), greaseFilledGrams: null, warnings, notes, recipeDensity: fromRecipe };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Packing parts in use whose weight isn't known yet, with the packs that need them. */
export function missingPackingWeights(products: readonly WeightProduct[], items: readonly WeightItem[]): { part: PackingPart; packs: string[] }[] {
  const uses = new Map<string, Set<string>>();
  for (const p of products) {
    for (const { key } of packingFor(p).parts) {
      const set = uses.get(key) ?? new Set<string>();
      set.add(p.packLabel);
      uses.set(key, set);
    }
  }
  return PACKING_PARTS.filter((p) => uses.has(p.key) && partWeight(p, items).source === "missing").map((p) => ({ part: p, packs: [...uses.get(p.key)!].sort() }));
}

const trim = (n: number) => String(Math.round(n * 1000) / 1000);

/** "19.316 kg" — up to 3 decimals, no trailing zeros. */
export function formatKg(grams: number): string {
  return `${(Math.round(grams) / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg`;
}

/** "250 g" / "7.9 kg" for one packing part. */
export function formatGrams(grams: number): string {
  return grams >= 1000 ? formatKg(grams) : `${Math.round(grams * 100) / 100} g`;
}
