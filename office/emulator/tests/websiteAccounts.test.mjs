/**
 * Website accounts managed from the office app (29 Dec 2026): approving a distributor who
 * signed up with their own password, switching website logins off and on, removing
 * distributors/dealers/salespeople, and who may set a distributor's PIN codes.
 *
 *   npm run test:emulator
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { doc, setDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { adminAuth, adminDb, as, closeClients, denied, newSignup, rejectsWith, seedStaff, signedOut, signInWith } from "./helpers.mjs";
import { createHash } from "node:crypto";

const PASSWORD = "technofluid123"; // emulator-only
let admin, accounts, sp;

const record = (over = {}) => ({ name: "Test", phone: "9876500001", email: "x@technofluid.test", status: "pending", isActive: false, deleted: false, authCreated: false, createdBy: "t-admin", approvedBy: null, approvedAt: null, createdAt: new Date(), ...over });

before(async () => {
  await seedStaff();
  admin = await as("admin");
  accounts = await as("accounts");
  sp = await newSignup("t-wa-sales@technofluid.test");
  await adminDb.doc(`users/${sp.uid}`).set({ email: "t-wa-sales@technofluid.test", name: "WA Sales", role: "salesperson", status: "approved", isActive: true, deleted: false });
});

after(async () => {
  await closeClients();
});

describe("website accounts from the office app", () => {
  test("a distributor who signed up with their own password is approved without one", async () => {
    const self = await newSignup("t-wa-self@technofluid.test");
    await adminDb.doc(`distributors/${self.uid}`).set(record({ name: "Self Signup", email: "t-wa-self@technofluid.test", authCreated: true, createdBy: self.uid }));
    await adminDb.doc(`users/${self.uid}`).set({ email: "t-wa-self@technofluid.test", name: "Self Signup", role: "distributor", status: "pending", isActive: false, deleted: false });
    await rejectsWith(accounts.call("approveAccount", { kind: "distributor", id: self.uid }), "permission-denied");
    const r = await admin.call("approveAccount", { kind: "distributor", id: self.uid });
    assert.deepEqual({ ...r, customer: undefined }, { loginId: "t-wa-self@technofluid.test", name: "Self Signup", ownPassword: true, customer: undefined });
    assert.equal(r.customer.how, "created");
    const u = (await adminDb.doc(`users/${self.uid}`).get()).data();
    assert.equal(u.status, "approved");
    assert.equal(u.isActive, true);
    // Their own password still works.
    await signInWith("t-wa-self@technofluid.test", PASSWORD);
  });

  test("a website login is switched off and on, and its record follows", async () => {
    await adminDb.doc("distributors/t-wa-d1").set(record({ name: "Switch Dist", email: "t-wa-d1@technofluid.test" }));
    await adminAuth.deleteUser("t-wa-d1").catch(() => {});
    await admin.call("approveAccount", { kind: "distributor", id: "t-wa-d1", password: "Abcdefgh23" });
    await admin.call("setOfficeAccountActive", { uid: "t-wa-d1", active: false });
    assert.equal((await adminDb.doc("distributors/t-wa-d1").get()).data().isActive, false);
    assert.equal((await adminDb.doc("users/t-wa-d1").get()).data().isActive, false);
    assert.equal((await adminAuth.getUser("t-wa-d1")).disabled, true);
    await admin.call("setOfficeAccountActive", { uid: "t-wa-d1", active: true });
    assert.equal((await adminDb.doc("distributors/t-wa-d1").get()).data().isActive, true);
    assert.equal((await adminAuth.getUser("t-wa-d1")).disabled, false);
    await rejectsWith(accounts.call("setOfficeAccountActive", { uid: "t-wa-d1", active: false }), "permission-denied");
    // A salesperson too.
    await admin.call("setOfficeAccountActive", { uid: sp.uid, active: false });
    assert.equal((await adminDb.doc(`users/${sp.uid}`).get()).data().isActive, false);
    await admin.call("setOfficeAccountActive", { uid: sp.uid, active: true });
  });

  test("a distributor with dealers can't be removed; a pending record without a login can", async () => {
    await adminDb.doc("dealers/t-wa-dl1").set(record({ name: "Dealer Under", email: "t-wa-dl1@technofluid.test", distributorId: "t-wa-d1", distributorName: "Switch Dist", salespersonId: "t-admin" }));
    await rejectsWith(admin.call("deleteUser", { kind: "distributor", id: "t-wa-d1" }), "failed-precondition", /dealer/);
    await admin.call("deleteUser", { kind: "dealer", id: "t-wa-dl1" });
    assert.equal((await adminDb.doc("dealers/t-wa-dl1").get()).data().deleted, true);
    assert.equal((await adminDb.doc("users/t-wa-dl1").get()).exists, false, "no stray account record for a dealer that never had a login");
    await admin.call("deleteUser", { kind: "distributor", id: "t-wa-d1" });
    assert.equal((await adminDb.doc("distributors/t-wa-d1").get()).data().deleted, true);
    assert.equal((await adminDb.doc("users/t-wa-d1").get()).data().deleted, true);
    await assert.rejects(adminAuth.getUser("t-wa-d1"), /no user record/i);
    await rejectsWith(accounts.call("deleteUser", { kind: "dealer", id: "t-wa-dl1" }), "permission-denied");
    await rejectsWith(admin.call("deleteUser", { uid: "t-admin" }), "failed-precondition", /own login/);
  });

  test("only the office sets the PIN codes a distributor covers", async () => {
    await adminDb.doc("distributors/t-wa-d2").set(record({ name: "Pin Dist", email: "t-wa-d2@technofluid.test", createdBy: sp.uid }));
    await denied(updateDoc(doc(sp.db, "distributors/t-wa-d2"), { servicePincodes: ["132001"], updatedAt: serverTimestamp() }));
    await updateDoc(doc(sp.db, "distributors/t-wa-d2"), { address: "GT Road", updatedAt: serverTimestamp() });
    await updateDoc(doc(admin.db, "distributors/t-wa-d2"), { servicePincodes: ["132001", "132002"], updatedAt: serverTimestamp() });
    assert.deepEqual((await adminDb.doc("distributors/t-wa-d2").get()).data().servicePincodes, ["132001", "132002"]);
  });

  test("the office adds a dealer under any distributor, pending", async () => {
    await setDoc(doc(admin.db, "dealers/t-wa-dl2"), record({ name: "Office Dealer", email: "t-wa-dl2@technofluid.test", distributorId: "t-wa-d2", distributorName: "Pin Dist", salespersonId: sp.uid, createdBy: "t-admin" }));
    await denied(setDoc(doc(admin.db, "dealers/t-wa-dl3"), record({ name: "Approved Dealer", distributorId: "t-wa-d2", distributorName: "Pin Dist", salespersonId: sp.uid, createdBy: "t-admin", status: "approved" })));
  });
});

describe("GST lookup keys (29 Dec 2026)", () => {
  test("an Admin sets a key; nobody reads it back from an app; others can't set it", async () => {
    const { getDoc: gd, setDoc: sd, doc: dc } = await import("firebase/firestore");
    const admin = await as("admin");
    const dist = await as("distributor");
    await sd(dc(admin.db, "admin_settings_private/gst"), { appyflowKey: "test-key-not-real" }, { merge: true });
    await denied(gd(dc(admin.db, "admin_settings_private/gst")));
    await denied(gd(dc(dist.db, "admin_settings_private/gst")));
    await denied(sd(dc(dist.db, "admin_settings_private/gst"), { appyflowKey: "x" }, { merge: true }));
    await adminDb.doc("admin_settings_private/gst").delete();
  });
});

describe("creating a salesperson (29 Dec 2026)", () => {
  test("an Admin makes the login with the password they chose; it signs in", async () => {
    const email = "t-wa-newsales@technofluid.test";
    await rejectsWith(accounts.call("createUserByAdminCallable", { name: "No Right", email, phone: "9876500009", password: "Abcdefgh23", role: "salesperson" }), "permission-denied");
    const r = await admin.call("createUserByAdminCallable", { name: "New Sales", email, phone: "9876500009", password: "Abcdefgh23", role: "salesperson" });
    const u = (await adminDb.doc(`users/${r.uid}`).get()).data();
    assert.equal(u.role, "salesperson");
    assert.equal(u.status, "approved");
    assert.equal(u.isActive, true);
    assert.equal(u.deleted, false);
    assert.ok(u.createdAt, "createdAt saved");
    await signInWith(email, "Abcdefgh23");
    await rejectsWith(admin.call("createUserByAdminCallable", { name: "Again", email, phone: "9876500009", password: "Abcdefgh23", role: "salesperson" }), "already-exists");
  });
});

describe("approving a distributor links its customer in accounts (29 Dec 2026)", () => {
  const entitiesOf = async (id) => (await adminDb.collection("entities").where("distributorId", "==", id).get()).docs.filter((d) => d.data().deleted !== true);

  test("no customer yet: one is made from the distributor (state from the territory, Distributor prices)", async () => {
    await adminDb.doc("distributors/t-wa-link1").set(record({ name: "Rohtak Oil House", email: "t-wa-link1@technofluid.test", phone: "9812345601", pincode: "124001", territory: { states: ["Haryana"], districts: [], cities: ["Rohtak"] } }));
    const r = await admin.call("approveAccount", { kind: "distributor", id: "t-wa-link1", password: "Abcdefgh23" });
    assert.equal(r.customer.how, "created");
    const [e] = await entitiesOf("t-wa-link1");
    assert.ok(e, "a customer is linked");
    const c = e.data();
    assert.equal(r.customer.entityId, e.id);
    assert.deepEqual(c.kinds, ["customer"]);
    assert.equal(c.name, "Rohtak Oil House");
    assert.equal(c.address.stateCode, "06");
    assert.equal(c.address.pincode, "124001");
    assert.equal(c.priceTier, "Distributor");
    assert.equal(c.deleted, false);
  });

  test("a customer with the same GSTIN that isn't linked is linked, not duplicated", async () => {
    const gstin = "06AAACL1234M1ZO";
    await adminDb.doc("entities/t-wa-existing").set({ name: "Jind Lubes (accounts)", nameLower: "jind lubes (accounts)", kinds: ["customer"], gstin, distributorId: null, isActive: true, deleted: false, address: { stateCode: "06" } });
    await adminDb.doc("distributors/t-wa-link2").set(record({ name: "Jind Lubes", email: "t-wa-link2@technofluid.test", phone: "9812345602", gstNumber: gstin }));
    const r = await admin.call("approveAccount", { kind: "distributor", id: "t-wa-link2", password: "Abcdefgh23" });
    assert.equal(r.customer.how, "linked");
    assert.equal(r.customer.entityId, "t-wa-existing");
    const linked = await entitiesOf("t-wa-link2");
    assert.deepEqual(linked.map((d) => d.id), ["t-wa-existing"]);
  });

  test("Forgot password: anyone signed out can ask; same answer for unknown emails; 3 a day per email", async () => {
    const anon = signedOut();
    const email = "t-wa-forgot@technofluid.test";
    await newSignup(email);
    const key = createHash("sha256").update(email).digest("hex").slice(0, 40);
    await adminDb.doc(`password_reset_limits/${key}`).delete();

    await rejectsWith(anon.call("sendPasswordResetEmail", { email: "not an email" }), "invalid-argument");
    // An email with no account: same answer, nothing counted.
    assert.deepEqual(await anon.call("sendPasswordResetEmail", { email: "nobody-here@technofluid.test" }), { ok: true });
    const none = createHash("sha256").update("nobody-here@technofluid.test").digest("hex").slice(0, 40);
    assert.equal((await adminDb.doc(`password_reset_limits/${none}`).get()).exists, false);

    for (let i = 0; i < 4; i++) {
      assert.deepEqual(await anon.call("sendPasswordResetEmail", { email: email.toUpperCase(), continueUrl: "http://localhost:3005/login" }), { ok: true });
    }
    // The 4th wasn't sent: the count stops at 3.
    assert.equal((await adminDb.doc(`password_reset_limits/${key}`).get()).get("count"), 3);
    // Nobody can read the counts from an app.
    await denied(import("firebase/firestore").then(({ getDoc: g, doc: d }) => g(d(anon.db, `password_reset_limits/${key}`))));
  });
});
