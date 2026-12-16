import { collection, getDocs, onSnapshot, query, where, type DocumentData, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { PurchaseLinesForAverage, PurchaseMovementForAverage } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";

/**
 * Every place the office app reads or saves COST PRICES of raw materials and packing goes
 * through this file (Sharnya, 16 Dec 2026).
 *
 * Cost prices live in stockCosts/{itemId}, readable only by an Admin (security rules), and are
 * saved through the saveStockItem Cloud Function (Admin only). The running average is worked out
 * in the app from the purchase lines in the stock diary (core averageCost.ts).
 */

export interface StockCost {
  /** ₹ per base unit in paise (before GST), or null when cleared. */
  costPaise: number | null;
  /** The first price ever typed: the running average starts from it. */
  firstCostPaise: number | null;
  updatedAt: Date | null;
  updatedByName: string | null;
}

const paise = (x: unknown): number | null => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : null);
const date = (x: unknown): Date | null =>
  x && typeof (x as { toDate?: () => Date }).toDate === "function" ? (x as { toDate: () => Date }).toDate() : null;

const toCost = (x: DocumentData): StockCost => ({
  costPaise: paise(x.costPaise),
  firstCostPaise: paise(x.firstCostPaise),
  updatedAt: date(x.updatedAt),
  updatedByName: typeof x.updatedBy?.name === "string" ? x.updatedBy.name : null,
});
const toMove = (x: DocumentData): PurchaseMovementForAverage[] =>
  typeof x.purchaseId !== "string" || typeof x.purchaseLine !== "number"
    ? []
    : [{ itemId: String(x.itemId), purchaseId: x.purchaseId, purchaseLine: x.purchaseLine, qtyMilli: Number(x.qtyMilli), onHandAfterMilli: Number(x.onHandAfterMilli), at: date(x.createdAt)?.getTime() ?? 0 }];

/** Cost prices once (reports), by stock item id (Admin only). */
export async function readStockCosts(): Promise<Map<string, StockCost>> {
  const snap = await getDocs(collection(db, "stockCosts"));
  return new Map(snap.docs.map((d) => [d.id, toCost(d.data())]));
}

/** Purchase lines in the stock diary once (reports). */
export async function readPurchaseMovements(): Promise<PurchaseMovementForAverage[]> {
  const snap = await getDocs(query(collection(db, "stockMovements"), where("type", "==", "PURCHASE")));
  return snap.docs.flatMap((d) => toMove(d.data({ serverTimestamps: "estimate" })));
}

/** Live cost prices, by stock item id (Admin only). */
export function watchStockCosts(onChange: (costs: Map<string, StockCost>) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "stockCosts"),
    (snap) =>
      onChange(
        new Map(
          snap.docs.map((d) => [d.id, toCost(d.data())]),
        ),
      ),
    onError,
  );
}

/** Live purchase lines in the stock diary (for the running average). */
export function watchPurchaseMovements(onChange: (m: PurchaseMovementForAverage[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "stockMovements"), where("type", "==", "PURCHASE")),
    (snap) =>
      onChange(
        snap.docs.flatMap((d) => toMove(d.data({ serverTimestamps: "estimate" }))),
      ),
    onError,
  );
}

/** Live active (not cancelled) purchases' lines (for the running average). */
export function watchActivePurchaseLines(onChange: (p: PurchaseLinesForAverage[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "purchases"), where("status", "==", "ACTIVE")),
    (snap) =>
      onChange(
        snap.docs.map((d) => {
          const lines = Array.isArray(d.data().lines) ? d.data().lines : [];
          return { id: d.id, lines: lines.map((l: Record<string, unknown>) => ({ itemId: String(l.itemId ?? ""), qtyMilli: Number(l.qtyMilli ?? 0), taxablePaise: Number(l.taxablePaise ?? 0) })) };
        }),
      ),
    onError,
  );
}

/** Sets (or clears, with null) a raw material's / packing item's cost price. Admin only. */
export async function saveCostPrice(itemId: string, costPaise: number | null): Promise<void> {
  try {
    await httpsCallable(functions, "saveStockItem")({ itemId, costPaise });
  } catch (error) {
    throw new Error(await friendlyError(error));
  }
}
