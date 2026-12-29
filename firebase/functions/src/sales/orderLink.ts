import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import type {OfficeCaller} from "../auth/rights";
import {ORDERS} from "../orders/placeOrder";
import {bad, type SaleLineInput} from "./saleModel";

/**
 * An invoice made from a website order's dispatch (Sharnya, 29 Dec 2026: one invoice per
 * dispatch, which the distributor sees). The sale request carries fromOrder {orderId,
 * dispatchId}; this checks it and links the two:
 *  - the customer must be the order's distributor (their customer in accounts);
 *  - the lines must be exactly the dispatch's products and packs;
 *  - each line is priced at the order's price (captured when it was ordered), not today's;
 *  - a dispatch has one live invoice: making it records {saleId, invoiceNo} on the dispatch;
 *    changing the invoice moves the link to the new one; cancelling it clears the link.
 */

export interface OrderLink {
  orderId: string;
  dispatchId: string;
  dispatchNo: number;
}

interface DispatchDoc {
  id: string;
  no: number;
  lines: {sku: string; packs: number}[];
  invoice: {saleId: string; invoiceNo: string} | null;
}

const dispatchesOf = (order: admin.firestore.DocumentData): DispatchDoc[] =>
  (Array.isArray(order.dispatches) ? order.dispatches : []) as DispatchDoc[];

/**
 * Checks fromOrder and prices the lines at the order's prices (changes `lines`). null when the
 * sale isn't from an order. `replacingSaleId`: the invoice being changed, which may hold the link.
 */
export async function linkFromOrder(
  db: admin.firestore.Firestore,
  caller: OfficeCaller,
  raw: unknown,
  customer: admin.firestore.DocumentData | undefined,
  lines: SaleLineInput[],
  replacingSaleId: string | null,
): Promise<OrderLink | null> {
  if (raw === undefined || raw === null) return null;
  const x = raw as Record<string, unknown>;
  const orderId = typeof x.orderId === "string" ? x.orderId.trim() : "";
  const dispatchId = typeof x.dispatchId === "string" ? x.dispatchId.trim() : "";
  if (!orderId || !dispatchId) bad("Which order and dispatch is this invoice for?");
  if (!caller.isAdmin && !caller.rights.has("ordersChange")) throw new HttpsError("permission-denied", "Invoicing a dispatch needs Change website orders.");
  const order = (await db.collection(ORDERS).doc(orderId).get()).data();
  if (!order || order.deleted === true) throw new HttpsError("not-found", "That order doesn't exist.");
  const d = dispatchesOf(order).find((y) => y.id === dispatchId);
  if (!d) throw new HttpsError("not-found", "That dispatch isn't on this order.");
  if (d.invoice && d.invoice.saleId !== replacingSaleId) throw new HttpsError("failed-precondition", `Dispatch ${d.no} already has invoice ${d.invoice.invoiceNo}.`);
  if (!customer || String(customer.distributorId ?? "") !== String(order.distributorId ?? "")) {
    bad(`This dispatch is for ${String(order.distributorName ?? "the order's distributor")}. Bill their customer (linked to the distributor in Customers & suppliers).`);
  }
  // Exactly the dispatch's products and packs.
  const want = new Map(d.lines.map((l) => [l.sku, l.packs]));
  const got = new Map<string, number>();
  for (const l of lines) got.set(l.sku, (got.get(l.sku) ?? 0) + l.packs);
  const same = want.size === got.size && [...want].every(([sku, n]) => got.get(sku) === n);
  if (!same) bad(`The invoice must have exactly Dispatch ${d.no}'s products and packs.`);
  // The order's prices.
  const orderLines = (Array.isArray(order.lines) ? order.lines : []) as Record<string, unknown>[];
  for (const l of lines) {
    const ol = orderLines.find((y) => y.sku === l.sku);
    if (!ol || !Number.isInteger(ol.packPricePaise)) bad(`${l.sku} has no order price.`);
    l.orderPrice = {pricePer: String(ol!.pricePer ?? "per pack"), listPricePaise: Number(ol!.listPricePaise ?? ol!.packPricePaise), packPricePaise: Number(ol!.packPricePaise)};
    l.manualPackPricePaise = null;
  }
  return {orderId, dispatchId, dispatchNo: d.no};
}

/** Read inside the transaction (before any write): the order, checked again. */
export async function readOrderForLink(tx: admin.firestore.Transaction, db: admin.firestore.Firestore, link: OrderLink, replacingSaleId: string | null) {
  const ref = db.collection(ORDERS).doc(link.orderId);
  const order = (await tx.get(ref)).data();
  const d = order ? dispatchesOf(order).find((y) => y.id === link.dispatchId) : undefined;
  if (!order || !d) throw new HttpsError("not-found", "That dispatch isn't on the order any more.");
  if (d.invoice && d.invoice.saleId !== replacingSaleId) throw new HttpsError("failed-precondition", `Dispatch ${d.no} already has invoice ${d.invoice.invoiceNo}.`);
  return {ref, order};
}

/** Sets (or clears) the dispatch's invoice. A list item can't be changed in place: the list is written back. */
export function writeOrderLink(
  tx: admin.firestore.Transaction,
  read: {ref: admin.firestore.DocumentReference; order: admin.firestore.DocumentData},
  dispatchId: string,
  invoice: {saleId: string; invoiceNo: string} | null,
) {
  const dispatches = dispatchesOf(read.order).map((d) => (d.id === dispatchId ? {...d, invoice} : d));
  tx.update(read.ref, {dispatches, updatedAt: FieldValue.serverTimestamp()});
}
