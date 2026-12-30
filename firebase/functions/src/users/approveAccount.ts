import {logger} from "firebase-functions";
import * as admin from "firebase-admin";
import {onCall} from "../logging/log";
import {FieldValue} from "firebase-admin/firestore";
import {HttpsError} from "firebase-functions/v2/https";

import {requireRole} from "../auth/requireRole";
import {ensureDistributorCustomer} from "../entities/distributorCustomer";

/**
 * Admin approves a distributor or a dealer and sets their password (26 Dec 2026: the Admin
 * sends the login ID and password on WhatsApp; no email link).
 *
 * The login is created with the SAME id as the record (distributors/{id} or dealers/{id}),
 * so nothing linked to it — orders, dealers under a distributor — is orphaned, and no field
 * of the record is lost. users/{id} gets the role; only this function (Admin SDK) writes it.
 *
 * A distributor who signed up on the website already chose a password (their login exists):
 * they are approved without one (29 Dec 2026, office app), and the answer says so.
 *
 * An approved distributor is linked to its customer in accounts at once (29 Dec 2026): the
 * one already linked, else a customer with the same GSTIN, else a new one. If that fails the
 * approval still stands and the answer says why (Import website distributors can retry).
 */

export const MIN_PASSWORD_LENGTH = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const bad = (message: string, code?: string): never => {
  throw new HttpsError("invalid-argument", message, code ? {code} : undefined);
};

export const approveAccount = onCall({region: "us-central1"}, async (request) => {
  const caller = await requireRole(request, ["admin"]);
  const d = (request.data ?? {}) as Record<string, unknown>;
  const kind = d.kind === "dealer" ? "dealer" : d.kind === "distributor" ? "distributor" : null;
  if (!kind) bad("Say whether this is a distributor or a dealer.");
  const id = typeof d.id === "string" ? d.id.trim() : "";
  if (!id) bad("Which account?");
  const password = typeof d.password === "string" ? d.password : "";

  const db = admin.firestore();
  const ref = db.collection(kind === "dealer" ? "dealers" : "distributors").doc(id);
  const rec = (await ref.get()).data();
  if (!rec || rec.deleted === true) throw new HttpsError("not-found", `That ${kind} doesn't exist.`);
  if (rec.status === "approved" && rec.authCreated !== false) throw new HttpsError("failed-precondition", `This ${kind} is already approved.`);

  // The record's id becomes (or is) the login's id. Never touch a login that belongs to
  // someone else (30 Dec 2026, H1): only one made for this same record, still waiting.
  const user = (await db.collection("users").doc(id).get()).data();
  const sameAccount = !user || (user.role === kind && user.status !== "approved");
  if (!sameAccount) {
    logger.warn("approveAccount: id belongs to another login", {kind: "access", id, recordKind: kind, userRole: user?.role ?? null});
    throw new HttpsError("failed-precondition", `This ${kind} record can't be approved: its id belongs to another login. Remove it and add the ${kind} again.`, {code: "ID_IN_USE"});
  }

  // Signed up on the website with their own password: approve, no password needed.
  if (kind === "distributor" && rec.authCreated !== false) {
    const login = await admin.auth().getUser(id).catch(() => null);
    if (!login) throw new HttpsError("failed-precondition", "This distributor's own login is missing. Ask them to sign up again.");
    // A sign-up writes its own users record as a pending distributor first.
    if (!user) throw new HttpsError("failed-precondition", "This sign-up isn't complete. Ask them to sign up again.");
    await admin.auth().updateUser(id, {disabled: false});
    const now = FieldValue.serverTimestamp();
    const approval = {status: "approved", isActive: true, approvedBy: caller.uid, approvedAt: now, updatedAt: now};
    const batch = db.batch();
    batch.set(ref, approval, {merge: true});
    batch.set(db.collection("users").doc(id), {...approval, role: "distributor", deleted: false}, {merge: true});
    await batch.commit();
    const customer = await ensureDistributorCustomer(id, {uid: caller.uid, name: caller.name});
    return {loginId: login.email ?? String(rec.email ?? ""), name: String(rec.name ?? ""), ownPassword: true, customer};
  }
  if (password.length < MIN_PASSWORD_LENGTH || /\s/.test(password)) bad(`The password needs at least ${MIN_PASSWORD_LENGTH} characters and no spaces.`, "BAD_PASSWORD");
  const email = typeof rec.email === "string" ? rec.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email)) throw new HttpsError("failed-precondition", `This ${kind} has no valid email to log in with. Add one first.`);
  const name = String(rec.name ?? "");

  // A dealer's distributor must itself be approved.
  let distributor: {id: string; name: string} | null = null;
  if (kind === "dealer") {
    const distId = String(rec.distributorId ?? "");
    const dist = distId ? (await db.collection("distributors").doc(distId).get()).data() : undefined;
    if (!dist || dist.deleted === true) throw new HttpsError("failed-precondition", "This dealer's distributor doesn't exist any more.");
    if (dist.status !== "approved") throw new HttpsError("failed-precondition", `Approve the distributor ${String(dist.name ?? "")} first.`);
    distributor = {id: distId, name: String(dist.name ?? "")};
  }

  // The login, with the record's own id.
  const existing = await admin.auth().getUser(id).catch(() => null);
  // A login with this id but no users record: only an earlier, half-finished approval of this
  // same record (same email) may be finished; anything else is someone else's login.
  if (existing && !user && (existing.email ?? "").toLowerCase() !== email) {
    throw new HttpsError("failed-precondition", `This ${kind} record can't be approved: its id belongs to another login. Remove it and add the ${kind} again.`, {code: "ID_IN_USE"});
  }
  try {
    if (existing) await admin.auth().updateUser(id, {email, password, displayName: name, disabled: false});
    else await admin.auth().createUser({uid: id, email, password, displayName: name});
  } catch (e) {
    const code = (e as {code?: string}).code;
    if (code === "auth/email-already-exists") throw new HttpsError("already-exists", `Another login already uses ${email}. Use a different email for this ${kind}.`);
    if (code === "auth/invalid-password") bad(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`, "BAD_PASSWORD");
    throw new HttpsError("internal", "Couldn't create the login. Please try again.");
  }

  const now = FieldValue.serverTimestamp();
  const approval = {status: "approved", isActive: true, authCreated: true, approvedBy: caller.uid, approvedAt: now, updatedAt: now};
  const batch = db.batch();
  batch.set(ref, {...approval, email}, {merge: true});
  batch.set(db.collection("users").doc(id), {
    email, name, phone: String(rec.phone ?? ""),
    role: kind,
    status: "approved", isActive: true, deleted: false,
    ...(distributor ? {dealerId: id, distributorId: distributor.id, distributorName: distributor.name} : {}),
    createdBy: rec.createdBy ?? null,
    approvedBy: caller.uid, approvedAt: now,
    createdAt: rec.createdAt ?? now, updatedAt: now,
  }, {merge: true});
  await batch.commit();
  const customer = kind === "distributor" ? await ensureDistributorCustomer(id, {uid: caller.uid, name: caller.name}) : null;
  return {loginId: email, name, ownPassword: false, customer};
});
