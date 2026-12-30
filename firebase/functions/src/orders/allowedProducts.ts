import * as admin from "firebase-admin";
import {HttpsError} from "firebase-functions/v2/https";

/**
 * What a distributor may order (Sharnya, 30 Dec 2026). The distributor type (segment) limits
 * it: Automotive or Industrial get products tagged with their type or "Both", and Combined
 * gets everything. If products are allotted to the distributor, only those can be ordered.
 * With no type (older accounts) and nothing allotted, everything can be ordered. Prices of
 * every product stay visible in the rate list; this only limits ordering.
 */
export interface Allowance {
  distributorName: string;
  segment: "Automotive" | "Industrial" | "Combined" | null;
  /** Allotted productKeys, or null when nothing is allotted (no limit beyond the type). */
  keys: Set<string> | null;
}

const asSegment = (x: unknown): Allowance["segment"] =>
  x === "Automotive" || x === "Industrial" || x === "Combined" ? x : null;

export function allowanceOf(d: FirebaseFirestore.DocumentData | undefined): Allowance {
  const allotted = Array.isArray(d?.assignedProducts) ?
    (d?.assignedProducts as unknown[])
      .map((a) => (a && typeof a === "object" ? String((a as {productId?: unknown}).productId ?? "") : ""))
      .filter(Boolean) :
    [];
  return {
    distributorName: String(d?.name ?? ""),
    segment: asSegment(d?.distributorType),
    keys: allotted.length ? new Set(allotted) : null,
  };
}

export async function allowanceFor(db: admin.firestore.Firestore, distributorId: string): Promise<Allowance> {
  const snap = await db.collection("distributors").doc(distributorId).get();
  return allowanceOf(snap.data());
}

/** A product's own tag is Automotive, Industrial or Both; an untagged product is open to all. */
export function mayOrder(a: Allowance, p: {segment?: unknown; productKey?: unknown}): boolean {
  const tag = typeof p.segment === "string" ? p.segment : "";
  const typeOk = !a.segment || a.segment === "Combined" || !tag || tag === "Both" || tag === a.segment;
  if (!typeOk) return false;
  return a.keys === null || a.keys.has(String(p.productKey ?? ""));
}

/** The type and productKey of each SKU, straight from the product master. */
export async function productTags(db: admin.firestore.Firestore, skus: string[]): Promise<Map<string, {segment: string; productKey: string; name: string}>> {
  const unique = [...new Set(skus)].filter(Boolean);
  const out = new Map<string, {segment: string; productKey: string; name: string}>();
  if (!unique.length) return out;
  const snaps = await db.getAll(...unique.map((s) => db.collection("products").doc(s)));
  for (const s of snaps) {
    if (!s.exists) continue;
    const name = [s.get("product") ?? s.get("name"), s.get("grade"), s.get("packLabel")].filter((x) => typeof x === "string" && x.trim()).join(" ");
    out.set(s.id, {segment: String(s.get("segment") ?? ""), productKey: String(s.get("productKey") ?? ""), name: name || s.id});
  }
  return out;
}

/** The SKUs the distributor can't order (empty when all are fine). */
export async function notAllowed(db: admin.firestore.Firestore, a: Allowance, skus: string[]): Promise<{sku: string; name: string}[]> {
  const tags = await productTags(db, skus);
  return skus.filter((s) => {
    const t = tags.get(s);
    return t ? !mayOrder(a, t) : false; // A missing product is reported by the pricing step.
  }).map((s) => ({sku: s, name: tags.get(s)?.name ?? s}));
}

/** Refuses the order when any line is outside what the distributor may order. */
export async function requireAllowed(db: admin.firestore.Firestore, distributorId: string, skus: string[]): Promise<void> {
  const a = await allowanceFor(db, distributorId);
  const bad = await notAllowed(db, a, skus);
  if (!bad.length) return;
  const who = a.distributorName || "This distributor";
  const names = bad.slice(0, 3).map((b) => b.name).join(", ") + (bad.length > 3 ? ` and ${bad.length - 3} more` : "");
  throw new HttpsError("failed-precondition", `${who} can't order ${names}. Ask the office to add ${bad.length === 1 ? "it" : "them"} to their products.`, {code: "NOT_ALLOWED", skus: bad.map((b) => b.sku)});
}
