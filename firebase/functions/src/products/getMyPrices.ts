import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {allowanceFor, mayOrder} from "../orders/allowedProducts";

import {requireRole, type StaffRole} from "../auth/requireRole";
import {loadProducts} from "../sales/createSale";
import {priceSale, type PriceTier} from "../sales/saleModel";

/** Which price lists each login sees (Sharnya, 26 Dec 2026). The stock role sees no prices. */
const TIERS: Partial<Record<StaffRole, PriceTier[]>> = {
  dealer: ["Dealer"],
  distributor: ["Distributor"],
  salesperson: ["Dealer", "Distributor"],
  accounts: ["Dealer", "Distributor"],
  admin: ["Dealer", "Distributor"],
};

/** One pack size's price on one price list (paise, before GST), or null when none is set. */
export interface TierPrice {
  packPricePaise: number;
  listPricePaise: number;
  pricePer: string;
}

export interface MyPriceRow {
  sku: string;
  name: string;
  packLabel: string;
  segment: string;
  baseUnit: string;
  gstPct: number;
  dealer?: TierPrice | null;
  distributor?: TierPrice | null;
  /** Whether the distributor this is for may order it (30 Dec 2026); absent for office logins. */
  canOrder?: boolean;
}

/**
 * The website's Rate list: the office app's prices for every active product, only on the
 * price lists the caller may see (a dealer only Dealer prices, a distributor only
 * Distributor prices). Pack prices are worked out exactly as an order or sale prices them.
 */
export const getMyPrices = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin", "accounts", "salesperson", "distributor", "dealer"]);
  const tiers = TIERS[caller.role] ?? [];
  const db = admin.firestore();

  const listed = await db.collection("products").select("segment").get();
  const segments = new Map(listed.docs.map((d) => [d.id, String(d.get("segment") ?? "")]));
  const products = await loadProducts(db, listed.docs.map((d) => d.id));

  const priceOn = (sku: string, tier: PriceTier): TierPrice | null => {
    const r = priceSale({products, lines: [{sku, packs: 1, discountBp: 0}], tier, sellerStateCode: "06", placeOfSupplyStateCode: "06", freightPaise: 0});
    if (!r.ok) return null;
    const l = r.lines[0];
    return {packPricePaise: l.packPricePaise, listPricePaise: l.listPricePaise, pricePer: l.pricePer};
  };

  // Which products can be ordered: a distributor's own limits; a dealer's distributor's; a
  // salesperson's for the distributor they're ordering for (input distributorId).
  const data = (request.data ?? {}) as Record<string, unknown>;
  let forDistributor: string | null = null;
  if (caller.role === "distributor") forDistributor = caller.uid;
  else if (caller.role === "dealer") {
    const u = await db.collection("users").doc(caller.uid).get();
    forDistributor = typeof u.get("distributorId") === "string" && u.get("distributorId") ? String(u.get("distributorId")) : null;
  } else if (caller.role === "salesperson" && typeof data.distributorId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(data.distributorId)) {
    forDistributor = data.distributorId;
  }
  const allowance = forDistributor ? await allowanceFor(db, forDistributor) : null;

  const rows: MyPriceRow[] = Object.values(products)
    .filter((p) => p.active)
    .map((p) => {
      const row: MyPriceRow = {
        sku: p.sku,
        name: p.printName?.trim() || [p.name, p.grade].filter((x) => x && x.trim()).join(" "),
        packLabel: p.packLabel,
        segment: segments.get(p.sku) ?? "",
        baseUnit: p.baseUnit,
        gstPct: p.gstPct ?? 18,
      };
      if (tiers.includes("Dealer")) row.dealer = priceOn(p.sku, "Dealer");
      if (tiers.includes("Distributor")) row.distributor = priceOn(p.sku, "Distributor");
      if (allowance) row.canOrder = mayOrder(allowance, {segment: row.segment, productKey: p.productKey});
      return row;
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.packLabel.localeCompare(b.packLabel));

  return {tiers, rows};
});
