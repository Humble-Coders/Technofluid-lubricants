/**
 * Dealers (26 Dec 2026): added by an Admin, by a distributor (under themselves) or by the
 * salesperson who added that distributor; always pending; only an Admin approves, through
 * approveAccount, which sets the password and makes the login with the record's own id.
 *
 *   npm run test:emulator
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { adminAuth, adminDb, as, closeClients, denied, newSignup, rejectsWith, seedStaff, signInWith } from "./helpers.mjs";

let admin, dist, sp, stock;
const PW = "Dealer-Pass-2026";

const dealer = (over = {}) => ({
  name: "Test Dealer",
  nameLower: "test dealer",
  phone: "9800000000",
  email: "dealer-x@technofluid.test",
  distributorId: "t-dist",
  distributorName: "Karnal Auto Spares",
  salespersonId: "",
  status: "pending",
  isActive: false,
  deleted: false,
  authCreated: false,
  approvedBy: null,
  approvedAt: null,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...over,
});

/** The same record, written directly by the test (plain dates instead of the browser's server time). */
const seeded = (over = {}) => ({ ...dealer(over), createdAt: new Date(), updatedAt: new Date() });

before(async () => {
  await seedStaff();
  sp = await newSignup("t-sales-dealers@technofluid.test");
  await adminDb.doc(`users/${sp.uid}`).set({ email: "t-sales-dealers@technofluid.test", name: "Test Sales", role: "salesperson", status: "approved", isActive: true, deleted: false });
  await adminDb.doc("distributors/t-dist").set({ name: "Karnal Auto Spares", email: "distributor@technofluid.test", status: "approved", isActive: true, deleted: false, authCreated: true, createdBy: sp.uid });
  await adminDb.doc("distributors/t-dist-other").set({ name: "Other Dist", status: "approved", isActive: true, deleted: false, createdBy: "someone-else" });
  await adminDb.doc("distributors/t-dist-pending").set({ name: "Pending Dist", status: "pending", isActive: true, deleted: false, createdBy: sp.uid });
  for (const e of ["dealer-a@technofluid.test", "dealer-b@technofluid.test", "dist-new@technofluid.test"]) {
    await adminAuth.getUserByEmail(e).then((u) => adminAuth.deleteUser(u.uid)).catch(() => {});
  }
  admin = await as("admin");
  dist = await as("distributor");
  stock = await as("stock");
});

after(async () => {
  await closeClients();
});

describe("adding dealers", () => {
  test("a distributor adds dealers under themselves only, always pending", async () => {
    await setDoc(doc(collection(dist.db, "dealers")), dealer({ createdBy: "t-dist", salespersonId: sp.uid }));
    await denied(setDoc(doc(collection(dist.db, "dealers")), dealer({ createdBy: "t-dist", salespersonId: "someone-else", distributorId: "t-dist-other" })));
    await denied(setDoc(doc(collection(dist.db, "dealers")), dealer({ createdBy: "t-dist", salespersonId: sp.uid, status: "approved" })));
    await denied(setDoc(doc(collection(dist.db, "dealers")), dealer({ createdBy: "t-dist", salespersonId: sp.uid, isActive: true })));
    await denied(setDoc(doc(collection(dist.db, "dealers")), dealer({ createdBy: "someone-else", salespersonId: sp.uid })));
  });

  test("a salesperson adds dealers only under distributors they added", async () => {
    await setDoc(doc(collection(sp.db, "dealers")), dealer({ createdBy: sp.uid, salespersonId: sp.uid }));
    await denied(setDoc(doc(collection(sp.db, "dealers")), dealer({ createdBy: sp.uid, distributorId: "t-dist-other", salespersonId: "someone-else" })));
    await denied(setDoc(doc(collection(sp.db, "dealers")), dealer({ createdBy: sp.uid, distributorId: "t-dist-other", salespersonId: sp.uid })));
  });

  test("an Admin adds a dealer under any distributor; Stock & Production can't", async () => {
    await setDoc(doc(collection(admin.db, "dealers")), dealer({ createdBy: "t-admin", distributorId: "t-dist-other", distributorName: "Other Dist", salespersonId: "someone-else" }));
    await denied(setDoc(doc(collection(stock.db, "dealers")), dealer({ createdBy: "t-stock", salespersonId: sp.uid })));
  });

  test("each sees only their own dealers; nobody but an Admin approves", async () => {
    const mine = await getDocs(query(collection(dist.db, "dealers"), where("distributorId", "==", "t-dist")));
    assert.ok(mine.size >= 2);
    await denied(getDocs(query(collection(dist.db, "dealers"), where("distributorId", "==", "t-dist-other"))));
    const spList = await getDocs(query(collection(sp.db, "dealers"), where("salespersonId", "==", sp.uid)));
    assert.ok(spList.size >= 2);
    await denied(getDocs(collection(stock.db, "dealers")));
    // A dealer still waiting for approval (other test files add approved ones too).
    const ref = mine.docs.find((d) => d.data().status === "pending").ref;
    await updateDoc(doc(dist.db, "dealers", ref.id), { phone: "9811111111", updatedAt: serverTimestamp() });
    await denied(updateDoc(doc(dist.db, "dealers", ref.id), { status: "approved" }));
    await denied(updateDoc(doc(dist.db, "dealers", ref.id), { distributorId: "t-dist-other" }));
  });
});

describe("approveAccount", () => {
  test("only an Admin; a real password; the distributor must be approved", async () => {
    await adminDb.doc("dealers/t-dealer-a").set(seeded({ email: "dealer-a@technofluid.test", createdBy: "t-dist", salespersonId: sp.uid }));
    await adminDb.doc("dealers/t-dealer-p").set(seeded({ email: "dealer-b@technofluid.test", distributorId: "t-dist-pending", distributorName: "Pending Dist", createdBy: sp.uid, salespersonId: sp.uid }));
    await rejectsWith(dist.call("approveAccount", { kind: "dealer", id: "t-dealer-a", password: PW }), "permission-denied");
    await rejectsWith(admin.call("approveAccount", { kind: "dealer", id: "t-dealer-a", password: "short" }), "invalid-argument", /at least 8/);
    await rejectsWith(admin.call("approveAccount", { kind: "dealer", id: "t-dealer-p", password: PW }), "failed-precondition", /Approve the distributor/);
  });

  test("approving a dealer makes their login with the same id; they read only their own record", async () => {
    const r = await admin.call("approveAccount", { kind: "dealer", id: "t-dealer-a", password: PW });
    assert.equal(r.loginId, "dealer-a@technofluid.test");
    assert.equal(r.customer, null, "a dealer is never a customer in accounts");
    const u = (await adminDb.doc("users/t-dealer-a").get()).data();
    assert.equal(u.role, "dealer");
    assert.equal(u.distributorId, "t-dist");
    assert.equal(u.status, "approved");
    const d = (await adminDb.doc("dealers/t-dealer-a").get()).data();
    assert.equal(d.status, "approved");
    assert.equal(d.isActive, true);
    const me = await signInWith("dealer-a@technofluid.test", PW);
    assert.equal(me.auth.currentUser.uid, "t-dealer-a");
    assert.ok((await getDoc(doc(me.db, "dealers", "t-dealer-a"))).exists());
    await denied(getDoc(doc(me.db, "dealers", "t-dealer-p")));
    // A dealer is a website account: no office rights, no prices.
    await denied(getDoc(doc(me.db, "product_prices", "ANY")));
    await rejectsWith(admin.call("approveAccount", { kind: "dealer", id: "t-dealer-a", password: PW }), "failed-precondition", /already approved/);
  });

  test("approving a salesperson-made distributor keeps its id and its details", async () => {
    await adminDb.doc("distributors/t-dist-new").set({ name: "New Dist", email: "dist-new@technofluid.test", gstNumber: "06AAKFK2021L1ZG", status: "pending", isActive: true, deleted: false, authCreated: false, createdBy: sp.uid });
    await admin.call("approveAccount", { kind: "distributor", id: "t-dist-new", password: PW });
    const d = (await adminDb.doc("distributors/t-dist-new").get()).data();
    assert.equal(d.status, "approved");
    assert.equal(d.gstNumber, "06AAKFK2021L1ZG");
    assert.equal((await adminDb.doc("users/t-dist-new").get()).data().role, "distributor");
    const me = await signInWith("dist-new@technofluid.test", PW);
    assert.equal(me.auth.currentUser.uid, "t-dist-new");
    // A distributor who signed up with their own password isn't given one.
    await rejectsWith(admin.call("approveAccount", { kind: "distributor", id: "t-dist", password: PW }), "failed-precondition", /already approved|own password/);
  });
});
