// File: frontend/lib/services/dealerService.ts
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";

import { COLLECTIONS } from "@/lib/constants";
import { db } from "@/lib/firebase";
import { mobileDigits } from "@/lib/validation/contact";
import type { CreateDealerInput, Dealer } from "@/types/dealer";

function mapDealer(d: QueryDocumentSnapshot): Dealer {
  const x = d.data();
  return {
    id: d.id,
    name: String(x.name ?? ""),
    phone: String(x.phone ?? ""),
    email: String(x.email ?? ""),
    gstNumber: x.gstNumber ? String(x.gstNumber) : undefined,
    address: x.address ? String(x.address) : undefined,
    pincode: x.pincode ? String(x.pincode) : undefined,
    distributorId: String(x.distributorId ?? ""),
    distributorName: String(x.distributorName ?? ""),
    salespersonId: String(x.salespersonId ?? ""),
    status: x.status === "approved" ? "approved" : "pending",
    isActive: Boolean(x.isActive),
    createdBy: String(x.createdBy ?? ""),
    createdAt: x.createdAt ?? null,
  };
}

/** Which dealers to show: all (Admin), one distributor's, or the dealers under a salesperson's distributors. */
export type DealerScope = { all: true } | { distributorId: string } | { salespersonId: string };

export function subscribeDealers(scope: DealerScope, onChange: (dealers: Dealer[]) => void, onError?: (e: Error) => void): Unsubscribe {
  // Deleted dealers are left out here, not in the query, so no extra Firestore index is needed.
  const filters: QueryConstraint[] = [];
  if ("distributorId" in scope) filters.push(where("distributorId", "==", scope.distributorId));
  if ("salespersonId" in scope) filters.push(where("salespersonId", "==", scope.salespersonId));
  return onSnapshot(
    query(collection(db, COLLECTIONS.DEALERS), ...filters),
    (snap) => onChange(snap.docs.filter((d) => d.data().deleted !== true).map(mapDealer).sort((a, b) => a.name.localeCompare(b.name))),
    (e) => onError?.(e),
  );
}

/** Adds a dealer, always pending and inactive; only an Admin approves (approveAccount). */
export async function createDealer(input: CreateDealerInput): Promise<string> {
  const ref = doc(collection(db, COLLECTIONS.DEALERS));
  const name = input.name.trim();
  await setDoc(ref, {
    name,
    nameLower: name.toLowerCase(),
    phone: mobileDigits(input.phone),
    email: input.email.trim().toLowerCase(),
    ...(input.gstNumber?.trim() ? { gstNumber: input.gstNumber.trim().toUpperCase() } : {}),
    ...(input.address?.trim() ? { address: input.address.trim() } : {}),
    ...(input.pincode?.trim() ? { pincode: input.pincode.trim() } : {}),
    distributorId: input.distributorId,
    distributorName: input.distributorName,
    salespersonId: input.salespersonId,
    status: "pending",
    isActive: false,
    deleted: false,
    authCreated: false,
    createdBy: input.createdBy,
    approvedBy: null,
    approvedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

/** A distributor's name and who added it (a new dealer under it carries both). */
export type DealerEdit = { name: string; phone: string; email?: string; gstNumber: string; address: string; pincode: string };

/**
 * An Admin edits a dealer. The login email of an approved dealer is their sign-in, so it
 * only changes while they are pending. An approved dealer's account name and phone follow.
 */
export async function updateDealer(dealer: Dealer, edit: DealerEdit): Promise<void> {
  const name = edit.name.trim();
  const phone = mobileDigits(edit.phone);
  const batch = writeBatch(db);
  batch.update(doc(db, COLLECTIONS.DEALERS, dealer.id), {
    name,
    nameLower: name.toLowerCase(),
    phone,
    ...(dealer.status === "pending" && edit.email !== undefined ? { email: edit.email.trim().toLowerCase() } : {}),
    gstNumber: edit.gstNumber.trim().toUpperCase(),
    address: edit.address.trim(),
    pincode: edit.pincode.trim(),
    updatedAt: serverTimestamp(),
  });
  if (dealer.status === "approved") batch.update(doc(db, COLLECTIONS.USERS, dealer.id), { name, phone, updatedAt: serverTimestamp() });
  await batch.commit();
}

/** A dealer's own record (they may read only their own). */
export async function getOwnDealer(uid: string): Promise<{ salespersonId: string; distributorId: string; distributorName: string } | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.DEALERS, uid));
  const x = snap.data();
  return x ? { salespersonId: String(x.salespersonId ?? ""), distributorId: String(x.distributorId ?? ""), distributorName: String(x.distributorName ?? "") } : null;
}

export async function getDistributorForDealer(distributorId: string): Promise<{ name: string; createdBy: string } | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.DISTRIBUTORS, distributorId));
  if (!snap.exists()) return null;
  return { name: String(snap.data().name ?? ""), createdBy: String(snap.data().createdBy ?? "") };
}
