/**
 * Roles and rights (Sharnya, 22 Dec 2026 — "as in Humble Campaign"): the security rules and
 * the Cloud Functions both go by an account's role (built-in or made by an Admin) plus its
 * own extra rights. office/core/src/rights.ts is the list; these check the real rules and
 * a real function (saveEntity needs "customers"; recordStockMovements needs "stock").
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc } from "firebase/firestore";
import { adminAuth, adminDb, as, closeClients, denied, rejectsWith, seedStaff, STAFF } from "./helpers.mjs";

const ROLE = "test-rights-clerk";
const CLERK = { uid: "t-clerk", email: "clerk@technofluid.test", name: "Test Clerk" };
let admin, accounts, clerk;
let n = 0;
const rid = () => `test-rgt-${process.pid}-${Date.now()}-${n++}`;
const role = (over = {}) => ({ name: "Clerk", rights: ["customers"], saleChangeDays: null, purchaseChangeDays: null, deleted: false, updatedAt: serverTimestamp(), updatedBy: { uid: STAFF.admin.uid, name: STAFF.admin.name }, ...over });
const party = { name: "TEST RGT Party", kinds: ["customer"], phones: [], email: null, gstin: null, address: { line1: "GT Road", line2: "", city: "Karnal", district: "Karnal", pincode: "132001", stateCode: "06" }, priceTier: "Dealer", creditLimitPaise: null, notes: null };
const readOne = (db, col) => getDocs(query(collection(db, col), limit(1)));

async function cleanUp() {
  await adminDb.doc(`officeRoles/${ROLE}`).delete();
  await adminDb.doc("officeRoles/accounts").delete();
  const ents = await adminDb.collection("entities").where("name", "==", party.name).get();
  await Promise.all(ents.docs.map((d) => d.ref.delete()));
}

before(async () => {
  await seedStaff();
  await cleanUp();
  await adminAuth.deleteUser(CLERK.uid).catch(() => {});
  await adminAuth.createUser({ uid: CLERK.uid, email: CLERK.email, password: "technofluid123", displayName: CLERK.name });
  await adminDb.doc(`users/${CLERK.uid}`).set({ email: CLERK.email, name: CLERK.name, role: ROLE, status: "approved", isActive: true, deleted: false });
  STAFF.clerk = { ...CLERK, role: ROLE };
  [admin, accounts, clerk] = await Promise.all([as("admin"), as("accounts"), as("clerk")]);
});

after(async () => {
  await cleanUp();
  await adminDb.doc(`users/${CLERK.uid}`).delete();
  await adminAuth.deleteUser(CLERK.uid).catch(() => {});
  delete STAFF.clerk;
  await closeClients();
});

describe("saving roles", () => {
  test("only an Admin saves a role, with known rights only; Admin itself can't be saved", async () => {
    await denied(setDoc(doc(accounts.db, "officeRoles", ROLE), role()));
    await denied(setDoc(doc(admin.db, "officeRoles", ROLE), role({ rights: ["customers", "bogus"] })));
    await denied(setDoc(doc(admin.db, "officeRoles", ROLE), role({ saleChangeDays: 1000 })));
    await denied(setDoc(doc(admin.db, "officeRoles", "admin"), role()));
    await setDoc(doc(admin.db, "officeRoles", ROLE), role());
    assert.equal((await adminDb.doc(`officeRoles/${ROLE}`).get()).data().name, "Clerk");
  });
});

describe("a role an Admin made", () => {
  test("reads and calls only what its rights allow", async () => {
    await readOne(clerk.db, "entities");
    await denied(readOne(clerk.db, "sales"));
    await denied(readOne(clerk.db, "product_prices"));
    await denied(readOne(clerk.db, "stockCosts"));
    const r = await clerk.call("saveEntity", { requestId: rid(), input: party });
    assert.ok(r.entityId);
    await rejectsWith(clerk.call("recordStockMovements", { requestId: rid(), journalDate: "2026-12-22", lines: [] }), "permission-denied");
  });

  test("extra rights for one person add to the role", async () => {
    await adminDb.doc(`users/${CLERK.uid}`).update({ extraRights: ["prices"] });
    await readOne(clerk.db, "product_prices");
    await adminDb.doc(`users/${CLERK.uid}`).update({ extraRights: [] });
    await denied(readOne(clerk.db, "product_prices"));
  });

  test("a removed role gives no access at all", async () => {
    await adminDb.doc(`officeRoles/${ROLE}`).update({ deleted: true });
    await denied(readOne(clerk.db, "entities"));
    await rejectsWith(clerk.call("saveEntity", { requestId: rid(), input: party }), "permission-denied");
    await adminDb.doc(`officeRoles/${ROLE}`).update({ deleted: false });
  });
});

describe("switching a login off", () => {
  test("Admin only; disabled in Firebase Auth AND users/{uid}; can't sign in; back on works; never yourself", async () => {
    await rejectsWith(accounts.call("setOfficeAccountActive", { uid: CLERK.uid, active: false }), "permission-denied");
    await rejectsWith(admin.call("setOfficeAccountActive", { uid: STAFF.admin.uid, active: false }), "failed-precondition", /your own/);
    await admin.call("setOfficeAccountActive", { uid: CLERK.uid, active: false });
    assert.equal((await adminAuth.getUser(CLERK.uid)).disabled, true);
    assert.equal((await adminDb.doc(`users/${CLERK.uid}`).get()).data().isActive, false);
    await assert.rejects(as("clerk"), /user-disabled/);
    await admin.call("setOfficeAccountActive", { uid: CLERK.uid, active: true });
    assert.equal((await adminAuth.getUser(CLERK.uid)).disabled, false);
    assert.equal((await adminDb.doc(`users/${CLERK.uid}`).get()).data().isActive, true);
    await as("clerk");
  });
});

describe("built-in roles", () => {
  test("work from their defaults until saved; a saved Accounts role replaces them", async () => {
    await readOne(accounts.db, "sales");
    await setDoc(doc(admin.db, "officeRoles", "accounts"), role({ name: "Accounts", rights: ["customers"] }));
    await denied(readOne(accounts.db, "sales"));
    await adminDb.doc("officeRoles/accounts").delete();
    await readOne(accounts.db, "sales");
  });

  test("the website's roles never get office rights", async () => {
    const d = await as("distributor");
    await denied(readOne(d.db, "officeRoles"));
    await denied(readOne(d.db, "entities"));
  });
});
