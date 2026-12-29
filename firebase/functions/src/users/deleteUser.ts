import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRole} from "../auth/requireRole";

/**
 * Admin removes an account. The login (Firebase Auth) is deleted so the email can be used
 * again; the records are only marked deleted, so orders and history keep their names.
 *
 * Input: {uid} — a login (users/{uid}); its distributor or dealer record (same id) follows.
 * Or {kind: "distributor" | "dealer", id} (29 Dec 2026, office app) — that record, whether
 * or not it has a login yet (a pending one has none).
 *
 *  - Never your own login.
 *  - A distributor that still has dealers is refused: remove or move its dealers first,
 *    so no dealer is left under a distributor that's gone.
 */
export const deleteUser = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const kind = data.kind === "distributor" || data.kind === "dealer" ? data.kind : null;
  const raw = kind ? data.id : data.uid;
  const id = typeof raw === "string" ? raw.trim() : "";
  if (!id) throw new HttpsError("invalid-argument", "Which account?");
  if (id === caller.uid) throw new HttpsError("failed-precondition", "You can't remove your own login.");

  const db = admin.firestore();
  const userRef = db.collection("users").doc(id);
  const user = (await userRef.get()).data();
  const role = kind ?? (typeof user?.role === "string" ? user.role : "");
  const recordCollection = role === "distributor" ? "distributors" : role === "dealer" ? "dealers" : null;
  const recordRef = recordCollection ? db.collection(recordCollection).doc(id) : null;
  const record = recordRef ? (await recordRef.get()).data() : undefined;
  if (!user && !record) throw new HttpsError("not-found", "That account doesn't exist.");

  if (role === "distributor") {
    const dealers = await db.collection("dealers").where("distributorId", "==", id).get();
    const left = dealers.docs.filter((d) => d.data().deleted !== true).length;
    if (left > 0) throw new HttpsError("failed-precondition", `This distributor still has ${left} dealer${left === 1 ? "" : "s"}. Remove ${left === 1 ? "it" : "them"} first.`);
  }

  // The login first: deleted even if a record write fails, and a retry finishes the rest.
  try {
    await admin.auth().deleteUser(id);
  } catch (error) {
    if ((error as {code?: string}).code !== "auth/user-not-found") throw error;
  }

  const softDelete = {deleted: true, isActive: false, deletedAt: FieldValue.serverTimestamp(), deletedBy: caller.uid};
  const batch = db.batch();
  if (user) batch.set(userRef, softDelete, {merge: true});
  if (recordRef && record) batch.set(recordRef, softDelete, {merge: true});
  await batch.commit();
  return {success: true};
});
