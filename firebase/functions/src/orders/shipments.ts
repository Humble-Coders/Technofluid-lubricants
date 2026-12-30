import * as admin from "firebase-admin";
import {FieldValue, Timestamp} from "firebase-admin/firestore";

import {requireRight} from "../auth/rights";
import {onCall} from "../logging/log";
import {ITEMS, MOVEMENTS, poolId} from "../stock/stockModel";
import {StockTally} from "../stock/stockTally";
import {mirrorToDealerLists} from "./dealerListStatus";
import {bad, countMap, loadWorking, packsInput, progressStatus, readyOf} from "./orderProgress";
import {ORDERS} from "./placeOrder";
import {MAX_NOTE} from "./setOrderStatus";
import {MAX_ORDERS_PER_SHIPMENT, SHIPMENT_COUNTER, SHIPMENTS} from "./shipmentModel";

/**
 * createDispatch (office, "Change website orders"): sends packs that are set aside (ready) on
 * one or more orders of ONE distributor, as one dispatch (one truck, one invoice later).
 * Input: {requestId, note?, orders: [{orderId, send: {sku: packs}}]}; the older one-order
 * form {orderId, send} still works. The request id is the dispatch's id, so a retry is safe.
 *
 *  - Only packs set aside and not yet sent can go.
 *  - The stock leaves now (Sharnya, 30 Dec 2026): one "Dispatched" line per product in the
 *    stock diary. The invoice made from this dispatch takes no stock again.
 *  - Each order gets its part (Dispatch 1, 2, … of that order) and its status follows by
 *    itself (Part dispatched / Dispatched), copied to the dealer lists it came from.
 */

const MAX_DISPATCHES_PER_ORDER = 30;

interface Pick {orderId: string; send: unknown}

function picksOf(data: Record<string, unknown>): Pick[] {
  const raw = Array.isArray(data.orders) ? (data.orders as unknown[]) : typeof data.orderId === "string" ? [{orderId: data.orderId, send: data.send}] : [];
  const picks = raw.map((x) => {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const orderId = typeof o.orderId === "string" ? o.orderId.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(orderId)) bad("Choose the order.", "NO_ORDER");
    return {orderId, send: o.send};
  });
  if (!picks.length) bad("Choose what to send.", "NOTHING_TO_SEND");
  if (picks.length > MAX_ORDERS_PER_SHIPMENT) bad(`At most ${MAX_ORDERS_PER_SHIPMENT} orders in one dispatch.`, "TOO_MANY_ORDERS");
  if (new Set(picks.map((p) => p.orderId)).size !== picks.length) bad("The same order is in the dispatch twice.", "DUPLICATE_ORDER");
  return picks;
}

const rawLine = (order: admin.firestore.DocumentData, sku: string) =>
  ((Array.isArray(order.lines) ? order.lines : []) as Record<string, unknown>[]).find((l) => l.sku === sku) ?? {};

export const createDispatch = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "ordersChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const requestId = typeof data.requestId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(data.requestId) ? data.requestId : null;
  if (!requestId) bad("Missing request id.", "NO_REQUEST_ID");
  const note = typeof data.note === "string" ? data.note.trim() : "";
  if (note.length > MAX_NOTE) bad(`Keep the note under ${MAX_NOTE} characters.`, "NOTE_TOO_LONG");
  const picks = picksOf(data);
  const db = admin.firestore();
  const shipRef = db.collection(SHIPMENTS).doc(requestId!);
  const counterRef = db.doc(SHIPMENT_COUNTER);

  return db.runTransaction(async (tx) => {
    const done = await tx.get(shipRef);
    if (done.exists) {
      // A retry of the same request: already made.
      const d = done.data()!;
      const first = (d.orders as {orderId: string; dispatchNo: number}[])[0];
      return {shipmentId: shipRef.id, shipmentNo: Number(d.no), dispatchNo: first?.dispatchNo ?? 0, status: null, alreadyDone: true};
    }

    // Reads first: the orders, the counter, then the stock pools they touch.
    const loaded = [];
    for (const p of picks) {
      const ref = db.collection(ORDERS).doc(p.orderId);
      loaded.push({ref, ...(await loadWorking(tx, ref)), send: p.send});
    }
    const distributorId = String(loaded[0].order.distributorId ?? "");
    if (!distributorId || loaded.some((l) => String(l.order.distributorId ?? "") !== distributorId)) {
      bad("One dispatch goes to one distributor. These orders are for different distributors.", "MIXED_DISTRIBUTORS");
    }
    const counter = await tx.get(counterRef);

    const by = {uid: caller.uid, name: caller.name};
    const shipLines: Record<string, unknown>[] = [];
    const parts: {ref: admin.firestore.DocumentReference; order: admin.firestore.DocumentData; status: string; next: string; update: Record<string, unknown>; dispatchNo: number}[] = [];
    const outByPool = new Map<string, {milli: number; productKey: string; name: string; baseUnit: string}>();
    const no = Number(counter.data()?.last ?? 0) + 1;

    for (const l of loaded) {
      const send = packsInput(l.send, l.lines);
      const ready = readyOf(l.order, l.status, l.lines);
      const sent = countMap(l.order.dispatchedBySku);
      const dispatchLines: {sku: string; productName: string; packLabel: string; packs: number}[] = [];
      for (const line of l.lines) {
        const n = send[line.sku] ?? 0;
        if (n === 0) continue;
        const free = Math.min(ready[line.sku] ?? 0, line.packs) - (sent[line.sku] ?? 0);
        if (n > free) bad(`${line.productName} ${line.packLabel}: only ${Math.max(free, 0)} set aside to send.`, "NOT_READY");
        sent[line.sku] = (sent[line.sku] ?? 0) + n;
        dispatchLines.push({sku: line.sku, productName: line.productName, packLabel: line.packLabel, packs: n});
        const r = rawLine(l.order, line.sku);
        const productKey = typeof r.productKey === "string" ? r.productKey : "";
        const packQtyMilli = typeof r.packQtyMilli === "number" ? r.packQtyMilli : 0;
        const baseUnit = typeof r.baseUnit === "string" ? r.baseUnit : "L";
        shipLines.push({orderId: l.ref.id, sku: line.sku, productName: line.productName, packLabel: line.packLabel, productKey, packQtyMilli, baseUnit, packs: n, urgency: typeof r.urgency === "string" ? r.urgency : "regular",
          // For showing only: the invoice is priced from the order itself.
          pricePer: typeof r.pricePer === "string" ? r.pricePer : "per pack", listPricePaise: Number(r.listPricePaise ?? r.packPricePaise ?? 0), packPricePaise: Number(r.packPricePaise ?? 0)});
        if (productKey && packQtyMilli > 0) {
          const id = poolId(productKey);
          const cur = outByPool.get(id) ?? {milli: 0, productKey, name: line.productName, baseUnit};
          cur.milli += n * packQtyMilli;
          outByPool.set(id, cur);
        }
      }
      if (!dispatchLines.length) continue;
      const dispatches = Array.isArray(l.order.dispatches) ? l.order.dispatches : [];
      if (dispatches.length >= MAX_DISPATCHES_PER_ORDER) bad(`An order can have at most ${MAX_DISPATCHES_PER_ORDER} dispatches.`, "TOO_MANY_DISPATCHES");
      const dispatchNo = dispatches.length + 1;
      const next = progressStatus(l.lines, ready, sent, l.status);
      parts.push({
        ref: l.ref, order: l.order, status: l.status, next, dispatchNo,
        update: {
          readyBySku: Object.fromEntries(Object.entries(ready).filter(([, v]) => v > 0)),
          dispatchedBySku: sent,
          dispatches: FieldValue.arrayUnion({id: shipRef.id, no: dispatchNo, shipmentNo: no, lines: dispatchLines, by, at: Timestamp.now(), note: note || null, invoice: null, stockOut: true}),
          ...(next !== l.status ? {
            status: next,
            statusUpdatedAt: FieldValue.serverTimestamp(),
            statusUpdatedBy: by,
            statusHistory: FieldValue.arrayUnion({from: l.status, to: next, by, at: Timestamp.now(), note: `Dispatch ${dispatchNo} (#${no})`}),
          } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        },
      });
    }
    if (!parts.length) bad("Choose at least one pack to send.", "NOTHING_TO_SEND");

    const poolIds = [...outByPool.keys()];
    const tally = new StockTally(poolIds.length ? await tx.getAll(...poolIds.map((id) => db.collection(ITEMS).doc(id))) : []);

    // Writes.
    const now = FieldValue.serverTimestamp();
    const distributorName = String(loaded[0].order.distributorName ?? "");
    const journalDate = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const movementIds: string[] = [];
    poolIds.forEach((id, i) => {
      const out = outByPool.get(id)!;
      const onHand = tally.add(id, -out.milli);
      const item = tally.data(id);
      const name = String(item?.name ?? out.name);
      if (!tally.has(id)) {
        tally.createWith(id, {
          kind: "product_pool", productKey: out.productKey, name, nameLower: name.toLowerCase(), code: null, baseUnit: out.baseUnit,
          densityKgPerL: null, aliases: [], lastMovementAt: now, deleted: false, createdAt: now, createdBy: by, updatedAt: now, updatedBy: by,
        });
      }
      const mId = `ship_${shipRef.id}-${i}`;
      movementIds.push(mId);
      tx.create(db.collection(MOVEMENTS).doc(mId), {
        itemId: id, itemName: name, itemKind: "product_pool", baseUnit: String(item?.baseUnit ?? out.baseUnit), type: "DISPATCH",
        qtyMilli: -out.milli, onHandAfterMilli: onHand, note: `Dispatched · ${distributorName} · Dispatch #${no}`, journalDate,
        requestId: `ship_${shipRef.id}`, reversesId: null, reversedById: null, byUid: caller.uid, byName: caller.name,
        shipmentId: shipRef.id, createdAt: now,
      });
    });
    tally.write(tx, db, now);

    for (const p of parts) {
      tx.update(p.ref, p.update);
      if (p.next !== p.status) mirrorToDealerLists(tx, p.order, p.next);
    }
    tx.set(counterRef, {last: no, updatedAt: now}, {merge: true});
    tx.create(shipRef, {
      no, distributorId, distributorName,
      orders: parts.map((p) => ({orderId: p.ref.id, dispatchNo: p.dispatchNo})),
      lines: shipLines, note: note || null, by, at: now, stockOut: true, stockMovementIds: movementIds,
      invoice: null, received: null, deleted: false, createdAt: now, updatedAt: now,
    });
    const first = parts[0];
    return {shipmentId: shipRef.id, shipmentNo: no, dispatchNo: first.dispatchNo, status: first.next, alreadyDone: false};
  });
});
