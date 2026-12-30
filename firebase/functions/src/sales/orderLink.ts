import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import type {OfficeCaller} from "../auth/rights";
import {ORDERS} from "../orders/placeOrder";
import {SHIPMENTS} from "../orders/shipmentModel";
import {bad, type SaleLineInput} from "./saleModel";

/**
 * An invoice made from a website order's dispatch. The sale request carries fromOrder:
 *  - {shipmentId}: a dispatch (one truck) that may carry several orders of one distributor
 *    (30 Dec 2026). Its stock already left at dispatch, so the invoice doesn't take it again.
 *  - {orderId, dispatchId}: an older one-order dispatch (29 Dec 2026). Its stock leaves with
 *    the invoice, as it did then.
 * Either way:
 *  - the customer must be the orders' distributor (their customer in accounts);
 *  - the lines must be exactly the dispatch's products and packs, in its order;
 *  - each line is priced at its order's price (captured when it was ordered), not today's;
 *  - a dispatch has one live invoice: making it records {saleId, invoiceNo} on the dispatch
 *    and on each order's part; changing the invoice moves the link; cancelling clears it.
 */

export interface OrderLink {
  /** Every order dispatch the invoice covers. */
  parts: {orderId: string; dispatchId: string}[];
  /** The dispatch record (new dispatches); absent for an older one-order dispatch. */
  shipmentId: string | null;
  shipmentNo: number | null;
  /** Older one-order dispatch: kept as they were saved. */
  orderId: string | null;
  dispatchId: string | null;
  dispatchNo: number | null;
  /** The stock already left when it was dispatched: the invoice takes none. */
  stockOut: boolean;
}

interface DispatchDoc {
  id: string;
  no: number;
  lines: {sku: string; packs: number}[];
  invoice: {saleId: string; invoiceNo: string} | null;
  stockOut?: boolean;
}

const dispatchesOf = (order: admin.firestore.DocumentData): DispatchDoc[] =>
  (Array.isArray(order.dispatches) ? order.dispatches : []) as DispatchDoc[];

/** A saved sale's fromOrder (old or new shape), as a link. */
export function savedLink(x: unknown): OrderLink | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  if (typeof r.shipmentId === "string" && r.shipmentId) {
    const parts = Array.isArray(r.parts) ? (r.parts as {orderId?: unknown; dispatchId?: unknown}[]).map((p) => ({orderId: String(p.orderId ?? ""), dispatchId: String(p.dispatchId ?? "")})).filter((p) => p.orderId && p.dispatchId) : [];
    return {parts, shipmentId: r.shipmentId, shipmentNo: Number(r.shipmentNo ?? 0) || null, orderId: null, dispatchId: null, dispatchNo: null, stockOut: r.stockOut === true};
  }
  if (typeof r.orderId === "string" && typeof r.dispatchId === "string") {
    return {parts: [{orderId: r.orderId, dispatchId: r.dispatchId}], shipmentId: null, shipmentNo: null, orderId: r.orderId, dispatchId: r.dispatchId, dispatchNo: Number(r.dispatchNo ?? 0) || null, stockOut: r.stockOut === true};
  }
  return null;
}

/** What is saved on the sale (fromOrder). */
export function linkRecord(l: OrderLink): Record<string, unknown> {
  return l.shipmentId ?
    {shipmentId: l.shipmentId, shipmentNo: l.shipmentNo, parts: l.parts, stockOut: l.stockOut} :
    {orderId: l.orderId, dispatchId: l.dispatchId, dispatchNo: l.dispatchNo, stockOut: l.stockOut};
}

/** The request to make the same link again (when an invoice is changed). */
export function linkRequest(l: OrderLink): Record<string, unknown> {
  return l.shipmentId ? {shipmentId: l.shipmentId} : {orderId: l.orderId, dispatchId: l.dispatchId};
}

function needRight(caller: OfficeCaller) {
  if (!caller.isAdmin && !caller.rights.has("ordersChange")) throw new HttpsError("permission-denied", "Invoicing a dispatch needs Change website orders.");
}

function sameCustomer(customer: admin.firestore.DocumentData | undefined, distributorId: string, distributorName: string) {
  if (!customer || String(customer.distributorId ?? "") !== distributorId) {
    bad(`This dispatch is for ${distributorName || "the order's distributor"}. Bill their customer (linked to the distributor in Customers & suppliers).`);
  }
}

function priceAtOrder(l: SaleLineInput, order: admin.firestore.DocumentData) {
  const ol = ((Array.isArray(order.lines) ? order.lines : []) as Record<string, unknown>[]).find((y) => y.sku === l.sku);
  if (!ol || !Number.isInteger(ol.packPricePaise)) bad(`${l.sku} has no order price.`);
  l.orderPrice = {pricePer: String(ol!.pricePer ?? "per pack"), listPricePaise: Number(ol!.listPricePaise ?? ol!.packPricePaise), packPricePaise: Number(ol!.packPricePaise)};
  l.manualPackPricePaise = null;
}

/**
 * Checks fromOrder and prices the lines at the orders' prices (changes `lines`). null when the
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
  const shipmentId = typeof x.shipmentId === "string" ? x.shipmentId.trim() : "";
  if (shipmentId) return linkFromShipment(db, caller, shipmentId, customer, lines, replacingSaleId);

  const orderId = typeof x.orderId === "string" ? x.orderId.trim() : "";
  const dispatchId = typeof x.dispatchId === "string" ? x.dispatchId.trim() : "";
  if (!orderId || !dispatchId) bad("Which order and dispatch is this invoice for?");
  needRight(caller);
  const order = (await db.collection(ORDERS).doc(orderId).get()).data();
  if (!order || order.deleted === true) throw new HttpsError("not-found", "That order doesn't exist.");
  const d = dispatchesOf(order).find((y) => y.id === dispatchId);
  if (!d) throw new HttpsError("not-found", "That dispatch isn't on this order.");
  if (d.invoice && d.invoice.saleId !== replacingSaleId) throw new HttpsError("failed-precondition", `Dispatch ${d.no} already has invoice ${d.invoice.invoiceNo}.`);
  sameCustomer(customer, String(order.distributorId ?? ""), String(order.distributorName ?? ""));
  // Exactly the dispatch's products and packs.
  const want = new Map(d.lines.map((l) => [l.sku, l.packs]));
  const got = new Map<string, number>();
  for (const l of lines) got.set(l.sku, (got.get(l.sku) ?? 0) + l.packs);
  const same = want.size === got.size && [...want].every(([sku, n]) => got.get(sku) === n);
  if (!same) bad(`The invoice must have exactly Dispatch ${d.no}'s products and packs.`);
  for (const l of lines) priceAtOrder(l, order);
  return {parts: [{orderId, dispatchId}], shipmentId: null, shipmentNo: null, orderId, dispatchId, dispatchNo: d.no, stockOut: d.stockOut === true};
}

async function linkFromShipment(
  db: admin.firestore.Firestore,
  caller: OfficeCaller,
  shipmentId: string,
  customer: admin.firestore.DocumentData | undefined,
  lines: SaleLineInput[],
  replacingSaleId: string | null,
): Promise<OrderLink> {
  needRight(caller);
  const s = (await db.collection(SHIPMENTS).doc(shipmentId).get()).data();
  if (!s || s.deleted === true) throw new HttpsError("not-found", "That dispatch doesn't exist.");
  if (s.invoice && s.invoice.saleId !== replacingSaleId) throw new HttpsError("failed-precondition", `Dispatch #${s.no} already has invoice ${s.invoice.invoiceNo}.`);
  sameCustomer(customer, String(s.distributorId ?? ""), String(s.distributorName ?? ""));
  const want = (Array.isArray(s.lines) ? s.lines : []) as {orderId: string; sku: string; packs: number}[];
  // Line by line, in the dispatch's order (the same product can come from two orders at two prices).
  const same = want.length === lines.length && want.every((w, i) => lines[i].sku === w.sku && lines[i].packs === w.packs);
  if (!same) bad(`The invoice must have exactly Dispatch #${s.no}'s products and packs.`);
  const orderIds = [...new Set(want.map((w) => w.orderId))];
  const orders = new Map((await db.getAll(...orderIds.map((id) => db.collection(ORDERS).doc(id)))).map((snap) => [snap.id, snap.data()]));
  want.forEach((w, i) => {
    const o = orders.get(w.orderId);
    if (!o) throw new HttpsError("not-found", "An order on this dispatch is missing.");
    priceAtOrder(lines[i], o);
  });
  return {parts: orderIds.map((orderId) => ({orderId, dispatchId: shipmentId})), shipmentId, shipmentNo: Number(s.no ?? 0) || null, orderId: null, dispatchId: null, dispatchNo: null, stockOut: s.stockOut !== false};
}

export interface LinkRead {
  orders: {ref: admin.firestore.DocumentReference; order: admin.firestore.DocumentData}[];
  shipment: {ref: admin.firestore.DocumentReference; data: admin.firestore.DocumentData} | null;
}

/** Read inside the transaction (before any write): the orders (and dispatch), checked again. */
export async function readOrderForLink(tx: admin.firestore.Transaction, db: admin.firestore.Firestore, raw: unknown, replacingSaleId: string | null): Promise<LinkRead> {
  const link = savedLink(raw);
  if (!link) throw new HttpsError("not-found", "That dispatch isn't known.");
  let shipment: LinkRead["shipment"] = null;
  if (link.shipmentId) {
    const ref = db.collection(SHIPMENTS).doc(link.shipmentId);
    const data = (await tx.get(ref)).data();
    if (!data) throw new HttpsError("not-found", "That dispatch doesn't exist any more.");
    if (data.invoice && data.invoice.saleId !== replacingSaleId) throw new HttpsError("failed-precondition", `Dispatch #${data.no} already has invoice ${data.invoice.invoiceNo}.`);
    shipment = {ref, data};
  }
  const orders: LinkRead["orders"] = [];
  for (const p of link.parts) {
    const ref = db.collection(ORDERS).doc(p.orderId);
    const order = (await tx.get(ref)).data();
    const d = order ? dispatchesOf(order).find((y) => y.id === p.dispatchId) : undefined;
    if (!order || !d) throw new HttpsError("not-found", "That dispatch isn't on the order any more.");
    if (d.invoice && d.invoice.saleId !== replacingSaleId) throw new HttpsError("failed-precondition", `Dispatch ${d.no} already has invoice ${d.invoice.invoiceNo}.`);
    orders.push({ref, order});
  }
  return {orders, shipment};
}

/** Sets (or clears) the invoice on the dispatch and on each order's part. Lists are written back whole. */
export function writeOrderLink(tx: admin.firestore.Transaction, read: LinkRead, raw: unknown, invoice: {saleId: string; invoiceNo: string} | null) {
  const link = savedLink(raw);
  if (!link) return;
  const now = FieldValue.serverTimestamp();
  for (const {ref, order} of read.orders) {
    const ids = new Set(link.parts.filter((p) => p.orderId === ref.id).map((p) => p.dispatchId));
    const dispatches = dispatchesOf(order).map((d) => (ids.has(d.id) ? {...d, invoice} : d));
    tx.update(ref, {dispatches, updatedAt: now});
  }
  if (read.shipment) tx.update(read.shipment.ref, {invoice, updatedAt: now});
}
