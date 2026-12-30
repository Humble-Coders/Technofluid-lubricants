/**
 * Website orders in the office app (29 Dec 2026): office accounts with "See website orders"
 * read them; with "Change website orders" they move them along through setOrderStatus and
 * change how soon products are needed. Closed orders only an Admin can open again.
 *
 *   npm run test:emulator
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { doc, getDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { adminDb, as, closeClients, denied, rejectsWith, seedStaff, STAFF } from "./helpers.mjs";

const ORDER = "t-web-order-1";
let admin, accounts, dist, stock;

const giveAccounts = (extraRights) => adminDb.doc(`users/${STAFF.accounts.uid}`).update({ extraRights });

before(async () => {
  await seedStaff();
  // Accounts gets the order rights by default (29 Dec 2026); here its role has none, so each
  // test gives exactly the right it is about.
  await adminDb.doc("officeRoles/accounts").set({ name: "Accounts", rights: ["sales"], saleChangeDays: 3, purchaseChangeDays: 2, deleted: false });
  await adminDb.doc("officeRoles/supervisor").delete();
  await adminDb.doc(`orders/${ORDER}`).set({
    distributorId: STAFF.distributor.uid,
    distributorName: STAFF.distributor.name,
    salespersonId: "",
    placedBy: { uid: STAFF.distributor.uid, name: STAFF.distributor.name, role: "distributor" },
    lines: [{ sku: "TEST-WO-20L", productName: "TEST OIL", packLabel: "20 L bucket", packs: 3, packPricePaise: 200000, lineTotalPaise: 600000, urgency: "regular" }],
    urgencyBySku: { "TEST-WO-20L": "regular" },
    subtotalPaise: 600000,
    discountPaise: 0,
    totalPaise: 600000,
    status: "pending",
    deleted: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  admin = await as("admin");
  accounts = await as("accounts");
  dist = await as("distributor");
  stock = await as("stock");
});

after(async () => {
  await giveAccounts([]);
  await adminDb.doc("officeRoles/accounts").delete();
  await closeClients();
});

describe("website orders in the office app", () => {
  test("Accounts sees orders only with a website-orders right", async () => {
    await giveAccounts([]);
    await denied(getDoc(doc(accounts.db, "orders", ORDER)));
    await giveAccounts(["orders"]);
    const snap = await getDoc(doc(accounts.db, "orders", ORDER));
    assert.equal(snap.data().distributorName, STAFF.distributor.name);
  });

  test("seeing is not changing", async () => {
    await giveAccounts(["orders"]);
    await rejectsWith(accounts.call("setOrderStatus", { orderId: ORDER, status: "accepted" }), "permission-denied");
    await denied(updateDoc(doc(accounts.db, "orders", ORDER), { urgencyBySku: { "TEST-WO-20L": "urgent" }, urgencyUpdatedBy: { uid: STAFF.accounts.uid, name: "x" }, urgencyUpdatedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    await rejectsWith(dist.call("setOrderStatus", { orderId: ORDER, status: "accepted" }), "permission-denied");
  });

  test("with Change website orders: moves it along, every step kept in the history", async () => {
    await giveAccounts(["ordersChange"]);
    await rejectsWith(accounts.call("setOrderStatus", { orderId: ORDER, status: "shipped" }), "invalid-argument", /status/);
    await rejectsWith(accounts.call("setOrderStatus", { orderId: "no-such-order", status: "accepted" }), "not-found");
    assert.deepEqual(await accounts.call("setOrderStatus", { orderId: ORDER, status: "accepted" }), { status: "accepted", unchanged: false });
    assert.deepEqual(await accounts.call("setOrderStatus", { orderId: ORDER, status: "accepted" }), { status: "accepted", unchanged: true });
    await accounts.call("setOrderStatus", { orderId: ORDER, status: "in_production", note: "Batch on Monday" });
    const o = (await adminDb.doc(`orders/${ORDER}`).get()).data();
    assert.equal(o.status, "in_production");
    assert.equal(o.statusUpdatedBy.uid, STAFF.accounts.uid);
    assert.deepEqual(o.statusHistory.map((h) => [h.from, h.to, h.note]), [["pending", "accepted", null], ["accepted", "in_production", "Batch on Monday"]]);
  });

  test("the status can't be written directly, only how soon things are needed", async () => {
    await giveAccounts(["ordersChange"]);
    await denied(updateDoc(doc(accounts.db, "orders", ORDER), { status: "delivered" }));
    await updateDoc(doc(accounts.db, "orders", ORDER), { urgencyBySku: { "TEST-WO-20L": "very_urgent" }, urgencyUpdatedBy: { uid: STAFF.accounts.uid, name: STAFF.accounts.name }, urgencyUpdatedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    assert.equal((await adminDb.doc(`orders/${ORDER}`).get()).data().urgencyBySku["TEST-WO-20L"], "very_urgent");
  });

  test("cancelling needs a reason; a closed order only an Admin opens again", async () => {
    await giveAccounts(["ordersChange"]);
    await rejectsWith(accounts.call("setOrderStatus", { orderId: ORDER, status: "cancelled" }), "invalid-argument", /why/);
    await accounts.call("setOrderStatus", { orderId: ORDER, status: "cancelled", note: "Distributor asked to cancel" });
    assert.equal((await adminDb.doc(`orders/${ORDER}`).get()).data().cancelReason, "Distributor asked to cancel");
    await rejectsWith(accounts.call("setOrderStatus", { orderId: ORDER, status: "accepted" }), "permission-denied", /only an admin/);
    await admin.call("setOrderStatus", { orderId: ORDER, status: "accepted", note: "Opened again" });
    assert.equal((await adminDb.doc(`orders/${ORDER}`).get()).data().status, "accepted");
  });

  test("Stock & Production moves accepted orders only through the factory steps", async () => {
    const F = "t-web-order-factory";
    await adminDb.doc(`orders/${F}`).set({ distributorId: "t-dist", distributorName: "Karnal Auto Spares", lines: [], status: "pending", deleted: false, createdAt: new Date() });
    assert.equal((await getDoc(doc(stock.db, "orders", F))).exists(), true);
    await rejectsWith(stock.call("setOrderStatus", { orderId: F, status: "in_production" }), "permission-denied", /hasn't|office/);
    await admin.call("setOrderStatus", { orderId: F, status: "accepted" });
    await rejectsWith(stock.call("setOrderStatus", { orderId: F, status: "cancelled", note: "no" }), "permission-denied", /In production or Ready to dispatch/);
    await stock.call("setOrderStatus", { orderId: F, status: "in_production" });
    await stock.call("setOrderStatus", { orderId: F, status: "ready_to_dispatch" });
    await rejectsWith(stock.call("setOrderStatus", { orderId: F, status: "dispatched" }), "invalid-argument", /Make a dispatch/);
    await rejectsWith(stock.call("setOrderStatus", { orderId: F, status: "delivered" }), "permission-denied");
    await rejectsWith(stock.call("setOrderStatus", { orderId: F, status: "in_production" }), "permission-denied", /office/);
    await rejectsWith(admin.call("setOrderStatus", { orderId: F, status: "partly_ready" }), "invalid-argument", /shows by itself/);
    await denied(updateDoc(doc(stock.db, "orders", F), { urgencyBySku: {}, urgencyUpdatedBy: { uid: "t-stock", name: "x" }, urgencyUpdatedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });

  test("part dispatch: packs set aside per product, dispatches in parts, status follows", async () => {
    const P = "t-web-order-parts";
    await adminDb.doc(`orders/${P}`).set({
      distributorId: "t-dist", distributorName: "Karnal Auto Spares", status: "accepted", deleted: false, createdAt: new Date(),
      lines: [
        { sku: "TEST-A", productName: "OIL A", packLabel: "1 L case", packs: 2, urgency: "very_urgent" },
        { sku: "TEST-B", productName: "OIL B", packLabel: "20 L bucket", packs: 10, urgency: "regular" },
      ],
    });
    const get = async () => (await adminDb.doc(`orders/${P}`).get()).data();
    // Only the office sets stock aside (30 Dec 2026): the factory sees product totals.
    await rejectsWith(stock.call("markOrderReady", { orderId: P, ready: { "TEST-A": 2 } }), "permission-denied");
    await rejectsWith(admin.call("markOrderReady", { orderId: P, ready: { "TEST-A": 3 } }), "invalid-argument", /only 2 ordered/);
    assert.equal((await admin.call("markOrderReady", { orderId: P, ready: { "TEST-A": 2 } })).status, "partly_ready");
    await rejectsWith(stock.call("createDispatch", { orderId: P, requestId: "req-dispatch-1", send: { "TEST-A": 2 } }), "permission-denied");
    await rejectsWith(admin.call("createDispatch", { orderId: P, requestId: "req-dispatch-x", send: { "TEST-B": 1 } }), "invalid-argument", /only 0 set aside/);
    const d1 = await admin.call("createDispatch", { orderId: P, requestId: "req-dispatch-1", send: { "TEST-A": 2 }, note: "Very urgent part" });
    assert.equal(d1.dispatchNo, 1);
    assert.equal(d1.status, "part_dispatched");
    assert.equal(d1.alreadyDone, false);
    assert.equal((await admin.call("createDispatch", { orderId: P, requestId: "req-dispatch-1", send: { "TEST-A": 2 } })).alreadyDone, true, "a retry doesn't send twice");
    // 6 of 10 buckets ready, then sent; the rest later.
    await admin.call("markOrderReady", { orderId: P, ready: { "TEST-B": 6 } });
    await rejectsWith(admin.call("markOrderReady", { orderId: P, ready: { "TEST-A": 1 } }), "invalid-argument", /already sent/);
    assert.equal((await admin.call("createDispatch", { orderId: P, requestId: "req-dispatch-2", send: { "TEST-B": 6 } })).status, "part_dispatched");
    await rejectsWith(admin.call("setOrderStatus", { orderId: P, status: "dispatched" }), "invalid-argument", /Make a dispatch/);
    await admin.call("markOrderReady", { orderId: P, ready: { "TEST-B": 10 } });
    const d3 = await admin.call("createDispatch", { orderId: P, requestId: "req-dispatch-3", send: { "TEST-B": 4 } });
    assert.equal(d3.dispatchNo, 3);
    assert.equal(d3.status, "dispatched");
    const o = await get();
    assert.deepEqual(o.dispatchedBySku, { "TEST-A": 2, "TEST-B": 10 });
    assert.deepEqual(o.dispatches.map((d) => [d.no, d.lines.map((l) => [l.sku, l.packs])]), [[1, [["TEST-A", 2]]], [2, [["TEST-B", 6]]], [3, [["TEST-B", 4]]]]);
    assert.deepEqual(o.statusHistory.map((h) => h.to), ["partly_ready", "part_dispatched", "dispatched"]);
    // How much was ready, of how many, at each step.
    assert.deepEqual(o.readyLog.map((r) => r.changes.map((c) => [c.sku, c.from, c.to, c.of])), [[["TEST-A", 0, 2, 2]], [["TEST-B", 0, 6, 10]], [["TEST-B", 6, 10, 10]]]);
    await rejectsWith(admin.call("markOrderReady", { orderId: P, ready: { "TEST-B": 10 } }), "failed-precondition", /closed|dispatched/);
  });

  test("Ready to dispatch marks every pack ready", async () => {
    const R = "t-web-order-allready";
    await adminDb.doc(`orders/${R}`).set({ distributorId: "t-dist", distributorName: "Karnal Auto Spares", status: "in_production", deleted: false, createdAt: new Date(), lines: [{ sku: "TEST-C", productName: "OIL C", packLabel: "5 L can", packs: 4, urgency: "regular" }] });
    await stock.call("setOrderStatus", { orderId: R, status: "ready_to_dispatch" });
    assert.deepEqual((await adminDb.doc(`orders/${R}`).get()).data().readyBySku, { "TEST-C": 4 });
  });
});

describe("marking packs ready needs free stock (strict, 29 Dec 2026)", () => {
  const POOL = "t-pool-free-stock";
  const orderWith = (id) => ({
    distributorId: STAFF.distributor.uid, distributorName: STAFF.distributor.name, salespersonId: "",
    lines: [{ sku: "TEST-FREE-10L", productName: "TEST FREE OIL", packLabel: "10 L bucket", packs: 2, productKey: "test-free-oil", packQtyMilli: 10000, baseUnit: "L", packPricePaise: 100000, lineTotalPaise: 200000, urgency: "regular" }],
    urgencyBySku: { "TEST-FREE-10L": "regular" }, totalPaise: 200000, subtotalPaise: 200000, status: "accepted", deleted: false, createdAt: new Date(), updatedAt: new Date(), placedBy: { uid: STAFF.distributor.uid, name: "x", role: "distributor" }, _id: id,
  });

  test("8 L in stock: a 10 L pack can't be marked ready; with enough stock it can; held packs count", async () => {
    await adminDb.doc(`stockItems/${POOL}`).set({ kind: "product_pool", productKey: "test-free-oil", name: "TEST FREE OIL", baseUnit: "L", onHandMilli: 8000, deleted: false });
    await adminDb.doc("orders/t-free-1").set(orderWith("t-free-1"));
    await adminDb.doc("orders/t-free-2").set(orderWith("t-free-2"));
    await rejectsWith(admin.call("markOrderReady", { orderId: "t-free-1", ready: { "TEST-FREE-10L": 1 } }), "failed-precondition", /Not enough TEST FREE OIL in stock: 10 L needed, only 8 L free/);
    await rejectsWith(admin.call("setOrderStatus", { orderId: "t-free-1", status: "ready_to_dispatch" }), "failed-precondition", /Not enough/);
    // 25 L: two 10 L packs fit on order 1 …
    await adminDb.doc(`stockItems/${POOL}`).update({ onHandMilli: 25000 });
    await admin.call("markOrderReady", { orderId: "t-free-1", ready: { "TEST-FREE-10L": 2 } });
    // … which holds 20 L, so only 5 L is free for order 2.
    await rejectsWith(admin.call("markOrderReady", { orderId: "t-free-2", ready: { "TEST-FREE-10L": 1 } }), "failed-precondition", /only 5 L free/);
    // Lowering ready (giving stock back) is always allowed.
    await admin.call("markOrderReady", { orderId: "t-free-1", ready: { "TEST-FREE-10L": 0 } });
    await admin.call("markOrderReady", { orderId: "t-free-2", ready: { "TEST-FREE-10L": 2 } });
    for (const id of ["t-free-1", "t-free-2"]) await adminDb.doc(`orders/${id}`).delete();
    await adminDb.doc(`stockItems/${POOL}`).delete();
  });
});

describe("production requests (30 Dec 2026)", () => {
  test("the office sends product totals with urgency; setting stock aside uses them up; change and cancel", async () => {
    const POOL = "pool_test-make-oil";
    await adminDb.doc(`stockItems/${POOL}`).set({ kind: "product_pool", productKey: "test-make-oil", name: "TEST MAKE OIL", baseUnit: "L", onHandMilli: 50000, deleted: false });
    const req = "t-make-req-0001";
    await rejectsWith(stock.call("sendToProduction", { requestId: req, items: [{ productKey: "test-make-oil", qtyMilli: 30000, urgency: "urgent" }] }), "permission-denied");
    await rejectsWith(admin.call("sendToProduction", { requestId: req, items: [{ productKey: "test-make-oil", qtyMilli: 0, urgency: "urgent" }] }), "invalid-argument");
    const r = await admin.call("sendToProduction", { requestId: req, items: [{ productKey: "test-make-oil", qtyMilli: 30000, urgency: "urgent" }, { productKey: "test-make-oil", qtyMilli: 10000, urgency: "very_urgent" }] });
    assert.deepEqual(r.ids, [`${req}-0`, `${req}-1`]);
    assert.equal((await admin.call("sendToProduction", { requestId: req, items: [{ productKey: "test-make-oil", qtyMilli: 30000, urgency: "urgent" }] })).alreadyDone, true);
    // The factory reads them (product totals only); nobody writes them from the app.
    assert.equal((await getDoc(doc(stock.db, "makeRequests", `${req}-0`))).data().productName, "TEST MAKE OIL");
    await denied(updateDoc(doc(admin.db, "makeRequests", `${req}-0`), { leftMilli: 0 }));

    // Setting aside 2 × 10 L uses the very urgent request first (10 L), then 10 L of the urgent one.
    await adminDb.doc("orders/t-make-1").set({
      distributorId: STAFF.distributor.uid, distributorName: STAFF.distributor.name, status: "accepted", deleted: false, createdAt: new Date(),
      lines: [{ sku: "TEST-MAKE-10L", productName: "TEST MAKE OIL", packLabel: "10 L bucket", packs: 3, productKey: "test-make-oil", packQtyMilli: 10000, baseUnit: "L", urgency: "urgent" }],
    });
    await admin.call("markOrderReady", { orderId: "t-make-1", ready: { "TEST-MAKE-10L": 2 } });
    const a = (await adminDb.doc(`makeRequests/${req}-1`).get()).data();
    const b = (await adminDb.doc(`makeRequests/${req}-0`).get()).data();
    assert.deepEqual([a.leftMilli, a.status], [0, "done"]);
    assert.deepEqual([b.leftMilli, b.status], [20000, "open"]);

    await admin.call("sendToProduction", { action: "change", id: `${req}-0`, leftMilli: 15000, urgency: "regular" });
    assert.deepEqual(((d) => [d.leftMilli, d.urgency])((await adminDb.doc(`makeRequests/${req}-0`).get()).data()), [15000, "regular"]);
    await admin.call("sendToProduction", { action: "cancel", id: `${req}-0` });
    assert.equal((await adminDb.doc(`makeRequests/${req}-0`).get()).data().status, "cancelled");
    await rejectsWith(admin.call("sendToProduction", { action: "cancel", id: `${req}-0` }), "failed-precondition");
    await adminDb.doc("orders/t-make-1").delete();
    await adminDb.doc(`stockItems/${POOL}`).delete();
  });
});
