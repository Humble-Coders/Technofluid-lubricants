import * as admin from "firebase-admin";
import {FieldValue} from "firebase-admin/firestore";

import type {Actor} from "./common";
import {ENTITIES, checkEntityInput, checkGstin, normalizePhone} from "./entityModel";

/**
 * A website distributor's customer in accounts (29 Dec 2026). Used when an Admin approves a
 * distributor (approveAccount: linked automatically) and by "Import website distributors".
 */

/** GST state codes by the state names the website's territory picker uses (country-state-city). */
const STATE_CODE_BY_NAME: Record<string, string> = {
  "jammu and kashmir": "01", "himachal pradesh": "02", "punjab": "03", "chandigarh": "04", "uttarakhand": "05",
  "haryana": "06", "delhi": "07", "rajasthan": "08", "uttar pradesh": "09", "bihar": "10", "sikkim": "11",
  "arunachal pradesh": "12", "nagaland": "13", "manipur": "14", "mizoram": "15", "tripura": "16", "meghalaya": "17",
  "assam": "18", "west bengal": "19", "jharkhand": "20", "odisha": "21", "chhattisgarh": "22", "madhya pradesh": "23",
  "gujarat": "24", "dadra and nagar haveli and daman and diu": "26", "daman and diu": "26", "dadra and nagar haveli": "26",
  "maharashtra": "27", "karnataka": "29", "goa": "30", "lakshadweep": "31", "kerala": "32", "tamil nadu": "33",
  "puducherry": "34", "andaman and nicobar islands": "35", "telangana": "36", "andhra pradesh": "37", "ladakh": "38",
};
export const stateCodeFromName = (name: unknown): string | null =>
  typeof name === "string" ? STATE_CODE_BY_NAME[name.trim().toLowerCase()] ?? null : null;

type CheckOk = Extract<ReturnType<typeof checkEntityInput>, {ok: true}>;
export type DistributorCustomerPlan =
  | {ok: true; input: CheckOk["value"]; gstin: string | null; stateFrom: "gstin" | "territory" | "needed"; notes: string[]}
  | {ok: false; reason: string};

/**
 * The customer details from a distributor record: name, phone, email, GSTIN (and its state),
 * else the state of their territory, the address and PIN code. Bad phone / email / GSTIN are
 * left out with a note rather than stopping. priceTier: null leaves the price list to choose.
 */
export function planDistributorCustomer(d: FirebaseFirestore.DocumentData, priceTier: "Dealer" | "Distributor" | null): DistributorCustomerPlan {
  const name = String(d.name ?? "").trim();
  const notes: string[] = [];
  const phone = typeof d.phone === "string" ? normalizePhone(d.phone) : null;
  if (d.phone && !phone) notes.push(`Phone "${d.phone}" left out (not a 10-digit number)`);
  let gstin: string | null = null;
  if (typeof d.gstNumber === "string" && d.gstNumber.trim()) {
    const c = checkGstin(d.gstNumber);
    if (c.valid) gstin = c.gstin;
    else notes.push(`GSTIN "${d.gstNumber}" left out (${c.reason})`);
  }
  const territoryState = stateCodeFromName(Array.isArray(d.territory?.states) ? d.territory.states[0] : null);
  const stateCode = gstin ? gstin.slice(0, 2) : territoryState;
  const email = typeof d.email === "string" && d.email.trim() ? d.email.trim() : null;
  const pincode = typeof d.pincode === "string" && /^[1-9][0-9]{5}$/.test(d.pincode.trim()) ? d.pincode.trim() : "";
  const inputFor = (withEmail: string | null) => ({
    name,
    kinds: ["customer"],
    phones: phone ? [phone] : [],
    email: withEmail,
    gstin,
    address: {line1: typeof d.address === "string" ? d.address.slice(0, 300) : "", pincode, stateCode},
    priceTier,
    creditLimitPaise: null,
    notes: null,
  });
  let check = checkEntityInput(inputFor(email), {allowMissingState: true});
  // A bad email shouldn't stop it: drop it and say so.
  if (!check.ok && email && check.errors.every((e) => e.field === "email")) {
    notes.push(`Email "${email}" left out (doesn't look right)`);
    check = checkEntityInput(inputFor(null), {allowMissingState: true});
  }
  if (!check.ok) return {ok: false, reason: check.errors.map((e) => e.message).join(" ")};
  const stateFrom = gstin ? "gstin" : stateCode ? "territory" : "needed";
  if (stateFrom === "needed") notes.push("State needed. No valid GSTIN or territory to take it from");
  if (!priceTier) notes.push("Price list not chosen yet");
  return {ok: true, input: check.value, gstin, stateFrom, notes};
}

/** The fields of a new customer entity made from a distributor (before createdAt/updatedAt). */
export function newCustomerDoc(distributorId: string, input: CheckOk["value"], notes: string[], by: Actor): Record<string, unknown> {
  return {
    ...input,
    nameLower: input.name.toLowerCase(),
    gstVerified: null,
    distributorId,
    isWalkIn: false,
    isActive: true,
    deleted: false,
    opening: null,
    importNotes: notes,
    syncStatus: "PENDING",
    hlCustomerId: null,
    hlAccountId: null,
    hlSyncedAt: null,
    hlSyncError: null,
    syncAttempts: 0,
    createdBy: by,
    updatedBy: by,
  };
}

export type DistributorCustomerResult =
  | {how: "already" | "linked" | "created"; entityId: string; name: string; notes: string[]}
  | {how: "failed"; reason: string};

/**
 * Makes sure an approved distributor has its customer in accounts: keeps the one already linked;
 * else links an existing customer with the same GSTIN that isn't linked to anyone; else makes a
 * new customer (price list: the distributor's own tier, else Distributor). Never throws.
 */
export async function ensureDistributorCustomer(distributorId: string, by: Actor): Promise<DistributorCustomerResult> {
  const db = admin.firestore();
  try {
    const d = (await db.collection("distributors").doc(distributorId).get()).data();
    if (!d) return {how: "failed", reason: "The distributor doesn't exist."};
    const tier = d.priceTier === "Dealer" || d.priceTier === "Distributor" ? d.priceTier : "Distributor";
    const plan = planDistributorCustomer(d, tier);
    if (!plan.ok) return {how: "failed", reason: plan.reason};

    return await db.runTransaction(async (tx): Promise<DistributorCustomerResult> => {
      const linked = (await tx.get(db.collection(ENTITIES).where("distributorId", "==", distributorId))).docs.find((x) => x.data().deleted !== true);
      if (linked) return {how: "already", entityId: linked.id, name: String(linked.data().name ?? ""), notes: []};
      const now = FieldValue.serverTimestamp();
      if (plan.gstin) {
        const same = (await tx.get(db.collection(ENTITIES).where("gstin", "==", plan.gstin))).docs.filter((x) => x.data().deleted !== true);
        const free = same.find((x) => !x.data().distributorId && (x.data().kinds ?? []).includes("customer"));
        if (free) {
          tx.update(free.ref, {distributorId, updatedAt: now, updatedBy: by});
          tx.create(free.ref.collection("history").doc(), {at: now, by, action: "update", changes: {distributorId: {from: null, to: distributorId}}, reason: "Linked to the website distributor when approved"});
          return {how: "linked", entityId: free.id, name: String(free.data().name ?? ""), notes: []};
        }
        if (same.length) return {how: "failed", reason: `GSTIN ${plan.gstin} is already used by ${String(same[0].data().name ?? "another entry")}.`};
      }
      const ref = db.collection(ENTITIES).doc();
      tx.create(ref, {...newCustomerDoc(distributorId, plan.input, plan.notes, by), createdAt: now, updatedAt: now});
      tx.create(ref.collection("history").doc(), {at: now, by, action: "create", changes: {}, reason: "Made from the website distributor when approved"});
      return {how: "created", entityId: ref.id, name: plan.input.name, notes: plan.notes};
    });
  } catch (e) {
    return {how: "failed", reason: e instanceof Error ? e.message : String(e)};
  }
}
