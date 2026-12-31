import * as admin from "firebase-admin";
import {logger} from "firebase-functions";
import {HttpsError, type CallableRequest} from "firebase-functions/v2/https";

/**
 * An approved, active login that works for Technofluid: office staff (any office role) or a
 * salesperson; never a distributor, dealer, or a sign-up still waiting (30 Dec 2026, M5).
 */
export async function requireWorker(request: CallableRequest): Promise<{uid: string; role: string}> {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in again.");
  const user = (await admin.firestore().collection("users").doc(request.auth.uid).get()).data();
  const ok = user !== undefined && user.deleted !== true && user.isActive === true && user.status === "approved" &&
    typeof user.role === "string" && !["distributor", "dealer"].includes(user.role);
  if (!ok) {
    logger.warn("access refused (worker)", {kind: "access", fn: process.env.FUNCTION_TARGET ?? null, uid: request.auth.uid, role: user?.role ?? null, status: user?.status ?? null});
    throw new HttpsError("permission-denied", "You don't have permission to do this.");
  }
  return {uid: request.auth.uid, role: String(user.role)};
}

/** Counts one use against a per-login daily cap; false once the cap is reached. */
export async function withinDailyCap(collection: string, uid: string, cap: number): Promise<boolean> {
  const db = admin.firestore();
  const day = new Date().toISOString().slice(0, 10);
  const ref = db.collection(collection).doc(uid);
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data();
    const count = d?.day === day ? Number(d.count ?? 0) : 0;
    if (count >= cap) return false;
    tx.set(ref, {day, count: count + 1, lastAt: new Date()});
    return true;
  });
}
