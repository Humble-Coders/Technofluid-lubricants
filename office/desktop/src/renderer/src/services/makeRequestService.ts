import { collection, onSnapshot, query, where, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { urgencyOf, type Urgency } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";

/**
 * What the office sends the factory to make, product by product with how urgent (30 Dec 2026).
 * Written only by the sendToProduction Cloud Function; used up as stock is set aside for orders.
 */
export interface MakeRequest {
  id: string;
  productKey: string;
  productName: string;
  baseUnit: string;
  qtyMilli: number;
  leftMilli: number;
  urgency: Urgency;
  note: string | null;
  by: string;
  at: Date | null;
}

const date = (x: unknown): Date | null => (x && typeof x === "object" && "toDate" in x ? (x as { toDate: () => Date }).toDate() : null);

/** The open requests (still something to make), live. */
export function watchMakeRequests(onData: (rows: MakeRequest[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "makeRequests"), where("status", "==", "open")),
    (snap) =>
      onData(
        snap.docs
          .filter((d) => d.data().deleted !== true)
          .map((d) => {
            const x = d.data();
            return {
              id: d.id,
              productKey: String(x.productKey ?? ""),
              productName: String(x.productName ?? ""),
              baseUnit: String(x.baseUnit ?? "L"),
              qtyMilli: Number(x.qtyMilli ?? 0),
              leftMilli: Number(x.leftMilli ?? 0),
              urgency: urgencyOf(x.urgency),
              note: typeof x.note === "string" && x.note ? x.note : null,
              by: typeof x.by?.name === "string" ? x.by.name : "Someone",
              at: date(x.at),
            };
          })
          .filter((r) => r.leftMilli > 0),
      ),
    onError,
  );
}

async function call<Res>(data: Record<string, unknown>): Promise<Res> {
  try {
    return (await httpsCallable<Record<string, unknown>, Res>(functions, "sendToProduction")(data)).data;
  } catch (error) {
    throw new Error(await friendlyError(error));
  }
}

export const newMakeRequestId = () => `prd_${crypto.randomUUID().replace(/-/g, "")}`;

export function sendToProduction(requestId: string, items: { productKey: string; qtyMilli: number; urgency: Urgency }[]) {
  return call<{ ids: string[]; alreadyDone: boolean }>({ requestId, items });
}

export function changeMakeRequest(id: string, patch: { leftMilli?: number; urgency?: Urgency }) {
  return call<{ id: string }>({ action: "change", id, ...patch });
}

export function cancelMakeRequest(id: string) {
  return call<{ id: string }>({ action: "cancel", id });
}

/** A distributor's points (30 Dec 2026): 0 / 1 / 2 a pack received for Very urgent / Urgent / Regular. */
export interface PointBalance {
  distributorId: string;
  points: number;
  packs: { very_urgent: number; urgent: number; regular: number };
}

export function watchPointBalances(onData: (rows: Map<string, PointBalance>) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "pointBalances"),
    (snap) =>
      onData(
        new Map(
          snap.docs.map((d) => {
            const x = d.data();
            const p = (x.packs ?? {}) as Record<string, unknown>;
            return [d.id, { distributorId: d.id, points: Number(x.points ?? 0), packs: { very_urgent: Number(p.very_urgent ?? 0), urgent: Number(p.urgent ?? 0), regular: Number(p.regular ?? 0) } }];
          }),
        ),
      ),
    onError,
  );
}
