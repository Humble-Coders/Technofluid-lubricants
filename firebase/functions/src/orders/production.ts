import * as admin from "firebase-admin";
import {FieldValue, Timestamp} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRight} from "../auth/rights";
import {onCall} from "../logging/log";
import {ITEMS, MAX_QTY_MILLI, poolId} from "../stock/stockModel";

/**
 * What the factory makes (Sharnya, 30 Dec 2026): the office sends it product by product, each
 * with how urgent it is; the factory sees only these product totals, never orders, prices or
 * distributors.
 *
 *   makeRequests/{id}: {productKey, productName, baseUnit, qtyMilli, leftMilli, urgency,
 *     status: "open" | "done" | "cancelled", note, by, at, changes: [...], deleted: false}
 *
 *  - sendToProduction {requestId, items: [{productKey, qtyMilli, urgency, note?}]}: new requests.
 *  - {action: "change", id, leftMilli?, urgency?} / {action: "cancel", id}: the office corrects one.
 *  - A request is used up as stock is set aside for orders (markOrderReady calls
 *    consumeProductionRequests): most urgent first, then oldest. The factory's "to make" is what's
 *    left minus free stock, worked out on screen.
 */

export const MAKE_REQUESTS = "makeRequests";
const URGENCIES = ["very_urgent", "urgent", "regular"] as const;
type Urgency = (typeof URGENCIES)[number];
const RANK: Record<Urgency, number> = {very_urgent: 0, urgent: 1, regular: 2};
const MAX_ITEMS = 100;

const bad = (message: string, reason: string): never => {
  throw new HttpsError("invalid-argument", message, {reason});
};
const asUrgency = (x: unknown): Urgency | null => ((URGENCIES as readonly unknown[]).includes(x) ? (x as Urgency) : null);
const cleanNote = (x: unknown) => (typeof x === "string" ? x.trim().slice(0, 200) : "");

export const sendToProduction = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRight(request, "ordersChange");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const db = admin.firestore();
  const by = {uid: caller.uid, name: caller.name};
  const now = FieldValue.serverTimestamp();

  if (data.action === "change" || data.action === "cancel") {
    const id = typeof data.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(data.id) ? data.id : bad("Choose the request.", "NO_ID");
    const ref = db.collection(MAKE_REQUESTS).doc(id);
    return db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data();
      if (!cur || cur.deleted === true) throw new HttpsError("not-found", "That request doesn't exist.");
      if (cur.status !== "open") throw new HttpsError("failed-precondition", "That request is already done or cancelled.");
      if (data.action === "cancel") {
        tx.update(ref, {status: "cancelled", leftMilli: 0, changes: FieldValue.arrayUnion({by, at: Timestamp.now(), what: "cancelled", leftBefore: cur.leftMilli}), updatedAt: now});
        return {id, status: "cancelled"};
      }
      const patch: Record<string, unknown> = {};
      if (data.leftMilli !== undefined) {
        const left = data.leftMilli;
        if (!Number.isInteger(left) || (left as number) < 0 || (left as number) > MAX_QTY_MILLI) bad("Enter how much is still to make.", "BAD_QTY");
        patch.leftMilli = left;
        if (left === 0) patch.status = "done";
      }
      if (data.urgency !== undefined) {
        const u = asUrgency(data.urgency);
        if (!u) bad("Choose how urgent.", "BAD_URGENCY");
        patch.urgency = u;
      }
      if (!Object.keys(patch).length) return {id, status: cur.status, unchanged: true};
      tx.update(ref, {...patch, changes: FieldValue.arrayUnion({by, at: Timestamp.now(), what: "changed", leftBefore: cur.leftMilli, urgencyBefore: cur.urgency, ...patch}), updatedAt: now});
      return {id, status: patch.status ?? cur.status};
    });
  }

  const requestId = typeof data.requestId === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(data.requestId) ? data.requestId : bad("Missing request id.", "NO_REQUEST_ID");
  const raw = Array.isArray(data.items) ? (data.items as unknown[]) : [];
  if (!raw.length) bad("Choose what to send to production.", "NO_ITEMS");
  if (raw.length > MAX_ITEMS) bad(`At most ${MAX_ITEMS} rows at once.`, "TOO_MANY");
  const items = raw.map((x, i) => {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const productKey = typeof o.productKey === "string" ? o.productKey.trim() : "";
    if (!/^[A-Za-z0-9_.-]{1,120}$/.test(productKey)) bad(`Row ${i + 1}: choose the product.`, "NO_PRODUCT");
    const qty = o.qtyMilli;
    if (!Number.isInteger(qty) || (qty as number) <= 0 || (qty as number) > MAX_QTY_MILLI) bad(`Row ${i + 1}: enter how much to make.`, "BAD_QTY");
    const urgency = asUrgency(o.urgency) ?? bad(`Row ${i + 1}: choose how urgent.`, "BAD_URGENCY");
    return {productKey, qtyMilli: qty as number, urgency, note: cleanNote(o.note)};
  });

  const pools = await db.getAll(...[...new Set(items.map((i) => i.productKey))].map((k) => db.collection(ITEMS).doc(poolId(k))));
  const poolOf = new Map(pools.map((p) => [String(p.get("productKey") ?? p.id.replace(/^pool_/, "")), p]));
  return db.runTransaction(async (tx) => {
    const first = db.collection(MAKE_REQUESTS).doc(`${requestId}-0`);
    if ((await tx.get(first)).exists) return {ids: items.map((_, i) => `${requestId}-${i}`), alreadyDone: true};
    const ids: string[] = [];
    items.forEach((it, i) => {
      const pool = poolOf.get(it.productKey);
      if (!pool?.exists) bad(`There's no stock pool for ${it.productKey}. Open Stock once so it's made.`, "NO_POOL");
      const id = `${requestId}-${i}`;
      ids.push(id);
      tx.create(db.collection(MAKE_REQUESTS).doc(id), {
        productKey: it.productKey,
        productName: String(pool!.get("printName") ?? pool!.get("name") ?? it.productKey),
        baseUnit: String(pool!.get("baseUnit") ?? "L"),
        qtyMilli: it.qtyMilli, leftMilli: it.qtyMilli, urgency: it.urgency, note: it.note || null,
        status: "open", by, at: now, changes: [], deleted: false, createdAt: now, updatedAt: now,
      });
    });
    return {ids, alreadyDone: false};
  });
});

/**
 * Inside markOrderReady's transaction: reads the open requests for products that got more
 * stock set aside. Call before any write; then call the returned function to write.
 */
export async function consumeProductionRequests(tx: admin.firestore.Transaction, moreByProduct: Map<string, number>) {
  const keys = [...moreByProduct.entries()].filter(([, v]) => v > 0).map(([k]) => k);
  if (!keys.length) return () => undefined;
  const db = admin.firestore();
  const snaps = [];
  for (let i = 0; i < keys.length; i += 30) {
    snaps.push(await tx.get(db.collection(MAKE_REQUESTS).where("productKey", "in", keys.slice(i, i + 30)).where("status", "==", "open")));
  }
  const open = snaps.flatMap((s) => s.docs).filter((d) => d.get("deleted") !== true);
  const ms = (d: admin.firestore.QueryDocumentSnapshot) => (d.get("at") as admin.firestore.Timestamp | undefined)?.toMillis() ?? 0;
  open.sort((a, b) => (RANK[asUrgency(a.get("urgency")) ?? "regular"] - RANK[asUrgency(b.get("urgency")) ?? "regular"]) || ms(a) - ms(b));
  return () => {
    const left = new Map(moreByProduct);
    for (const d of open) {
      const k = String(d.get("productKey"));
      const want = left.get(k) ?? 0;
      if (want <= 0) continue;
      const has = Number(d.get("leftMilli") ?? 0);
      const used = Math.min(has, want);
      if (used <= 0) continue;
      left.set(k, want - used);
      const after = has - used;
      tx.update(d.ref, {leftMilli: after, ...(after === 0 ? {status: "done"} : {}), updatedAt: FieldValue.serverTimestamp()});
    }
  };
}
