import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";

import {ITEMS} from "./stockModel";

/** Stock on hand of the items a transaction touches, changed in memory and written once at the end. */
export class StockTally {
  private readonly rows = new Map<string, {onHand: number; exists: boolean; data: admin.firestore.DocumentData | undefined; touched: boolean; create?: Record<string, unknown>}>();
  constructor(snaps: admin.firestore.DocumentSnapshot[]) {
    for (const s of snaps) this.rows.set(s.id, {onHand: typeof s.data()?.onHandMilli === "number" ? (s.data()!.onHandMilli as number) : 0, exists: s.exists, data: s.data(), touched: false});
  }
  has(id: string) {
    return this.rows.get(id)?.exists === true;
  }
  data(id: string) {
    return this.rows.get(id)?.data;
  }
  /** Adds (or takes away) and returns the new on-hand. */
  add(id: string, deltaMilli: number): number {
    const r = this.rows.get(id) ?? {onHand: 0, exists: false, data: undefined, touched: false};
    r.onHand += deltaMilli;
    r.touched = true;
    this.rows.set(id, r);
    return r.onHand;
  }
  /** A product pool that doesn't exist yet: made with this document when written. */
  createWith(id: string, doc: Record<string, unknown>) {
    const r = this.rows.get(id);
    if (r && !r.exists) r.create = doc;
  }
  write(tx: admin.firestore.Transaction, db: admin.firestore.Firestore, now: FieldValue) {
    for (const [id, r] of this.rows) {
      if (!r.touched) continue;
      const ref = db.collection(ITEMS).doc(id);
      if (!r.exists && r.create) tx.set(ref, {...r.create, onHandMilli: r.onHand});
      else tx.update(ref, {onHandMilli: r.onHand, lastMovementAt: now, updatedAt: now});
    }
  }
}
