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
    await rejectsWith(stock.call("setOrderStatus", { orderId: F, status: "dispatched" }), "permission-denied");
    await rejectsWith(stock.call("setOrderStatus", { orderId: F, status: "in_production" }), "permission-denied", /office/);
    await rejectsWith(admin.call("setOrderStatus", { orderId: F, status: "partly_ready" }), "invalid-argument", /worked out from stock/);
    await denied(updateDoc(doc(stock.db, "orders", F), { urgencyBySku: {}, urgencyUpdatedBy: { uid: "t-stock", name: "x" }, urgencyUpdatedAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });
});
