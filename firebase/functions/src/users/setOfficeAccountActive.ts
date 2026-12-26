import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRole} from "../auth/requireRole";

/**
 * Switch an office login off or on (Admin only; Sharnya, 22 Dec 2026). Both places at once:
 *  - Firebase Auth: the login is disabled (they can't sign in at all) and, when switched off,
 *    its sessions are revoked so a signed-in app can't refresh;
 *  - users/{uid}: isActive (the app signs them out straight away; rules and functions refuse).
 * Auth first, then the record — a retry repairs a half-done call. Never your own login, never a
 * website account (salespeople and distributors are managed on the website). Nothing is deleted.
 */
export const setOfficeAccountActive = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const uid = typeof request.data?.uid === "string" ? request.data.uid.trim() : "";
  const active = request.data?.active;
  if (!uid || typeof active !== "boolean") throw new HttpsError("invalid-argument", "Which login, and on or off?");
  if (uid === caller.uid) throw new HttpsError("failed-precondition", "You can't switch off your own login.");

  const ref = admin.firestore().collection("users").doc(uid);
  const user = (await ref.get()).data();
  if (!user || user.deleted === true) throw new HttpsError("not-found", "That login doesn't exist.");
  if (user.role === "salesperson" || user.role === "distributor" || user.role === "dealer") {
    throw new HttpsError("failed-precondition", "Website accounts are switched on and off on the website.");
  }

  try {
    await admin.auth().updateUser(uid, {disabled: !active});
    if (!active) await admin.auth().revokeRefreshTokens(uid);
  } catch (e) {
    if ((e as {code?: string}).code !== "auth/user-not-found") throw e;
    // No sign-in for it any more: the record still follows.
  }
  await ref.update({
    isActive: active,
    status: "approved",
    updatedAt: FieldValue.serverTimestamp(),
    [active ? "reactivatedBy" : "deactivatedBy"]: {uid: caller.uid, name: caller.name, at: FieldValue.serverTimestamp()},
  });
  return {uid, active};
});
