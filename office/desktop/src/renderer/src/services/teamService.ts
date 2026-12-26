import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where, type DocumentData, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { sendPasswordResetEmail } from "firebase/auth";
import { FirebaseError } from "firebase/app";
import { BUILT_IN_ROLES, isRight, roleFromDoc, type Right } from "@technofluid/core";
import { auth, db, functions } from "@/lib/firebase";
import { friendlyError } from "./callErrors";

/**
 * Accounts & roles (Sharnya, 22 Dec 2026 — "as in Humble Campaign"). Admin only.
 *
 *  - Roles: officeRoles/{id} — name, rights, and how many days a sale / purchase bill may still
 *    be cancelled. Admin is fixed (every right) and has no document; Accounts and Stock &
 *    Production work from their defaults until first saved. Saved straight to Firestore: the
 *    security rules let only an Admin write, and check every field.
 *  - Accounts: users/{uid} — role + extraRights. A new login goes through the existing
 *    createUserByAdminCallable (Admin only, also used by the website); changes are written to
 *    users/{uid}, which the rules allow an Admin only. Switching a login off / on goes through
 *    setOfficeAccountActive, which also disables it in Firebase Auth.
 */

export interface OfficeRoleRow {
  id: string;
  name: string;
  rights: Right[];
  saleChangeDays: number | null;
  purchaseChangeDays: number | null;
  builtIn: boolean;
  /** Admin: every right, can't be changed. */
  fixed: boolean;
}

export interface OfficeAccount {
  uid: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  extraRights: Right[];
  active: boolean;
}

const ADMIN_ROW: OfficeRoleRow = { id: "admin", name: "Admin", rights: [], saleChangeDays: null, purchaseChangeDays: null, builtIn: true, fixed: true };
const WEBSITE_ROLES = ["salesperson", "distributor", "dealer"];

/** Every role, live: Admin first, then the two built-in ones, then the rest by name. */
export function watchOfficeRoles(onChange: (roles: OfficeRoleRow[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "officeRoles"),
    (snap) => {
      const saved = new Map(snap.docs.map((d) => [d.id, d.data()]));
      const rows: OfficeRoleRow[] = [ADMIN_ROW];
      for (const id of ["accounts", "supervisor"] as const) {
        const r = roleFromDoc(id, saved.get(id));
        if (r) rows.push({ id, ...r, rights: [...r.rights], builtIn: true, fixed: false });
      }
      const custom = snap.docs
        .filter((d) => d.id !== "accounts" && d.id !== "supervisor")
        .flatMap((d) => {
          const r = roleFromDoc(d.id, d.data());
          return r ? [{ id: d.id, ...r, rights: [...r.rights], builtIn: false, fixed: false }] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      onChange([...rows, ...custom]);
    },
    onError,
  );
}

const toAccount = (uid: string, d: DocumentData): OfficeAccount => ({
  uid,
  name: typeof d.name === "string" && d.name.trim() ? d.name : "Unnamed",
  email: typeof d.email === "string" ? d.email : "",
  phone: typeof d.phone === "string" ? d.phone : "",
  role: typeof d.role === "string" ? d.role : "",
  extraRights: Array.isArray(d.extraRights) ? d.extraRights.filter(isRight) : [],
  active: d.isActive === true && d.status === "approved",
});

/** Every office login (not the website's salespeople and distributors), live, by name. */
export function watchOfficeAccounts(onChange: (accounts: OfficeAccount[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "users"), where("role", "not-in", WEBSITE_ROLES)),
    (snap) =>
      onChange(
        snap.docs
          .filter((d) => d.data().deleted !== true)
          .map((d) => toAccount(d.id, d.data()))
          .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name)),
      ),
    onError,
  );
}

export interface RoleInput {
  name: string;
  rights: Right[];
  saleChangeDays: number | null;
  purchaseChangeDays: number | null;
}

/** Saves a role (null id = a new one). Returns its id. */
export async function saveOfficeRole(id: string | null, input: RoleInput, by: { uid: string; name: string }): Promise<string> {
  if (id === "admin") throw new Error("The Admin role always has every right.");
  const ref = id ? doc(db, "officeRoles", id) : doc(collection(db, "officeRoles"));
  const data: Record<string, unknown> = {
    name: input.name.replace(/\s+/g, " ").trim(),
    rights: [...new Set(input.rights)],
    saleChangeDays: input.saleChangeDays,
    purchaseChangeDays: input.purchaseChangeDays,
    deleted: false,
    updatedAt: serverTimestamp(),
    updatedBy: { uid: by.uid, name: by.name },
  };
  if (!id) data.createdAt = serverTimestamp();
  try {
    await setDoc(ref, data, { merge: true });
  } catch (e) {
    throw new Error(saveMessage(e));
  }
  return ref.id;
}

/** Removes a role nobody holds (kept, marked removed, so old records still name it). */
export async function removeOfficeRole(id: string, by: { uid: string; name: string }): Promise<void> {
  if (id === "admin" || id === "accounts" || id === "supervisor") throw new Error("The built-in roles can't be removed.");
  try {
    await updateDoc(doc(db, "officeRoles", id), { deleted: true, updatedAt: serverTimestamp(), updatedBy: { uid: by.uid, name: by.name } });
  } catch (e) {
    throw new Error(saveMessage(e));
  }
}

export interface NewAccountInput {
  name: string;
  email: string;
  password: string;
  phone: string;
  role: string;
  extraRights: Right[];
}

/** A new office login, signed in with this email and password (the Admin tells the person). */
export async function createOfficeAccount(input: NewAccountInput): Promise<string> {
  try {
    const call = httpsCallable<Record<string, unknown>, { uid: string }>(functions, "createUserByAdminCallable");
    const { data } = await call({ name: input.name.trim(), email: input.email.trim().toLowerCase(), password: input.password, phone: input.phone.trim(), role: input.role });
    if (input.extraRights.length) await updateDoc(doc(db, "users", data.uid), { extraRights: input.extraRights, updatedAt: serverTimestamp() });
    return data.uid;
  } catch (e) {
    if (e instanceof FirebaseError && e.code === "functions/already-exists") throw new Error("That email already has a login. Use another email, or change that account instead.");
    throw new Error(await friendlyError(e));
  }
}

export interface AccountChanges {
  name?: string;
  phone?: string;
  role?: string;
  extraRights?: Right[];
  active?: boolean;
}

/** Changes an office login: details, role, extra rights, or switching it off / on. */
export async function updateOfficeAccount(uid: string, changes: AccountChanges, by: { uid: string }): Promise<void> {
  if (changes.active === false && uid === by.uid) throw new Error("You can't switch off your own login.");
  if (changes.role !== undefined && changes.role !== "admin" && uid === by.uid) throw new Error("You can't take Admin away from yourself. Another Admin has to.");
  if (changes.active !== undefined) {
    // Switched off / on in Firebase Auth too (they can't sign in at all) — a Cloud Function, Admin only.
    try {
      await httpsCallable(functions, "setOfficeAccountActive")({ uid, active: changes.active });
    } catch (e) {
      throw new Error(await friendlyError(e));
    }
    const { active: _done, ...rest } = changes;
    void _done;
    if (Object.keys(rest).length === 0) return;
    changes = rest;
  }
  const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (changes.name !== undefined) patch.name = changes.name.replace(/\s+/g, " ").trim();
  if (changes.phone !== undefined) patch.phone = changes.phone.trim();
  if (changes.role !== undefined) patch.role = changes.role;
  if (changes.extraRights !== undefined) patch.extraRights = [...new Set(changes.extraRights)];
  try {
    await updateDoc(doc(db, "users", uid), patch);
  } catch (e) {
    throw new Error(saveMessage(e));
  }
}

/** Emails the person a link to set a new password (Firebase sends it). */
export async function sendPasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (e) {
    if (e instanceof FirebaseError && e.code === "auth/network-request-failed") throw new Error("No internet connection. Connect and try again.");
    throw new Error("The reset email couldn't be sent. Check the email address and try again.");
  }
}

/** Default rights of a built-in role, for "Reset to default". */
export function builtInDefaults(id: string): RoleInput | null {
  return id === "accounts" || id === "supervisor" ? { ...BUILT_IN_ROLES[id], rights: [...BUILT_IN_ROLES[id].rights] } : null;
}

function saveMessage(e: unknown): string {
  if (e instanceof FirebaseError && e.code === "permission-denied") return "Only an Admin can change accounts and roles.";
  if (e instanceof FirebaseError && e.code === "unavailable") return "You're offline. Changes can only be saved when the internet is back.";
  return e instanceof Error ? e.message : "Couldn't save. Try again.";
}
