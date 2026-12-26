import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRole, type Caller} from "../auth/requireRole";
import {loadProducts} from "../sales/createSale";
import {MAX_PACKS_PER_LINE, MAX_SALE_LINES, SALE_LINE_ERROR_TEXT, priceSale} from "../sales/saleModel";
import {indiaToday} from "../stock/stockModel";

/**
 * Website orders (H2, 26 Dec 2026). A distributor (for themselves) or a salesperson (for a
 * distributor they onboarded) sends product lines — SKU + packs — and the server prices
 * them from the product master at the Distributor price, applies a coupon if any (and
 * counts its use, H4), and saves the order as "pending". The browser never decides a
 * price, a total or a status; orders can't be created from the browser at all
 * (firestore.rules). `preview: true` only prices the lines (nothing saved), so the page
 * can show prices before ordering without anyone reading the price list.
 *
 * Amounts are integer paise, before GST (GST is worked out on the invoice, where the place
 * of supply is known). The order keeps each line's price at order time.
 */

export const ORDERS = "orders";
const COUPONS = "coupons";
const DISTRIBUTORS = "distributors";
/** A dealer's order list, sent to their distributor for permission (26 Dec 2026). */
export const DEALER_ORDERS = "dealerOrders";
const MAX_DEALER_LISTS = 20;

/** How soon each product is needed: Very urgent, Urgent (1-2 days), Regular (7-8 days). */
export const URGENCIES = ["very_urgent", "urgent", "regular"] as const;
export type Urgency = (typeof URGENCIES)[number];

const bad = (message: string, code?: string): never => {
  throw new HttpsError("invalid-argument", message, code ? {code} : undefined);
};

interface LineIn {sku: string; packs: number; urgency: Urgency}

function parseLines(raw: unknown): LineIn[] {
  if (!Array.isArray(raw) || raw.length === 0) bad("Add at least one product.", "NO_LINES");
  const lines = raw as unknown[];
  if (lines.length > MAX_SALE_LINES) bad(`At most ${MAX_SALE_LINES} products on one order.`, "TOO_MANY_LINES");
  const out = lines.map((l) => {
    const x = (l && typeof l === "object" ? l : {}) as Record<string, unknown>;
    const urgency = (URGENCIES as readonly unknown[]).includes(x.urgency) ? (x.urgency as Urgency) : "regular";
    return {sku: typeof x.sku === "string" ? x.sku.trim() : "", packs: typeof x.packs === "number" ? x.packs : NaN, urgency};
  });
  if (new Set(out.map((l) => l.sku)).size !== out.length) bad("The same product is on the order twice. Put them together.", "DUPLICATE_PRODUCT");
  out.forEach((l, i) => {
    if (!l.sku) bad(`Line ${i + 1}: choose a product.`, "NO_PRODUCT");
    if (!Number.isInteger(l.packs) || l.packs < 1 || l.packs > MAX_PACKS_PER_LINE) bad(`Line ${i + 1}: packs must be a whole number from 1 to ${MAX_PACKS_PER_LINE.toLocaleString("en-IN")}.`, "BAD_PACKS");
  });
  return out;
}

/** Who the order is for, and that the caller may order for them. */
async function orderFor(db: admin.firestore.Firestore, caller: Caller, data: Record<string, unknown>) {
  if (caller.role === "distributor") {
    const u = (await db.collection("users").doc(caller.uid).get()).data();
    return {distributorId: caller.uid, distributorName: caller.name, salespersonId: typeof u?.createdBy === "string" && u.createdBy !== caller.uid ? u.createdBy : ""};
  }
  const distributorId = typeof data.distributorId === "string" ? data.distributorId.trim() : "";
  if (!distributorId) bad("Choose the distributor.", "NO_DISTRIBUTOR");
  const d = (await db.collection(DISTRIBUTORS).doc(distributorId).get()).data();
  if (!d || d.deleted === true) throw new HttpsError("not-found", "That distributor doesn't exist.");
  if (d.createdBy !== caller.uid) throw new HttpsError("permission-denied", "You can only order for distributors you onboarded.");
  if (d.status !== "approved") throw new HttpsError("failed-precondition", `${String(d.name ?? "This distributor")} isn't approved yet.`);
  return {distributorId, distributorName: String(d.name ?? ""), salespersonId: caller.uid};
}

interface CouponDoc {code: string; type: string; targetRole?: string; targetIds?: string[]; discountType: string; discountValue: number; usageLimit: number; usageCount: number; status: string; validTill: string}

/** A coupon's problem for this caller, or null. */
function couponProblem(c: CouponDoc, caller: Caller, today: string): string | null {
  if (c.status !== "active") return "Invalid or inactive coupon code.";
  if (c.validTill && c.validTill < today) return "This coupon has expired.";
  if (c.usageLimit > 0 && c.usageCount >= c.usageLimit) return "This coupon has reached its usage limit.";
  if (c.type === "targeted") {
    if (c.targetRole !== caller.role) return `This coupon is only for ${c.targetRole}s.`;
    if (!(c.targetIds ?? []).includes(caller.uid)) return "This coupon is not available for your account.";
  }
  return null;
}

/** The discount in paise: a percentage of the order, or a flat amount in rupees (never more than the order). */
function couponDiscount(c: CouponDoc, subtotalPaise: number): number {
  if (c.discountType === "percentage") return Math.round((subtotalPaise * Math.min(Math.max(c.discountValue, 0), 100)) / 100);
  return Math.min(Math.round(Math.max(c.discountValue, 0) * 100), subtotalPaise);
}

const asCoupon = (d: admin.firestore.DocumentData): CouponDoc => ({
  code: String(d.code ?? ""), type: String(d.type ?? "global"), targetRole: d.targetRole, targetIds: Array.isArray(d.targetIds) ? d.targetIds : [],
  discountType: String(d.discountType ?? "percentage"), discountValue: Number(d.discountValue ?? 0),
  usageLimit: Number(d.usageLimit ?? 0), usageCount: Number(d.usageCount ?? 0), status: String(d.status ?? "inactive"), validTill: String(d.validTill ?? ""),
});

export const placeOrder = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["distributor", "salesperson"]);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const db = admin.firestore();
  const lines = parseLines(data.lines);
  // Dealer lists this order is made from: the distributor's own dealers' lists, still
  // waiting for permission. Placing the order is the permission; each list is marked done.
  const fromIds = Array.isArray(data.fromDealerOrders) ? [...new Set((data.fromDealerOrders as unknown[]).filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x)))] : [];
  if (fromIds.length > 0 && caller.role !== "distributor") throw new HttpsError("permission-denied", "Only the distributor can turn dealer lists into an order.");
  if (fromIds.length > MAX_DEALER_LISTS) bad(`At most ${MAX_DEALER_LISTS} dealer lists in one order.`, "TOO_MANY_LISTS");
  const fromRefs = fromIds.map((id) => db.collection(DEALER_ORDERS).doc(id));

  const who = await orderFor(db, caller, data);

  // Price every line at the Distributor price from the product master (Sharnya, 26 Dec 2026).
  const products = await loadProducts(db, lines.map((l) => l.sku));
  const priceLines = (ls: LineIn[]) => priceSale({products, lines: ls.map((l) => ({sku: l.sku, packs: l.packs, discountBp: 0})), tier: "Distributor", sellerStateCode: "06", placeOfSupplyStateCode: "06", freightPaise: 0});
  let priced = priceLines(lines);
  // A preview still shows the prices it can: each line is priced on its own and the ones
  // that can't be priced come back as `unpriced` with the reason (26 Dec 2026). Placing needs all.
  const unpriced: {sku: string; reason: string}[] = [];
  if (!priced.ok && data.preview === true) {
    const good: LineIn[] = [];
    for (const l of lines) {
      const one = priceLines([l]);
      if (one.ok) good.push(l);
      else unpriced.push({sku: l.sku, reason: SALE_LINE_ERROR_TEXT[one.errors[0].code]});
    }
    if (good.length === 0) return {preview: true, lines: [], subtotalPaise: 0, couponCode: null, discountPaise: 0, totalPaise: 0, unpriced};
    priced = priceLines(good);
  }
  if (!priced.ok) {
    const first = priced.errors[0];
    const p = products[lines[first.line].sku];
    const name = p ? [p.name, p.grade, p.packLabel].filter(Boolean).join(" ") : lines[first.line].sku;
    bad(`${name}: ${SALE_LINE_ERROR_TEXT[first.code]}`, first.code);
  }
  const ok = priced as Extract<typeof priced, {ok: true}>;
  const urgencyOf = new Map(lines.map((l) => [l.sku, l.urgency]));
  const orderLines = ok.lines.map((l) => ({
    urgency: urgencyOf.get(l.sku) ?? "regular",
    sku: l.sku, productName: l.productName, packLabel: l.packLabel, productKey: l.productKey, baseUnit: l.baseUnit,
    packQtyMilli: l.packQtyMilli, packs: l.packs, pricePer: l.pricePer, listPricePaise: l.listPricePaise,
    packPricePaise: l.packPricePaise, lineTotalPaise: l.grossPaise, gstRateBp: l.gstRateBp, hsnCode: l.hsnCode,
  }));
  const subtotalPaise = orderLines.reduce((s, l) => s + l.lineTotalPaise, 0);

  // The coupon, checked here (and again, with its use counted, in the transaction).
  const code = typeof data.couponCode === "string" ? data.couponCode.trim().toUpperCase() : "";
  const today = indiaToday();
  let couponRef: admin.firestore.DocumentReference | null = null;
  let discountPaise = 0;
  if (code) {
    const found = await db.collection(COUPONS).where("code", "==", code).where("status", "==", "active").limit(1).get();
    if (found.empty) bad("Invalid or inactive coupon code.", "BAD_COUPON");
    const problem = couponProblem(asCoupon(found.docs[0].data()), caller, today);
    if (problem) bad(problem, "BAD_COUPON");
    couponRef = found.docs[0].ref;
    discountPaise = couponDiscount(asCoupon(found.docs[0].data()), subtotalPaise);
  }
  const totalPaise = subtotalPaise - discountPaise;
  const quote = {lines: orderLines, subtotalPaise, couponCode: code || null, discountPaise, totalPaise};
  if (data.preview === true) return {preview: true, ...quote, unpriced};

  const requestId = typeof data.requestId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(data.requestId) ? data.requestId : null;
  const orderRef = requestId ? db.collection(ORDERS).doc(requestId) : db.collection(ORDERS).doc();
  const by = {uid: caller.uid, name: caller.name, role: caller.role};
  return db.runTransaction(async (tx) => {
    const prev = await tx.get(orderRef);
    // A retry of the same request: the order is already there.
    if (prev.exists) return {orderId: orderRef.id, totalPaise: Number(prev.data()?.totalPaise ?? 0), alreadyDone: true};
    const lists = await Promise.all(fromRefs.map((r) => tx.get(r)));
    const fromDealerOrders = lists.map((snap) => {
      const x = snap.data();
      if (!snap.exists || !x || x.distributorId !== who.distributorId) throw new HttpsError("not-found", "One of those dealer lists isn't yours.");
      if (x.status !== "sent") bad(`${String(x.dealerName ?? "A dealer")}'s list was already ${x.status === "accepted" ? "turned into an order" : x.status === "declined" ? "declined" : "cancelled"}.`, "LIST_NOT_OPEN");
      return {id: snap.id, dealerId: String(x.dealerId ?? ""), dealerName: String(x.dealerName ?? "")};
    });
    if (couponRef) {
      const c = (await tx.get(couponRef)).data();
      const problem = c ? couponProblem(asCoupon(c), caller, today) : "Invalid or inactive coupon code.";
      if (problem) bad(problem, "BAD_COUPON");
      tx.update(couponRef, {usageCount: FieldValue.increment(1)});
    }
    const now = FieldValue.serverTimestamp();
    tx.create(orderRef, {
      ...who,
      priceTier: "Distributor",
      ...quote,
      couponId: couponRef?.id ?? null,
      placedBy: by,
      fromDealerOrders,
      // How soon each product is needed now (it can change until dispatch); each line keeps
      // what was asked when ordering.
      urgencyBySku: Object.fromEntries(orderLines.map((l) => [l.sku, l.urgency])),
      status: "pending",
      // For the order lists that read the older fields (rupees).
      itemsSummary: orderLines.map((l) => `${l.productName} ${l.packLabel} x${l.packs}`).join(", "),
      totalQty: orderLines.reduce((s, l) => s + l.packs, 0),
      totalAmount: totalPaise / 100,
      discount: discountPaise / 100,
      deleted: false,
      createdAt: now,
      updatedAt: now,
    });
    fromRefs.forEach((r) => tx.update(r, {status: "accepted", orderId: orderRef.id, decidedBy: by, decidedAt: now, updatedAt: now}));
    return {orderId: orderRef.id, totalPaise, alreadyDone: false};
  });
});
