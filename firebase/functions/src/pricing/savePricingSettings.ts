import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";

/**
 * The markups that turn a product's cost into its prices (Gaurav & Sharnya, 16 Dec 2026):
 * distributor price = cost + X%, dealer price = distributor price + Y%. Admin only.
 *
 *  - {defaults: {distributorBp, dealerBp}}            — the % every product uses (10% / 20%).
 *  - {productKey, distributorBp, dealerBp}            — one product's own %, all its pack sizes.
 *  - {sku, distributorBp, dealerBp}                   — one pack size's own %.
 *  Basis points (10% → 1000), 0 to 100 000. In an override, null = back to the next level up.
 *
 * Kept in pricingSettings/default (Admin-only reads); every change is logged under changes/.
 * The app only suggests prices from these — applying them goes through editProduct.
 */

const DOC = "pricingSettings/default";

function bp(value: unknown, label: string, allowNull: boolean): number | null {
  if (value === null && allowNull) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000) {
    throw new HttpsError("invalid-argument", `${label} must be between 0% and 1000% (2 decimals at most).`);
  }
  return value;
}

const key = (value: unknown, label: string): string => {
  if (typeof value !== "string" || !value.trim() || value.length > 200) {
    throw new HttpsError("invalid-argument", `Which ${label}?`);
  }
  return value.trim();
};

export const savePricingSettings = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "products");
  const data = request.data ?? {};
  const db = admin.firestore();
  const ref = db.doc(DOC);
  const now = FieldValue.serverTimestamp();
  const by = {uid: caller.uid, name: caller.name};

  return db.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data() ?? {};
    let change: Record<string, unknown>;
    let update: Record<string, unknown>;

    if (data.defaults && typeof data.defaults === "object") {
      const distributorBp = bp(data.defaults.distributorBp, "Distributor %", false);
      const dealerBp = bp(data.defaults.dealerBp, "Dealer %", false);
      update = {distributorBp, dealerBp};
      change = {what: "defaults", distributorBp, dealerBp, before: {distributorBp: current.distributorBp ?? null, dealerBp: current.dealerBp ?? null}};
    } else {
      const isSku = data.sku !== undefined;
      const id = isSku ? key(data.sku, "SKU") : key(data.productKey, "product");
      const field = isSku ? "bySku" : "byProduct";
      const distributorBp = bp(data.distributorBp, "Distributor %", true);
      const dealerBp = bp(data.dealerBp, "Dealer %", true);
      const map = {...((current[field] as Record<string, unknown>) ?? {})};
      const before = map[id] ?? null;
      if (distributorBp === null && dealerBp === null) delete map[id];
      else map[id] = {distributorBp, dealerBp};
      update = {[field]: map};
      change = {what: isSku ? "pack" : "product", id, distributorBp, dealerBp, before};
    }

    tx.set(ref, {
      distributorBp: 1000,
      dealerBp: 2000,
      byProduct: {},
      bySku: {},
      ...current,
      ...update,
      updatedAt: now,
      updatedBy: by,
    });
    tx.create(ref.collection("changes").doc(), {...change, at: now, by});
    return {ok: true};
  });
});
