/**
 * Security lock (step 1): who can read prices, who can create which account records,
 * and that nobody writes products / prices / logs from a client. Real firestore.rules and
 * Cloud Functions, in throw-away emulators.
 *
 *   npm run test:emulator
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { adminDb, as, closeClients, denied, rejectsWith, seedStaff, signedOut, newSignup } from "./helpers.mjs";

const SKU = "TEST-SEC-26L";
const LEGACY_SKU = "TEST-SEC-LEGACY-26L";
const KEPT_SKU = "TEST-SEC-KEPT-26L";

const PRODUCT = {
  sku: SKU,
  product: "TEST SECURITY OIL",
  grade: "46",
  productKey: "test-security-oil-46",
  category: "bulk_oil",
  orderableUnit: "26 L can",
  packQty: 26,
  baseUnit: "L",
  gstPct: 18,
  segment: "Industrial",
  active: true,
  deleted: false,
};
const PRICES = { pricePer: "per litre", dealerPrice: 12000, distributorPrice: 10000 };

let roles;

async function cleanUp() {
  for (const sku of [SKU, LEGACY_SKU, KEPT_SKU, "TEST-SEC-NEW-26L"]) {
    await adminDb.doc(`products/${sku}`).delete();
    await adminDb.doc(`product_prices/${sku}`).delete();
  }
  await adminDb.doc(`public_catalog/${PRODUCT.productKey}`).delete();
}

before(async () => {
  await seedStaff();
  await cleanUp();
  await adminDb.doc(`products/${SKU}`).set(PRODUCT);
  await adminDb.doc(`product_prices/${SKU}`).set(PRICES);
  roles = {
    admin: await as("admin"),
    accounts: await as("accounts"),
    stock: await as("stock"),
    distributor: await as("distributor"),
    signedOut: signedOut(),
  };
});

after(async () => {
  await cleanUp();
  await closeClients();
});

describe("prices (product_prices)", () => {
  const read = (who) => getDoc(doc(roles[who].db, "product_prices", SKU));

  test("Admin and Accounts can read prices", async () => {
    assert.equal((await read("admin")).data().dealerPrice, 12000);
    assert.equal((await read("accounts")).data().dealerPrice, 12000);
    assert.equal((await getDocs(collection(roles.accounts.db, "product_prices"))).empty, false);
  });

  test("Stock & Production, distributors and signed-out visitors cannot", async () => {
    await denied(read("stock"));
    await denied(read("distributor"));
    await denied(read("signedOut"));
    await denied(getDocs(collection(roles.stock.db, "product_prices")));
  });

  test("nobody writes prices from an app — not even Admin", async () => {
    await denied(setDoc(doc(roles.admin.db, "product_prices", SKU), { ...PRICES, dealerPrice: 1 }));
    await denied(updateDoc(doc(roles.accounts.db, "product_prices", SKU), { dealerPrice: 1 }));
    await denied(deleteDoc(doc(roles.admin.db, "product_prices", SKU)));
  });
});

describe("products", () => {
  test("Stock & Production can read products, which carry no prices", async () => {
    const snap = await getDoc(doc(roles.stock.db, "products", SKU));
    assert.equal(snap.data().product, "TEST SECURITY OIL");
    for (const field of ["pricePer", "dealerPrice", "distributorPrice"]) assert.ok(!(field in snap.data()));
  });

  test("signed-out visitors cannot read products", async () => {
    await denied(getDoc(doc(roles.signedOut.db, "products", SKU)));
  });

  test("nobody writes products or the change log from an app", async () => {
    await denied(updateDoc(doc(roles.admin.db, "products", SKU), { product: "HACKED" }));
    await denied(setDoc(doc(roles.stock.db, "products", "X-NEW"), PRODUCT));
    await denied(setDoc(doc(roles.admin.db, "productChanges", "x"), { sku: SKU }));
  });
});

describe("the website's product functions keep prices apart", () => {
  test("createProduct puts prices in product_prices, not on the product", async () => {
    const sku = "TEST-SEC-NEW-26L";
    await roles.admin.call("createProduct", { ...PRODUCT, sku, ...PRICES, dealerPrice: 9900 });
    const product = (await adminDb.doc(`products/${sku}`).get()).data();
    assert.ok(product && !("dealerPrice" in product));
    assert.equal((await adminDb.doc(`product_prices/${sku}`).get()).data().dealerPrice, 9900);
  });

  test("updateProduct on a not-yet-migrated product moves its prices across", async () => {
    await adminDb.doc(`products/${LEGACY_SKU}`).set({ ...PRODUCT, sku: LEGACY_SKU, ...PRICES });
    await roles.admin.call("updateProduct", { sku: LEGACY_SKU, fields: { orderableUnit: "26 L can (new label)" } });
    const product = (await adminDb.doc(`products/${LEGACY_SKU}`).get()).data();
    assert.equal(product.orderableUnit, "26 L can (new label)");
    assert.ok(!("dealerPrice" in product), "legacy price fields stripped");
    assert.deepEqual(
      { ...(await adminDb.doc(`product_prices/${LEGACY_SKU}`).get()).data(), updatedAt: undefined },
      { ...PRICES, updatedAt: undefined },
      "existing prices kept",
    );
  });
});

describe("migrate-product-prices script", () => {
  const script = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../firebase/functions/scripts/migrate-product-prices.mjs",
  );
  const run = (...extra) =>
    execFileSync("node", [script, "--project", "demo-technofluid", ...extra], {
      env: { ...process.env },
      encoding: "utf8",
    });

  test("dry run changes nothing; --write moves prices and keeps newer price docs", async () => {
    await adminDb.doc(`products/${LEGACY_SKU}`).set({ ...PRODUCT, sku: LEGACY_SKU, ...PRICES });
    await adminDb.doc(`product_prices/${LEGACY_SKU}`).delete();
    // This one already has a (newer) price doc — the stale product fields must not win.
    await adminDb.doc(`products/${KEPT_SKU}`).set({ ...PRODUCT, sku: KEPT_SKU, ...PRICES });
    await adminDb.doc(`product_prices/${KEPT_SKU}`).set({ ...PRICES, dealerPrice: 55500 });

    assert.match(run(), /DRY RUN/);
    assert.ok("dealerPrice" in (await adminDb.doc(`products/${LEGACY_SKU}`).get()).data());

    assert.match(run("--write"), /Done/);
    const legacy = (await adminDb.doc(`products/${LEGACY_SKU}`).get()).data();
    assert.ok(!("dealerPrice" in legacy) && !("pricePer" in legacy));
    assert.equal((await adminDb.doc(`product_prices/${LEGACY_SKU}`).get()).data().dealerPrice, 12000);
    assert.ok(!("dealerPrice" in (await adminDb.doc(`products/${KEPT_SKU}`).get()).data()));
    assert.equal((await adminDb.doc(`product_prices/${KEPT_SKU}`).get()).data().dealerPrice, 55500);
  });
});

describe("sign-up can't self-promote (C1)", () => {
  // Exactly what the website's signup page writes today.
  const signupDoc = (email, role) => ({
    email,
    name: "Test Signup",
    phone: "",
    role,
    status: "pending",
    isActive: false,
    deleted: false,
    distributorCount: 0,
    ordersCount: 0,
    approvedBy: null,
    approvedAt: null,
    lastLoginAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  test("the website's normal sign-up still works (pending salesperson / distributor)", async () => {
    for (const role of ["salesperson", "distributor"]) {
      const email = `signup-ok-${role}@technofluid.test`;
      const me = await newSignup(email);
      await setDoc(doc(me.db, "users", me.uid), { ...signupDoc(email, role), createdBy: me.uid });
    }
    const email = "signup-ok-dist-record@technofluid.test";
    const me = await newSignup(email);
    await setDoc(doc(me.db, "users", me.uid), { ...signupDoc(email, "distributor"), createdBy: me.uid });
    await setDoc(doc(me.db, "distributors", me.uid), {
      email,
      name: "Test Signup",
      status: "pending",
      isActive: false,
      deleted: false,
      createdBy: me.uid,
      approvedBy: null,
      approvedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  test("signing up as admin, accounts or Stock & Production is refused", async () => {
    for (const role of ["admin", "accounts", "supervisor"]) {
      const email = `signup-role-${role}@technofluid.test`;
      const me = await newSignup(email);
      await denied(setDoc(doc(me.db, "users", me.uid), { ...signupDoc(email, role), createdBy: me.uid }));
    }
  });

  test("signing up already approved (or pre-approved, or deleted) is refused", async () => {
    const email = "signup-approved@technofluid.test";
    const me = await newSignup(email);
    const base = { ...signupDoc(email, "salesperson"), createdBy: me.uid };
    await denied(setDoc(doc(me.db, "users", me.uid), { ...base, status: "approved" }));
    await denied(setDoc(doc(me.db, "users", me.uid), { ...base, approvedBy: me.uid }));
    await denied(setDoc(doc(me.db, "users", me.uid), { ...base, approvedAt: serverTimestamp() }));
    await denied(setDoc(doc(me.db, "users", me.uid), { ...base, deleted: true }));
    // Nor already active, nor with office rights (26 Dec 2026).
    await denied(setDoc(doc(me.db, "users", me.uid), { ...base, isActive: true }));
    await denied(setDoc(doc(me.db, "users", me.uid), { ...base, extraRights: ["prices"] }));
  });

  test("nobody can create a user record for someone else", async () => {
    const me = await newSignup("signup-other@technofluid.test");
    await denied(setDoc(doc(me.db, "users", "someone-else"), signupDoc("x@technofluid.test", "salesperson")));
  });

  test("a distributor record can't be self-created as approved", async () => {
    const me = await newSignup("signup-dist-approved@technofluid.test");
    await denied(
      setDoc(doc(me.db, "distributors", me.uid), {
        email: "signup-dist-approved@technofluid.test",
        name: "Test",
        status: "approved",
        isActive: true,
        approvedBy: null,
        approvedAt: null,
      }),
    );
  });

  test("a pending account can't read the catalogue until approved", async () => {
    const email = "signup-pending-read@technofluid.test";
    const me = await newSignup(email);
    await setDoc(doc(me.db, "users", me.uid), { ...signupDoc(email, "salesperson"), createdBy: me.uid });
    await denied(getDoc(doc(me.db, "products", SKU)));
  });

  test("a signed-up user can't approve themselves afterwards", async () => {
    const email = "signup-self-approve@technofluid.test";
    const me = await newSignup(email);
    await setDoc(doc(me.db, "users", me.uid), { ...signupDoc(email, "salesperson"), createdBy: me.uid });
    await denied(updateDoc(doc(me.db, "users", me.uid), { status: "approved" }));
    await denied(updateDoc(doc(me.db, "users", me.uid), { role: "admin" }));
  });
});

describe("website orders: only through placeOrder (H1/H2, 26 Dec 2026)", () => {
  let sp;
  let dist;
  const OSKU = "TEST-ORD-26L";
  const OSKU2 = "TEST-ORD-5L";
  const order = (over = {}) => ({
    distributorId: "t-dist",
    distributorName: "Karnal Auto Spares",
    salespersonId: "",
    itemsSummary: "TEST OIL x2",
    totalQty: 2,
    totalAmount: 1000,
    status: "pending",
    createdAt: serverTimestamp(),
    ...over,
  });
  const product = (sku, packQty, unit) => ({ sku, product: "TEST ORDER OIL", grade: "68", productKey: "test-order-oil-68", category: "bulk_oil", orderableUnit: unit, packQty, baseUnit: "L", gstPct: 18, segment: "Industrial", active: true, deleted: false });

  before(async () => {
    await seedStaff();
    await adminDb.doc(`products/${OSKU}`).set(product(OSKU, 26, "26 L can"));
    await adminDb.doc(`product_prices/${OSKU}`).set({ pricePer: "per litre", dealerPrice: 12000, distributorPrice: 10000 });
    await adminDb.doc(`products/${OSKU2}`).set(product(OSKU2, 5, "5 L can"));
    await adminDb.doc(`product_prices/${OSKU2}`).set({ pricePer: "per litre", dealerPrice: 13000, distributorPrice: null });
    await adminDb.doc("coupons/t-coupon").set({ code: "TEST10", type: "global", discountType: "percentage", discountValue: 10, usageLimit: 1, usageCount: 0, status: "active", validTill: "2099-12-31" });
    sp = await newSignup("t-sales-h1@technofluid.test");
    await adminDb.doc(`users/${sp.uid}`).set({ email: "t-sales-h1@technofluid.test", name: "Test Sales", role: "salesperson", status: "approved", isActive: true, deleted: false });
    await adminDb.doc("distributors/t-onboarded").set({ name: "Test Onboarded Dist", status: "approved", isActive: true, deleted: false, createdBy: sp.uid });
    await adminDb.doc("distributors/t-other").set({ name: "Someone Else's Dist", status: "approved", isActive: true, deleted: false, createdBy: "another-salesperson" });
    dist = await as("distributor");
  });

  test("nobody creates or changes an order from the browser", async () => {
    await denied(setDoc(doc(collection(dist.db, "orders")), order()));
    await denied(setDoc(doc(collection(sp.db, "orders")), order({ salespersonId: sp.uid })));
  });

  test("placeOrder: priced on the server at the Distributor price; a preview saves nothing", async () => {
    const q = await dist.call("placeOrder", { preview: true, lines: [{ sku: OSKU, packs: 2 }] });
    // ₹100.00 a litre × 26 L = ₹2,600 a can; 2 cans = ₹5,200.
    assert.equal(q.lines[0].packPricePaise, 260_000);
    assert.equal(q.subtotalPaise, 520_000);
    assert.equal(q.totalPaise, 520_000);
    const r = await dist.call("placeOrder", { requestId: "t-order-req-0001", lines: [{ sku: OSKU, packs: 2 }] });
    const o = (await adminDb.doc(`orders/${r.orderId}`).get()).data();
    assert.equal(o.status, "pending");
    assert.equal(o.distributorId, "t-dist");
    assert.equal(o.priceTier, "Distributor");
    assert.equal(o.lines[0].lineTotalPaise, 520_000);
    assert.equal(o.totalAmount, 5200);
    assert.equal(o.deleted, false);
    // Retrying the same request doesn't make a second order.
    const again = await dist.call("placeOrder", { requestId: "t-order-req-0001", lines: [{ sku: OSKU, packs: 9 }] });
    assert.equal(again.alreadyDone, true);
    assert.equal(again.orderId, r.orderId);
  });

  test("placeOrder: a product with no Distributor price, bad packs or a duplicate line is refused", async () => {
    await rejectsWith(dist.call("placeOrder", { lines: [{ sku: OSKU2, packs: 1 }] }), "invalid-argument", /no price/);
    await rejectsWith(dist.call("placeOrder", { lines: [{ sku: OSKU, packs: 0 }] }), "invalid-argument", /whole number/);
    await rejectsWith(dist.call("placeOrder", { lines: [{ sku: OSKU, packs: 1 }, { sku: OSKU, packs: 2 }] }), "invalid-argument", /twice/);
    await rejectsWith(dist.call("placeOrder", { lines: [] }), "invalid-argument", /at least one/);
  });

  test("placeOrder preview: lines with a price still show it; the ones without come back as unpriced", async () => {
    const q = await dist.call("placeOrder", { preview: true, lines: [{ sku: OSKU, packs: 1 }, { sku: OSKU2, packs: 1 }] });
    assert.equal(q.lines.length, 1);
    assert.equal(q.lines[0].sku, OSKU);
    assert.equal(q.subtotalPaise, 260_000);
    assert.deepEqual(q.unpriced.map((u) => u.sku), [OSKU2]);
    assert.match(q.unpriced[0].reason, /no price/i);
    const none = await dist.call("placeOrder", { preview: true, lines: [{ sku: OSKU2, packs: 1 }] });
    assert.equal(none.lines.length, 0);
    assert.equal(none.totalPaise, 0);
    // Placing still needs every line priced.
    await rejectsWith(dist.call("placeOrder", { lines: [{ sku: OSKU, packs: 1 }, { sku: OSKU2, packs: 1 }] }), "invalid-argument", /no price/);
  });

  test("getMyPrices: each login sees only its own price list; the stock role sees none", async () => {
    const row = (r) => r.rows.find((x) => x.sku === OSKU);
    // Distributor: ₹100.00 a litre × 26 L = ₹2,600 a can; no Dealer price in the answer.
    const d = await dist.call("getMyPrices", {});
    assert.deepEqual(d.tiers, ["Distributor"]);
    assert.equal(row(d).distributor.packPricePaise, 260_000);
    assert.equal(row(d).distributor.listPricePaise, 10_000);
    assert.equal("dealer" in row(d), false);
    assert.equal(d.rows.find((x) => x.sku === OSKU2).distributor, null);

    const dl = await newSignup("t-dealer-prices@technofluid.test");
    await adminDb.doc(`users/${dl.uid}`).set({ email: "t-dealer-prices@technofluid.test", name: "Test Dealer", role: "dealer", status: "approved", isActive: true, deleted: false });
    const r = await dl.call("getMyPrices", {});
    assert.deepEqual(r.tiers, ["Dealer"]);
    assert.equal(row(r).dealer.packPricePaise, 312_000);
    assert.equal("distributor" in row(r), false);

    const s = await sp.call("getMyPrices", {});
    assert.deepEqual(s.tiers, ["Dealer", "Distributor"]);
    assert.equal(row(s).dealer.packPricePaise, 312_000);
    assert.equal(row(s).distributor.packPricePaise, 260_000);

    const stock = await as("stock");
    await rejectsWith(stock.call("getMyPrices", {}), "permission-denied");
  });

  test("an Admin changes an order's status; nobody else can", async () => {
    await adminDb.doc("orders/t-status-order").set({ ...order(), createdAt: new Date() });
    const admin = await as("admin");
    await updateDoc(doc(admin.db, "orders/t-status-order"), { status: "in_production" });
    await denied(updateDoc(doc(dist.db, "orders/t-status-order"), { status: "delivered" }));
    await denied(updateDoc(doc(sp.db, "orders/t-status-order"), { status: "accepted" }));
  });

  test("an Admin adds a distributor only as pending (approval creates the login)", async () => {
    const admin = await as("admin");
    const base = { name: "Admin Added Dist", phone: "9876500011", email: "aad@technofluid.test", isActive: true, deleted: false, createdBy: admin.auth.currentUser.uid, authCreated: false, approvedBy: null, approvedAt: null };
    await setDoc(doc(admin.db, "distributors/t-admin-added"), { ...base, status: "pending" });
    await denied(setDoc(doc(admin.db, "distributors/t-admin-approved"), { ...base, status: "approved" }));
  });

  test("placeOrder: coupons are gone (29 Dec 2026): a code is ignored, nobody reads coupons", async () => {
    const r = await dist.call("placeOrder", { couponCode: "test10", lines: [{ sku: OSKU, packs: 1 }] });
    const o = (await adminDb.doc(`orders/${r.orderId}`).get()).data();
    assert.equal(o.totalPaise, 260_000);
    assert.equal(o.couponCode, undefined);
    assert.equal((await adminDb.doc("coupons/t-coupon").get()).data().usageCount, 0);
    await denied(getDoc(doc(dist.db, "coupons/t-coupon")));
    const admin = await as("admin");
    await denied(getDoc(doc(admin.db, "coupons/t-coupon")));
    await denied(setDoc(doc(admin.db, "coupons/t-new"), { code: "NEW" }));
  });

  test("placeOrder: a salesperson orders only for distributors they onboarded", async () => {
    const r = await sp.call("placeOrder", { distributorId: "t-onboarded", lines: [{ sku: OSKU, packs: 1 }] });
    const o = (await adminDb.doc(`orders/${r.orderId}`).get()).data();
    assert.equal(o.distributorId, "t-onboarded");
    assert.equal(o.salespersonId, sp.uid);
    await rejectsWith(sp.call("placeOrder", { distributorId: "t-other", lines: [{ sku: OSKU, packs: 1 }] }), "permission-denied", /onboarded/);
    const stock = await as("stock");
    await rejectsWith(stock.call("placeOrder", { lines: [{ sku: OSKU, packs: 1 }] }), "permission-denied");
  });

  test("a salesperson edits a distributor they onboarded, but can't approve or activate it", async () => {
    const ref = doc(collection(sp.db, "distributors"));
    const rec = { name: "Test Onboarded", nameLower: "test onboarded", phone: "1", email: "o@technofluid.test", status: "pending", isActive: false, deleted: false, createdBy: sp.uid, approvedBy: null, approvedAt: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    // Switched on, PIN codes, price list or someone else as owner: refused at creation (M1, 30 Dec 2026).
    await denied(setDoc(doc(collection(sp.db, "distributors")), { ...rec, isActive: true }));
    await denied(setDoc(doc(collection(sp.db, "distributors")), { ...rec, servicePincodes: ["132001"] }));
    await denied(setDoc(doc(collection(sp.db, "distributors")), { ...rec, createdBy: "another-salesperson" }));
    await denied(setDoc(doc(collection(sp.db, "distributors")), { ...rec, somethingElse: 1 }));
    await setDoc(ref, { ...rec, distributorType: "Industrial", assignedProducts: [] });
    await updateDoc(ref, { phone: "2", updatedAt: serverTimestamp() });
    await updateDoc(ref, { distributorType: "Automotive" }); // still waiting: theirs to set
    await denied(updateDoc(ref, { status: "approved" }));
    await denied(updateDoc(ref, { approvedBy: sp.uid }));
    await denied(updateDoc(ref, { deleted: true }));
    await denied(updateDoc(ref, { priceTier: "Distributor" }));
    // Once approved, what it may order is the office's (M3).
    await adminDb.doc(ref.path).update({ status: "approved", isActive: true });
    await denied(updateDoc(ref, { distributorType: "Combined" }));
    await denied(updateDoc(ref, { assignedProducts: [{ productId: "x" }] }));
    await denied(updateDoc(ref, { gstNumber: "06AAACT1234A1Z5" }));
    await updateDoc(ref, { phone: "3" });
    await adminDb.doc(ref.path).delete();
  });

  test("a salesperson reads only their own distributors and orders; Stock & Production reads neither (M2)", async () => {
    assert.equal((await getDoc(doc(sp.db, "distributors/t-onboarded"))).data().name, "Test Onboarded Dist");
    await denied(getDoc(doc(sp.db, "distributors/t-other")));
    const stock = await as("stock");
    await denied(getDoc(doc(stock.db, "distributors/t-onboarded")));
    await adminDb.doc("orders/t-sec-other-order").set({ distributorId: "t-other", salespersonId: "another-salesperson", status: "pending" });
    await denied(getDoc(doc(sp.db, "orders/t-sec-other-order")));
    await adminDb.doc("orders/t-sec-other-order").delete();
  });

  test("findDistributorByGst: one match and who has it; distributors can't use it", async () => {
    await adminDb.doc("distributors/t-other").update({ gstNumber: "06ABCPK5678B1ZT" });
    const r = await sp.call("findDistributorByGst", { gstNumber: "06abcpk5678b1zt" });
    assert.equal(r.found, true);
    assert.equal(r.distributor.name, "Someone Else's Dist");
    assert.equal(r.owner, "nobody", "another-salesperson has no salesperson users record here");
    assert.deepEqual(await sp.call("findDistributorByGst", { gstNumber: "07AAKFK2021L1ZE" }), { found: false });
    await rejectsWith(dist.call("findDistributorByGst", { gstNumber: "06ABCPK5678B1ZT" }), "permission-denied");
    await rejectsWith(dist.call("verifyGST", { gstNumber: "06ABCPK5678B1ZT" }), "permission-denied");
    await rejectsWith(dist.call("checkTerritoryConflict", { states: ["Haryana"], cities: [], assignedProductIds: ["x"] }), "permission-denied");
  });

  test("nobody writes the GST cache from an app (M4)", async () => {
    await denied(setDoc(doc(sp.db, "gst_cache/06ABCPK5678B1ZT"), { legalName: "Fake Name" }));
  });

  test("a record can't take over an existing login: rules and approveAccount (H1)", async () => {
    // A dealer or distributor record with the Admin's id is refused.
    await denied(setDoc(doc(dist.db, "dealers/t-admin"), { name: "Fake", nameLower: "fake", phone: "1", email: "x@technofluid.test", distributorId: "t-dist", distributorName: "x", salespersonId: "", status: "pending", isActive: false, deleted: false, authCreated: false, createdBy: "t-dist", approvedBy: null, approvedAt: null }));
    await denied(setDoc(doc(sp.db, "distributors/t-stock"), { ...{ name: "Test Onboarded", nameLower: "test onboarded", phone: "1", email: "o@technofluid.test", status: "pending", isActive: false, deleted: false, createdBy: sp.uid, approvedBy: null, approvedAt: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }, createdBy: sp.uid }));
    // One already planted (e.g. before this rule) can't be approved.
    await adminDb.doc("dealers/t-stock").set({ name: "Planted", email: "planted@technofluid.test", distributorId: "t-onboarded", status: "pending", isActive: false, deleted: false, authCreated: false });
    const admin = await as("admin");
    await rejectsWith(admin.call("approveAccount", { kind: "dealer", id: "t-stock", password: "Abcdefgh23" }), "failed-precondition", /another login/);
    assert.equal((await adminDb.doc("users/t-stock").get()).data().role, "supervisor", "Stock & Production's login is untouched");
    await adminDb.doc("dealers/t-stock").delete();
  });
});

describe("app error log (clientLogs): write-only from the apps", () => {
  test("a signed-in user saves their own error; nobody reads, changes or deletes it from an app", async () => {
    const admin = await as("admin");
    const dist = await as("distributor");
    const entry = (uid, over = {}) => ({ uid, app: "website", level: "error", message: "Something broke", context: "test", page: "/distributor", at: serverTimestamp(), expireAt: new Date(Date.now() + 86_400_000), ...over });
    const ref = doc(collection(dist.db, "clientLogs"));
    await setDoc(ref, entry("t-dist"));
    await denied(setDoc(doc(collection(dist.db, "clientLogs")), entry("someone-else")));
    await denied(setDoc(doc(collection(dist.db, "clientLogs")), entry("t-dist", { app: "other" })));
    await denied(setDoc(doc(collection(dist.db, "clientLogs")), entry("t-dist", { message: "x".repeat(1001) })));
    await denied(setDoc(doc(collection(dist.db, "clientLogs")), entry("t-dist", { extra: "not allowed" })));
    await denied(setDoc(doc(collection(signedOut().db, "clientLogs")), entry("t-dist")));
    await denied(getDoc(doc(admin.db, "clientLogs", ref.id)));
    await denied(getDocs(collection(admin.db, "clientLogs")));
    await denied(deleteDoc(doc(admin.db, "clientLogs", ref.id)));
    const saved = await adminDb.doc(`clientLogs/${ref.id}`).get();
    assert.equal(saved.data().message, "Something broke");
  });
});
