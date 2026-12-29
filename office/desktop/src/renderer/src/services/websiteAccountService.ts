import { FirebaseError } from "firebase/app";
import { collection, doc, getDoc, getDocs, limit, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch, type DocumentData, type Unsubscribe } from "firebase/firestore";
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

/** Where a distributor sells (as on the website): one state and cities in it. */
export interface Territory {
  states: string[];
  districts: string[];
  cities: string[];
}

/** A product a distributor may sell (all pack sizes of one product: productId = productKey). */
export interface AssignedProduct {
  productId: string;
  productName: string;
  category: string;
}

export interface WebsiteDistributor extends AccountBase {
  segment: DistributorSegment | null;
  servicePincodes: string[];
  territory: Territory | null;
  assignedProducts: AssignedProduct[];
  /** The GSTIN of the firm it was linked to (firms collection). */
  linkedFirmId: string | null;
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
    territory:
      d.territory && typeof d.territory === "object"
        ? {
            states: Array.isArray(d.territory.states) ? d.territory.states.map(String) : [],
            districts: Array.isArray(d.territory.districts) ? d.territory.districts.map(String) : [],
            cities: Array.isArray(d.territory.cities) ? d.territory.cities.map(String) : [],
          }
        : null,
    assignedProducts: Array.isArray(d.assignedProducts)
      ? d.assignedProducts
          .filter((a: unknown) => a && typeof a === "object")
          .map((a: Record<string, unknown>) => ({ productId: str(a.productId), productName: str(a.productName), category: str(a.category) }))
      : [],
    linkedFirmId: typeof d.linkedFirmId === "string" && d.linkedFirmId ? d.linkedFirmId : null,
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

/** Distributors and dealers waiting for an Admin's approval (for Approvals). */
export function watchPendingAccounts(onChange: (rows: { distributors: WebsiteDistributor[]; dealers: WebsiteDealer[] }) => void, onError: (e: Error) => void): Unsubscribe {
  let distributors: WebsiteDistributor[] | null = null;
  let dealers: WebsiteDealer[] | null = null;
  const emit = () => distributors && dealers && onChange({ distributors, dealers });
  const a = onSnapshot(
    query(collection(db, "distributors"), where("status", "==", "pending")),
    (snap) => {
      distributors = snap.docs.filter((x) => x.data().deleted !== true).map((x) => toDistributor(x.id, x.data({ serverTimestamps: "estimate" })));
      emit();
    },
    onError,
  );
  const b = onSnapshot(
    query(collection(db, "dealers"), where("status", "==", "pending")),
    (snap) => {
      dealers = snap.docs.filter((x) => x.data().deleted !== true).map((x) => toDealer(x.id, x.data({ serverTimestamps: "estimate" })));
      emit();
    },
    onError,
  );
  return () => {
    a();
    b();
  };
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

/** Everything the distributor form saves (the same fields as the website's form, plus PIN codes). */
export interface DistributorInput {
  details: AccountDetails;
  segment: DistributorSegment | null;
  servicePincodes: string[];
  territory: Territory;
  assignedProducts: AssignedProduct[];
  linkedFirmId: string | null;
}

/** "SHARMA lubes" → "Sharma Lubes" (firm names are saved title-cased, as on the website). */
export const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());

const distributorFields = (x: DistributorInput) => ({
  ...detailFields(x.details),
  name: titleCase(x.details.name),
  nameLower: titleCase(x.details.name).toLowerCase(),
  distributorType: x.segment,
  servicePincodes: x.servicePincodes,
  territory: x.territory,
  assignedProducts: x.assignedProducts,
  linkedFirmId: x.linkedFirmId,
});

/** Keeps the firms list up to date with the distributor's firm (as the website does). Never blocks saving. */
async function upsertFirm(gstNumber: string, name: string, address: string): Promise<void> {
  try {
    const now = serverTimestamp();
    const nm = titleCase(name);
    if (gstNumber) {
      const ref = doc(db, "firms", gstNumber);
      const exists = (await getDoc(ref)).exists();
      await setDoc(ref, { gstNumber, currentName: nm, currentNameLower: nm.toLowerCase(), ...(address ? { currentAddress: address } : {}), updatedAt: now, ...(exists ? {} : { createdAt: now }) }, { merge: true });
    } else {
      const id = `noGST_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
      await setDoc(doc(db, "firms", id), { gstNumber: "", normalizedName: nm.toLowerCase().replace(/[^a-z0-9]/g, ""), currentName: nm, currentNameLower: nm.toLowerCase(), ...(address ? { currentAddress: address } : {}), createdAt: now, updatedAt: now });
    }
  } catch (e) {
    logError("Saving the distributor's firm failed", e);
  }
}

/** A new distributor: pending, no login yet (approve it to make the login). */
export async function addDistributor(x: DistributorInput, by: { uid: string }): Promise<string> {
  const ref = doc(collection(db, "distributors"));
  try {
    await setDoc(ref, {
      ...distributorFields(x),
      email: x.details.email,
      status: "pending",
      isActive: false,
      deleted: false,
      authCreated: false,
      createdBy: by.uid,
      approvedBy: null,
      approvedAt: null,
      lastLoginAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (e) {
    throw saveError(e);
  }
  await upsertFirm(x.details.gstNumber, x.details.name, x.details.address);
  return ref.id;
}

/**
 * Changes a distributor. The email is the login ID, so it changes only while pending; an
 * approved distributor's account name and phone follow.
 */
export async function updateDistributor(d: WebsiteDistributor, x: DistributorInput): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, "distributors", d.id), { ...distributorFields(x), ...(d.status === "pending" ? { email: x.details.email } : {}), updatedAt: serverTimestamp() });
  if (d.status === "approved") batch.set(doc(db, "users", d.id), { name: titleCase(x.details.name), phone: x.details.phone, updatedAt: serverTimestamp() }, { merge: true });
  try {
    await batch.commit();
  } catch (e) {
    throw saveError(e);
  }
}

/** What a GSTIN lookup found (our firms or distributors first, then the GST registry). */
export interface GstMatch {
  source: "database" | "registry";
  gstin: string;
  name: string;
  address: string | null;
  state: string | null;
  status: string | null;
  registeredOn: string | null;
}

/**
 * Looks a GSTIN up the way the website does: our firms list, then our distributors, then the GST
 * registry (verifyGST). null = not found anywhere.
 */
export async function lookupGstin(gstin: string): Promise<GstMatch | null> {
  const firm = (await getDoc(doc(db, "firms", gstin))).data();
  if (firm) return { source: "database", gstin, name: String(firm.currentName ?? firm.tradeName ?? firm.legalName ?? ""), address: (firm.currentAddress as string) ?? null, state: (firm.state as string) ?? null, status: (firm.gstStatus as string) ?? null, registeredOn: (firm.registrationDate as string) ?? null };
  const dist = (await getDocs(query(collection(db, "distributors"), where("gstNumber", "==", gstin), limit(5)))).docs.find((x) => x.data().deleted !== true)?.data();
  if (dist) return { source: "database", gstin, name: String(dist.name ?? ""), address: (dist.address as string) ?? null, state: dist.territory?.states?.[0] ?? null, status: null, registeredOn: null };
  try {
    const { data } = await httpsCallable<{ gstNumber: string }, { gstin: string; legalName: string; tradeName: string; status: string; registrationDate: string; address: string; state: string }>(functions, "verifyGST")({ gstNumber: gstin });
    return { source: "registry", gstin, name: data.tradeName || data.legalName, address: data.address || null, state: data.state || null, status: data.status || null, registeredOn: data.registrationDate || null };
  } catch (e) {
    if (e instanceof FirebaseError && e.code === "functions/not-found") return null;
    throw new Error(await friendlyError(e));
  }
}

/** Whether another distributor already covers this state / cities for any of these products (advisory). */
export async function checkCoverageConflict(input: { distributorId: string | null; states: string[]; cities: string[]; productIds: string[] }): Promise<{ conflict: boolean; withId: string | null }> {
  const { data } = await httpsCallable<Record<string, unknown>, { conflict: boolean; conflictingDistributorId?: string }>(functions, "checkTerritoryConflict")({
    ...(input.distributorId ? { distributorId: input.distributorId } : {}),
    states: input.states,
    cities: input.cities,
    assignedProductIds: input.productIds,
  });
  return { conflict: Boolean(data.conflict), withId: data.conflictingDistributorId ?? null };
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

/**
 * A salesperson's login, as on the website: made with a random password nobody sees, then a link
 * to set their own password is emailed to them.
 */
/** Makes a salesperson's login with the password the Admin chose (sent to them on WhatsApp). */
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

/** What happened to an approved distributor's customer in accounts (linked automatically). */
export type ApprovedCustomer = { how: "already" | "linked" | "created"; entityId: string; name: string; notes: string[] } | { how: "failed"; reason: string };

/**
 * Approves a distributor or dealer and makes the login (a self-signed-up distributor needs no
 * password). A distributor is linked to its customer in accounts at once (`customer`).
 */
export function approveWebsiteAccount(kind: "distributor" | "dealer", id: string, password: string | null): Promise<{ loginId: string; name: string; ownPassword: boolean; customer?: ApprovedCustomer | null }> {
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
