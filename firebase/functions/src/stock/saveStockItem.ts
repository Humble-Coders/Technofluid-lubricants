import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
import {bad, BASE_UNITS, isMixKind, ITEMS, STOCK_MODES, type BaseUnit, type StockMode} from "./stockModel";

/**
 * Add, edit, delete or restore a RAW MATERIAL, CONSUMABLE, PREMIX or BLEND stock item
 * (decision #21). Admin or Stock & Production. Product stock pools come from
 * the products themselves (ensureProductPools) and can't be edited here.
 *
 *  - `code` (raw materials): the short name recipes use, e.g. "w150" — unique.
 *  - Names are unique within a kind, so a journal line can't pick the wrong one.
 *  - The unit can't change once the item has stock history.
 *  - An item imported without a unit (Gaurav's sheet gives none for a few) keeps
 *    none until an Admin sets it (Sharnya, 23 Oct 2026); no stock is recorded for
 *    it meanwhile. New items always need a unit.
 *  - Delete is soft and only when nothing is on hand (count it to 0 first).
 *  - Premixes / blends: `stockMode` "stocked" (kept in stock, the default — Gaurav, 13 Dec 2026)
 *    or "breakDown" (mixed on the spot); only an Admin changes it. Their recipe is changed
 *    through requestRecipeChange, never here.
 *  - Consumables: `emptyWeightGrams` (gross weight of packs, client 6 Dec 2026) — left as it is
 *    when not sent, cleared with null.
 *  - Premixes, blends and product stock: `measuredDensityKgPerL` — the actual density measured
 *    after a batch (Gaurav, 14 Dec 2026); it wins over the calculated and the given density.
 *    Left as it is when not sent, cleared with null.
 *  - Every item: `printName` — the name printed on bills, invoices and reports, chosen from its
 *    name, recipe code and other names (Gaurav, 16 Dec 2026). null = its name. Product stock
 *    also keeps `otherNames` (names for the product, NOT recipe codes like `aliases`).
 *  - Raw materials and packing (consumables): `costPaise` — the cost price per base unit
 *    (₹ per L / kg / piece, before GST) typed in by an Admin (Sharnya, 16 Dec 2026). Admin
 *    only, and kept apart in stockCosts/{itemId} (Admin-only reads) so Stock & Production
 *    never sees it; every change is logged in stockCosts/{itemId}/changes. null clears it
 *    (the first price ever typed is kept as firstCostPaise: the running average starts there).
 */

const lowerSet = (xs: unknown[]) => new Set(xs.filter((x): x is string => typeof x === "string").map((x) => x.trim().toLowerCase()));

/** A print name from the request: undefined = not sent; null = the item's own name. Must be one of `allowed`. */
function printNameOf(value: unknown, allowed: unknown[]): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === "string" && !value.trim())) return null;
  if (typeof value !== "string" || value.length > 120) bad("Print name must be one of the item's names.");
  const v = (value as string).replace(/\s+/g, " ").trim();
  if (!lowerSet(allowed).has(v.toLowerCase())) bad(`"${v}" isn't one of this item's names. Add it as another name first.`);
  return v;
}

/** A measured density from the request: undefined = not sent, null = clear it. */
function measuredDensity(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0.3 || value > 3) {
    bad("Measured density must be between 0.3 and 3 kg per litre.");
  }
  return Math.round((value as number) * 10_000) / 10_000;
}

const KINDS = ["raw_material", "consumable", "premix", "blend"] as const;
const KIND_WORD: Record<string, string> = {raw_material: "raw material", consumable: "consumable", premix: "premix", blend: "blend"};

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim()) bad(`${label} is required.`);
  const t = value.replace(/\s+/g, " ").trim();
  if (t.length > max) bad(`${label} must be ${max} characters or fewer.`);
  return t;
}

export const saveStockItem = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "stock", "costs");
  const data = request.data ?? {};
  // A cost price alone needs "See and set cost prices"; everything else "Record stock in & out".
  const costOnly = Object.keys(data).every((k) => ["itemId", "costPaise"].includes(k)) && data.costPaise !== undefined;
  if (!caller.rights.has(costOnly ? "costs" : "stock")) {
    throw new HttpsError("permission-denied", costOnly ? "Only someone allowed to set cost prices can change them." : "You don't have permission to do this.");
  }
  const itemId = typeof data.itemId === "string" && data.itemId.trim() ? data.itemId.trim() : null;

  const db = admin.firestore();
  const now = FieldValue.serverTimestamp();
  const by = {uid: caller.uid, name: caller.name};

  return db.runTransaction(async (tx) => {
    const ref = itemId ? db.collection(ITEMS).doc(itemId) : db.collection(ITEMS).doc();
    const existingSnap = itemId ? await tx.get(ref) : null;
    const existing = existingSnap?.data();
    if (itemId && (!existingSnap?.exists || !existing)) {
      throw new HttpsError("not-found", "That stock item doesn't exist.");
    }
    if (existing && existing.kind === "product_pool") {
      // The one thing set here on a product's stock: the codes recipes use for it — a
      // product that's also used in blending (e.g. TOY: sold as it is AND a base oil),
      // so selling and blending share one stock (client, 30 Nov 2026).
      // Its other names and print name (16 Dec 2026): one per product, shared by its packs.
      if (Object.keys(data).every((k) => ["itemId", "otherNames", "printName"].includes(k)) && (data.otherNames !== undefined || data.printName !== undefined)) {
        let otherNames: string[] = Array.isArray(existing.otherNames) ? existing.otherNames : [];
        if (data.otherNames !== undefined) {
          if (!Array.isArray(data.otherNames)) bad("Other names must be a list.");
          otherNames = [...new Set((data.otherNames as unknown[]).filter((a): a is string => typeof a === "string").map((a) => a.replace(/\s+/g, " ").trim()).filter(Boolean))];
          if (otherNames.length > 20 || otherNames.some((a) => a.length > 120)) bad("At most 20 other names of up to 120 characters.");
        }
        const printName = printNameOf(data.printName, [existing.name, ...otherNames]);
        const keepPrint = typeof existing.printName === "string" && lowerSet([existing.name, ...otherNames]).has(existing.printName.toLowerCase()) ? existing.printName : null;
        tx.update(ref, {otherNames, printName: printName === undefined ? keepPrint : printName, updatedAt: now, updatedBy: by});
        return {itemId: ref.id};
      }
      // Its measured density (Gaurav, 14 Dec 2026): one per product, shared by its packs.
      if (Object.keys(data).every((k) => ["itemId", "measuredDensityKgPerL"].includes(k)) && data.measuredDensityKgPerL !== undefined) {
        tx.update(ref, {
          measuredDensityKgPerL: measuredDensity(data.measuredDensityKgPerL),
          measuredDensityAt: now,
          measuredDensityBy: by,
          updatedAt: now,
          updatedBy: by,
        });
        return {itemId: ref.id};
      }
      if (Object.keys(data).every((k) => ["itemId", "aliases", "recipeUse"].includes(k)) && Array.isArray(data.aliases)) {
        const aliases = [...new Set((data.aliases as unknown[]).filter((a): a is string => typeof a === "string").map((a) => a.replace(/\s+/g, " ").trim()).filter(Boolean))];
        if (aliases.length > 20 || aliases.some((a) => a.length > 60)) bad("At most 20 codes of up to 60 characters.");
        const use = data.recipeUse === "sold" || data.recipeUse === "both" ? data.recipeUse : null;
        tx.update(ref, {aliases, recipeUse: aliases.length ? use : null, updatedAt: now, updatedBy: by});
        return {itemId: ref.id};
      }
      bad("Product stock pools come from the products. Edit the product instead.");
    }
    // The cost price only (Admin): stockCosts/{itemId}, with a log of every change.
    if (existing && Object.keys(data).every((k) => ["itemId", "costPaise"].includes(k)) && data.costPaise !== undefined) {
      if (existing.kind !== "raw_material" && existing.kind !== "consumable") {
        bad("Cost prices are for raw materials and packing items.");
      }
      const c = data.costPaise;
      if (c !== null && (typeof c !== "number" || !Number.isInteger(c) || c < 0 || c > 10_000_000_000)) {
        bad("Cost price must be a whole number of paise, 0 or more.");
      }
      const costRef = db.collection("stockCosts").doc(ref.id);
      const before = (await tx.get(costRef)).data();
      const prev = typeof before?.costPaise === "number" ? before.costPaise : null;
      if (prev === c) return {itemId: ref.id};
      // firstCostPaise: the first price ever typed — the running average starts from it, valuing
      // the stock that was already in hand before any purchase (Gaurav, 16 Dec 2026).
      const first = typeof before?.firstCostPaise === "number" ? before.firstCostPaise : c;
      tx.set(costRef, {costPaise: c, firstCostPaise: first, itemName: existing.name, baseUnit: existing.baseUnit ?? null, updatedAt: now, updatedBy: by});
      tx.create(costRef.collection("changes").doc(), {costPaise: c, previousPaise: prev, at: now, by});
      return {itemId: ref.id};
    }

    const hasHistory = Boolean(existing?.lastMovementAt) || (existing?.onHandMilli ?? 0) !== 0;

    // Delete / restore only.
    if (existing && typeof data.deleted === "boolean" && Object.keys(data).every((k) => ["itemId", "deleted"].includes(k))) {
      if (data.deleted && (existing.onHandMilli ?? 0) !== 0) {
        bad(`${existing.name} still has stock. Correct the count to 0 before deleting it.`);
      }
      if (existing.deleted !== data.deleted) {
        tx.update(ref, {deleted: data.deleted, updatedAt: now, updatedBy: by});
      }
      return {itemId: ref.id};
    }

    const kind = existing ? existing.kind : data.kind;
    if (!(KINDS as readonly string[]).includes(kind)) bad("Kind must be raw material, consumable, premix or blend.");
    const name = text(data.name, "Name", 80);
    const unitless = Boolean(existing) && !(BASE_UNITS as readonly string[]).includes(existing?.baseUnit);
    let baseUnit: BaseUnit | null;
    if (unitless && (data.baseUnit === null || data.baseUnit === undefined)) {
      baseUnit = null; // still not set
    } else {
      if (!(BASE_UNITS as readonly string[]).includes(data.baseUnit)) bad("Unit must be L, kg or piece.");
      baseUnit = data.baseUnit as BaseUnit;
      if (unitless && caller.role !== "admin") bad("Only an Admin can set the unit.");
    }
    if (existing && hasHistory && existing.baseUnit !== baseUnit) {
      bad(`${existing.name} already has stock history in ${existing.baseUnit}. Its unit can't change.`);
    }

    let code: string | null = null;
    if ((kind === "raw_material" || isMixKind(kind)) && data.code !== undefined && data.code !== null && String(data.code).trim()) {
      code = String(data.code).trim().toLowerCase();
      code = code.replace(/\s+/g, " ");
      // As written in Gaurav's recipes: "w150", "ep additive", "sn500(kg)", "va13.7".
      if (!/^[a-z0-9][a-z0-9 .()\-]{0,39}$/.test(code)) {
        bad("Code: letters, digits, spaces, dots, dashes or brackets, up to 40 characters (e.g. w150).");
      }
    }

    let density: number | null = null;
    if (data.densityKgPerL !== undefined && data.densityKgPerL !== null) {
      const d = data.densityKgPerL;
      if (typeof d !== "number" || !Number.isFinite(d) || d < 0.3 || d > 3) bad("Density must be between 0.3 and 3 kg per litre.");
      density = Math.round(d * 10_000) / 10_000;
    }

    const aliases = Array.isArray(data.aliases) ?
      [...new Set(data.aliases.filter((a: unknown) => typeof a === "string" && a.trim()).map((a: string) => a.trim().slice(0, 40)))].slice(0, 20) :
      [];

    // Empty weight of a packing item (cans, caps, wads, cartons…), grams, up to 1 decimal.
    let emptyWeight: {emptyWeightGrams: number | null} | Record<string, never> = {};
    if (data.emptyWeightGrams !== undefined) {
      if (kind !== "consumable") bad("Only packing items (consumables) have an empty weight.");
      const w = data.emptyWeightGrams;
      if (w !== null && (typeof w !== "number" || !Number.isFinite(w) || w < 0 || w > 1_000_000)) {
        bad("Empty weight must be between 0 and 1,000,000 grams.");
      }
      emptyWeight = {emptyWeightGrams: w === null ? null : Math.round(w * 10) / 10};
    }

    // Print name: one of its name, recipe code or other names; dropped when that name goes.
    const names = [name, code, ...aliases];
    let printName = printNameOf(data.printName, names);
    if (printName === undefined) {
      const kept = typeof existing?.printName === "string" ? existing.printName : null;
      printName = kept && lowerSet(names).has(kept.toLowerCase()) ? kept : null;
    }

    let measured: Record<string, unknown> = {};
    const m = measuredDensity(data.measuredDensityKgPerL);
    if (m !== undefined) {
      if (!isMixKind(kind)) bad("Only premixes, blends and products have a measured density.");
      measured = {measuredDensityKgPerL: m, measuredDensityAt: now, measuredDensityBy: by};
    }

    let stockMode: StockMode | null = null;
    if (isMixKind(kind)) {
      const current = (existing?.stockMode as StockMode | undefined) ?? "stocked";
      const asked = data.stockMode ?? current;
      if (!(STOCK_MODES as readonly string[]).includes(asked)) bad("Stock mode must be breakDown or stocked.");
      if (asked !== current && caller.role !== "admin") bad("Only an Admin can change whether it's mixed on the spot or kept in stock.");
      stockMode = asked as StockMode;
    }

    // Uniqueness: name within the kind, code among raw materials (deleted items ignored).
    const sameName = await tx.get(db.collection(ITEMS).where("kind", "==", kind).where("nameLower", "==", name.toLowerCase()));
    if (sameName.docs.some((d) => d.id !== ref.id && d.data().deleted !== true)) bad(`There's already a ${KIND_WORD[kind as string] ?? "stock item"} called ${name}.`);
    if (code) {
      const sameCode = await tx.get(db.collection(ITEMS).where("code", "==", code));
      if (sameCode.docs.some((d) => d.id !== ref.id && d.data().deleted !== true)) bad(`Code "${code}" is already used.`);
    }

    const fields = {
      kind,
      name,
      nameLower: name.toLowerCase(),
      code,
      baseUnit,
      densityKgPerL: density,
      aliases,
      ...(stockMode ? {stockMode} : {}),
      ...emptyWeight,
      ...measured,
      printName,
      updatedAt: now,
      updatedBy: by,
    };
    if (existing) {
      tx.update(ref, fields);
    } else {
      tx.create(ref, {
        ...fields,
        productKey: null,
        ...(isMixKind(kind) ? {recipe: [], recipeAlternates: []} : {}),
        onHandMilli: 0,
        lastMovementAt: null,
        deleted: false,
        createdAt: now,
        createdBy: by,
      });
    }
    return {itemId: ref.id};
  });
});
