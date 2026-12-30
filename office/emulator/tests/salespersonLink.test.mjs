/**
 * A salesperson links an existing distributor to themselves instead of creating it again
 * (Sharnya, 30 Dec 2026). Rules only: no Cloud Function.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { adminAuth, adminDb, closeClients, denied, seedStaff, signInWith, STAFF } from "./helpers.mjs";

const PW = "link-test-pass-1";
const SP = [
  { uid: "t-sp-link-a", email: "sp-link-a@technofluid.test", name: "Sales A" },
  { uid: "t-sp-link-b", email: "sp-link-b@technofluid.test", name: "Sales B" },
];
const dist = (id, createdBy) =>
  adminDb.doc(`distributors/${id}`).set({ name: id, email: `${id}@technofluid.test`, phone: "9812345678", gstNumber: "06AAACT1234A1Z5", status: "approved", isActive: true, deleted: false, createdBy });

before(async () => {
  await seedStaff();
  for (const s of SP) {
    await adminAuth.deleteUser(s.uid).catch(() => {});
    await adminAuth.createUser({ uid: s.uid, email: s.email, password: PW });
    await adminDb.doc(`users/${s.uid}`).set({ email: s.email, name: s.name, role: "salesperson", status: "approved", isActive: true, deleted: false });
  }
  await dist("t-link-office", STAFF.admin.uid); // made by the office
  await dist("t-link-self", "t-link-self"); // signed up itself
  await dist("t-link-other", SP[1].uid); // Sales B's
});

after(async () => {
  for (const id of ["t-link-office", "t-link-self", "t-link-other"]) await adminDb.doc(`distributors/${id}`).delete();
  for (const s of SP) {
    await adminAuth.deleteUser(s.uid).catch(() => {});
    await adminDb.doc(`users/${s.uid}`).delete();
  }
  await closeClients();
});

describe("salesperson links an existing distributor (30 Dec 2026)", () => {
  const link = async (id, extra = {}) => {
    const c = await signInWith(SP[0].email, PW);
    return updateDoc(doc(c.db, "distributors", id), { createdBy: SP[0].uid, linkedToSalespersonAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra });
  };

  test("can't change anything else while linking", async () => {
    await denied(link("t-link-office", { phone: "9000000000" }));
    await denied(link("t-link-office", { status: "pending" }));
  });

  test("links one the office made, or one that signed up itself", async () => {
    await link("t-link-office");
    await link("t-link-self");
    for (const id of ["t-link-office", "t-link-self"]) assert.equal((await adminDb.doc(`distributors/${id}`).get()).data().createdBy, SP[0].uid);
  });

  test("can't take another salesperson's distributor", async () => {
    await denied(link("t-link-other"));
    assert.equal((await adminDb.doc("distributors/t-link-other").get()).data().createdBy, SP[1].uid);
  });

  test("can't link a deleted one", async () => {
    await adminDb.doc("distributors/t-link-other").update({ createdBy: STAFF.admin.uid, deleted: true });
    await denied(link("t-link-other"));
  });
});
