import { FirebaseError } from "firebase/app";
import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch, type DocumentData, type Unsubscribe } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { mobileOf, segmentOf, type AccountDetails, type DistributorSegment } from "@technofluid/core";
import { db, functions } from "@/lib/firebase";
import { logError } from "@/lib/log";
import { friendlyError } from "./callErrors";

/**
 * Distributors, dealers and salespeople — the website's accounts, managed from the office app
 * (Sharnya, 29 Dec 2026: the website's Admin side moves here). Admin only.
 *
 *  - Details are written directly (the rules let an Admin); approving, switching a login off
 *    or on, and removing go through Cloud Functions (approveAccount, setOfficeAccountActive,
 *    deleteUser), which check the caller again.
 *  - A new distributor or dealer starts "pending" with no login. Approving makes the login
 *    with the password the Admin sets, sent on WhatsApp (26 Dec 2026). A distributor who
 *    signed up on the website already has their own password.
 *  - Removed records are only marked deleted (orders keep their names).
 */

/** Where people sign in on the website (in the WhatsApp message after approving). */
export const WEBSITE_LOGIN_URL = "https://technofluid-lubricants.vercel.app/login";

export type AccountStatus = "pending" | "approved";

interface AccountBase extends AccountDetails {
  id: string;
  status: AccountStatus;
  /** Can sign in now (approved and switched on). */
  isActive: boolean;
  createdBy: string;
  createdAt: Date | null;
}

export interface WebsiteDistributor extends AccountBase {
  segment: DistributorSegment | null;
  servicePincodes: string[];
  /** Signed up on the website with their own password (no password to set when approving). */
  ownLogin: boolean;
}

export interface WebsiteDealer extends AccountBase {
  distributorId: string;
  distributorName: string;
  salespersonId: string;
}

export interface Salesperson {
  id: string;
  name: string;
  email: string;
  phone: string;
  isActive: boolean;
  createdAt: Date | null;
}

const date = (x: unknown): Date | null =>
  x && typeof (x as { toDate?: () => Date }).toDate === "function" ? (x as { toDate: () => Date }).toDate() : null;
const str = (x: unknown): string => (typeof x === "string" ? x : x == null ? "" : String(x));

function base(id: string, d: DocumentData): AccountBase {
  return {
    id,
    name: str(d.name),
    // Some older records kept "+91…": shown as the 10 digits.
    phone: mobileOf(str(d.phone)) ?? str(d.phone),
    email: str(d.email),
    gstNumber: str(d.gstNumber),
    address: str(d.address),
    pincode: str(d.pincode),
    status: d.status === "approved" ? "approved" : "pending",
    isActive: d.status === "approved" && d.isActive !== false,
    createdBy: str(d.createdBy),
    createdAt: date(d.createdAt),
  };
}

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

export function toDistributor(id: string, d: DocumentData): WebsiteDistributor {
  return {
    ...base(id, d),
    segment: segmentOf(d.distributorType),
    servicePincodes: Array.isArray(d.servicePincodes) ? d.servicePincodes.filter((p: unknown): p is string => typeof p === "string") : [],
    ownLogin: d.authCreated !== false,
  };
}

export function toDealer(id: string, d: DocumentData): WebsiteDealer {
  return { ...base(id, d), distributorId: str(d.distributorId), distributorName: str(d.distributorName), salespersonId: str(d.salespersonId) };
}

/** Every distributor (not removed). Read whole: some older ones have no `deleted` field at all. */
export function watchDistributors(onChange: (rows: WebsiteDistributor[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "distributors"),
    (snap) => onChange(snap.docs.filter((x) => x.data().deleted !== true).map((x) => toDistributor(x.id, x.data({ serverTimestamps: "estimate" }))).sort(byName)),
    onError,
  );
}

export function watchDealers(onChange: (rows: WebsiteDealer[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, "dealers"),
    (snap) => onChange(snap.docs.filter((x) => x.data().deleted !== true).map((x) => toDealer(x.id, x.data({ serverTimestamps: "estimate" }))).sort(byName)),
    onError,
  );
}

export function watchSalespeople(onChange: (rows: Salesperson[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, "users"), where("role", "==", "salesperson")),
    (snap) =>
      onChange(
        snap.docs
          .filter((x) => x.data().deleted !== true)
          .map((x) => {
            const d = x.data({ serverTimestamps: "estimate" });
            return { id: x.id, name: str(d.name), email: str(d.email), phone: mobileOf(str(d.phone)) ?? str(d.phone), isActive: d.isActive !== false && d.status === "approved", createdAt: date(d.createdAt) };
          })
          .sort(byName),
      ),
    onError,
  );
}

function saveError(e: unknown): Error {
  if (e instanceof FirebaseError && e.code === "permission-denied") return new Error("Only an Admin can change website accounts.");
  if (e instanceof FirebaseError && e.code === "unavailable") return new Error("You're offline. Changes can only be saved when the internet is back.");
  logError("Saving a website account failed", e);
  return new Error("Couldn't save. Try again.");
}

async function call<Req, Res>(name: string, data: Req): Promise<Res> {
  try {
    return (await httpsCallable<Req, Res>(functions, name)(data)).data;
  } catch (e) {
    throw new Error(await friendlyError(e));
  }
}

const detailFields = (v: AccountDetails) => ({
  name: v.name,
  nameLower: v.name.toLowerCase(),
  phone: v.phone,
  gstNumber: v.gstNumber,
  address: v.address,
  pincode: v.pincode,
});

/** A new distributor: pending, no login yet (approve it to make the login). */
export async function addDistributor(v: AccountDetails, segment: DistributorSegment | null, servicePincodes: string[], by: { uid: string }): Promise<string> {
  const ref = doc(collection(db, "distributors"));
  try {
    await setDoc(ref, {
      ...detailFields(v),
      email: v.email,
      ...(segment ? { distributorType: segment } : {}),
      servicePincodes,
      status: "pending",
      isActive: false,
      deleted: false,
      authCreated: false,
      createdBy: by.uid,
      approvedBy: null,
      approvedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    throw saveError(e);
  }
  return ref.id;
}

/**
 * Changes a distributor. The email is the login ID, so it changes only while pending; an
 * approved distributor's account name and phone follow.
 */
export async function updateDistributor(d: WebsiteDistributor, v: AccountDetails, segment: DistributorSegment | null, servicePincodes: string[]): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, "distributors", d.id), {
    ...detailFields(v),
    ...(d.status === "pending" ? { email: v.email } : {}),
    distributorType: segment,
    servicePincodes,
    updatedAt: serverTimestamp(),
  });
  if (d.status === "approved") batch.set(doc(db, "users", d.id), { name: v.name, phone: v.phone, updatedAt: serverTimestamp() }, { merge: true });
  try {
    await batch.commit();
  } catch (e) {
    throw saveError(e);
  }
}

/** A new dealer under a distributor: pending, no login yet. */
export async function addDealer(v: AccountDetails, distributor: WebsiteDistributor, by: { uid: string }): Promise<string> {
  const ref = doc(collection(db, "dealers"));
  try {
    await setDoc(ref, {
      ...detailFields(v),
      email: v.email,
      distributorId: distributor.id,
      distributorName: distributor.name,
      // The salesperson who added the distributor sees its dealers (the rules check it).
      salespersonId: distributor.createdBy,
      status: "pending",
      isActive: false,
      deleted: false,
      authCreated: false,
      createdBy: by.uid,
      approvedBy: null,
      approvedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    throw saveError(e);
  }
  return ref.id;
}

export async function updateDealer(d: WebsiteDealer, v: AccountDetails): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, "dealers", d.id), { ...detailFields(v), ...(d.status === "pending" ? { email: v.email } : {}), updatedAt: serverTimestamp() });
  if (d.status === "approved") batch.set(doc(db, "users", d.id), { name: v.name, phone: v.phone, updatedAt: serverTimestamp() }, { merge: true });
  try {
    await batch.commit();
  } catch (e) {
    throw saveError(e);
  }
}

/** A salesperson's login, signed in with this email and password (the Admin tells them). */
export async function addSalesperson(v: { name: string; email: string; phone: string; password: string }): Promise<string> {
  try {
    const { data } = await httpsCallable<Record<string, string>, { uid: string }>(functions, "createUserByAdminCallable")({ ...v, role: "salesperson" });
    return data.uid;
  } catch (e) {
    if (e instanceof FirebaseError && e.code === "functions/already-exists") throw new Error("That email already has a login. Use another email.");
    throw new Error(await friendlyError(e));
  }
}

export async function updateSalesperson(id: string, v: { name: string; phone: string }): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, "users", id), { name: v.name, phone: v.phone, updatedAt: serverTimestamp() });
  try {
    await batch.commit();
  } catch (e) {
    throw saveError(e);
  }
}

/** Approves a distributor or dealer and makes the login (a self-signed-up distributor needs no password). */
export function approveWebsiteAccount(kind: "distributor" | "dealer", id: string, password: string | null): Promise<{ loginId: string; name: string; ownPassword: boolean }> {
  return call("approveAccount", { kind, id, ...(password ? { password } : {}) });
}

/** Switches a login off (can't sign in; signed out at once) or on again. */
export function setWebsiteLoginActive(uid: string, active: boolean): Promise<{ uid: string; active: boolean }> {
  return call("setOfficeAccountActive", { uid, active });
}

/** Removes an account: the login is deleted, the record kept as removed. */
export function removeWebsiteAccount(kind: "distributor" | "dealer" | "salesperson", id: string): Promise<{ success: boolean }> {
  return call("deleteUser", kind === "salesperson" ? { uid: id } : { kind, id });
}
