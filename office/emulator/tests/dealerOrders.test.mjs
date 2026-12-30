/**
 * Dealer order lists (26 Dec 2026): a dealer sends a list to their distributor, who must
 * give permission. The distributor can change and combine lists, then place one order
 * (placeOrder marks the lists accepted), or decline a list. Nobody else can accept one.
 *
 *   npm run test:emulator
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { adminDb, as, closeClients, denied, newSignup, rejectsWith, seedStaff } from "./helpers.mjs";

const SKU_A = "TEST-DO-26L";
const SKU_B = "TEST-DO-5L";
let dist, dealerA, dealerB, other, sp;

const product = (sku, packQty, unit) => ({ sku, product: "TEST DEALER OIL", grade: "68", productKey: "test-dealer-oil-68", category: "bulk_oil", orderableUnit: unit, packQty, baseUnit: "L", gstPct: 18, segment: "Industrial", active: true, deleted: false });

const list = (dealer, over = {}) => ({
  dealerId: dealer.uid,
  dealerName: dealer.name,
  distributorId: "t-dist",
  distributorName: "Karnal Auto Spares",
  salespersonId: "t-sp-do",
  lines: [{ sku: SKU_A, name: "TEST DEALER OIL 68", packLabel: "26 L can", packs: 2, urgency: "regular" }],
  note: "",
  status: "sent",
  deleted: false,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  sentAt: serverTimestamp(),
  ...over,
});

/** An approved dealer login under a distributor. */
async function makeDealer(email, name, distributorId) {
  const c = await newSignup(email);
  await adminDb.doc(`dealers/${c.uid}`).set({ name, email, distributorId, distributorName: "Karnal Auto Spares", salespersonId: "t-sp-do", status: "approved", isActive: true, deleted: false, authCreated: true, createdAt: new Date() });
  await adminDb.doc(`users/${c.uid}`).set({ email, name, role: "dealer", status: "approved", isActive: true, deleted: false, dealerId: c.uid, distributorId, distributorName: "Karnal Auto Spares" });
  return { ...c, name };
}

before(async () => {
  await seedStaff();
  await adminDb.doc(`products/${SKU_A}`).set(product(SKU_A, 26, "26 L can"));
  await adminDb.doc(`product_prices/${SKU_A}`).set({ pricePer: "per litre", dealerPrice: 12000, distributorPrice: 10000 });
  await adminDb.doc(`products/${SKU_B}`).set(product(SKU_B, 5, "5 L can"));
  await adminDb.doc(`product_prices/${SKU_B}`).set({ pricePer: "per litre", dealerPrice: 13000, distributorPrice: 11000 });
  dist = await as("distributor");
  dealerA = await makeDealer("t-do-dealer-a@technofluid.test", "Dealer A", "t-dist");
  dealerB = await makeDealer("t-do-dealer-b@technofluid.test", "Dealer B", "t-dist");
  other = await makeDealer("t-do-dealer-c@technofluid.test", "Other Dealer", "t-other-dist");
  sp = await newSignup("t-do-sales@technofluid.test");
  await adminDb.doc(`users/${sp.uid}`).set({ email: "t-do-sales@technofluid.test", name: "Test Sales", role: "salesperson", status: "approved", isActive: true, deleted: false });
});

after(async () => {
  await closeClients();
});

describe("dealer order lists", () => {
  test("a dealer sends a list only to their own distributor, only as waiting", async () => {
    await setDoc(doc(collection(dealerA.db, "dealerOrders")), list(dealerA));
    await denied(setDoc(doc(collection(dealerA.db, "dealerOrders")), list(dealerA, { distributorId: "t-other-dist" })));
    await denied(setDoc(doc(collection(dealerA.db, "dealerOrders")), list(dealerA, { status: "accepted" })));
    await denied(setDoc(doc(collection(dealerA.db, "dealerOrders")), list(dealerA, { salespersonId: "someone-else" })));
    await denied(setDoc(doc(collection(dealerA.db, "dealerOrders")), list(dealerB)));
    await denied(setDoc(doc(collection(dealerA.db, "dealerOrders")), list(dealerA, { lines: [] })));
    await denied(setDoc(doc(collection(dist.db, "dealerOrders")), list(dealerA)));
  });

  test("the distributor sees their dealers' lists; another dealer doesn't", async () => {
    const mine = await getDocs(query(collection(dist.db, "dealerOrders"), where("distributorId", "==", "t-dist")));
    assert.ok(mine.size >= 1);
    await denied(getDocs(query(collection(other.db, "dealerOrders"), where("distributorId", "==", "t-dist"))));
    await denied(getDocs(query(collection(dealerB.db, "dealerOrders"), where("dealerId", "==", dealerA.uid))));
  });

  test("a dealer changes or cancels a list while it waits", async () => {
    const ref = doc(collection(dealerA.db, "dealerOrders"));
    await setDoc(ref, list(dealerA));
    await updateDoc(ref, { lines: [{ sku: SKU_A, name: "x", packLabel: "26 L can", packs: 5, urgency: "urgent" }], updatedAt: serverTimestamp() });
    await denied(updateDoc(ref, { status: "accepted" }));
    await updateDoc(ref, { status: "cancelled", cancelledAt: serverTimestamp(), updatedAt: serverTimestamp() });
    await denied(updateDoc(ref, { status: "sent" }));
  });

  test("the distributor declines a list; then nobody can change it", async () => {
    const ref = doc(collection(dealerA.db, "dealerOrders"));
    await setDoc(ref, list(dealerA));
    await denied(updateDoc(doc(dist.db, "dealerOrders", ref.id), { status: "accepted" }));
    await denied(updateDoc(doc(dist.db, "dealerOrders", ref.id), { lines: [] }));
    await updateDoc(doc(dist.db, "dealerOrders", ref.id), { status: "declined", declineReason: "Out of stock", decidedBy: { uid: "t-dist" }, decidedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    await denied(updateDoc(ref, { status: "sent", updatedAt: serverTimestamp() }));
    const after = await getDoc(ref);
    assert.equal(after.data().declineReason, "Out of stock");
  });

  test("placeOrder: the distributor combines two lists into one order; both are accepted", async () => {
    const a = doc(collection(dealerA.db, "dealerOrders"));
    await setDoc(a, list(dealerA, { lines: [{ sku: SKU_A, name: "x", packLabel: "26 L can", packs: 2, urgency: "regular" }] }));
    const b = doc(collection(dealerB.db, "dealerOrders"));
    await setDoc(b, list(dealerB, { lines: [{ sku: SKU_A, name: "x", packLabel: "26 L can", packs: 1, urgency: "very_urgent" }, { sku: SKU_B, name: "y", packLabel: "5 L can", packs: 4, urgency: "urgent" }] }));

    // The distributor put them together and changed the quantity (3 -> 4) before ordering.
    const r = await dist.call("placeOrder", {
      requestId: "t-dealer-combine-0001",
      fromDealerOrders: [a.id, b.id],
      lines: [
        { sku: SKU_A, packs: 4, urgency: "very_urgent" },
        { sku: SKU_B, packs: 4, urgency: "urgent" },
      ],
    });
    // ₹2,600 a can × 4 + ₹550 a can × 4 = ₹12,600 at Distributor prices.
    assert.equal(r.totalPaise, 1_260_000);
    const order = (await adminDb.doc(`orders/${r.orderId}`).get()).data();
    assert.deepEqual(order.fromDealerOrders.map((x) => x.dealerName).sort(), ["Dealer A", "Dealer B"]);
    assert.equal(order.lines.find((l) => l.sku === SKU_A).urgency, "very_urgent");
    for (const ref of [a, b]) {
      const x = (await adminDb.doc(`dealerOrders/${ref.id}`).get()).data();
      assert.equal(x.status, "accepted");
      assert.equal(x.orderId, r.orderId);
    }
    // The same lists can't be used twice.
    await rejectsWith(dist.call("placeOrder", { fromDealerOrders: [a.id], lines: [{ sku: SKU_A, packs: 1 }] }), "invalid-argument", /already/);
  });

  test("after ordering, how soon it's needed can change until dispatch, and nothing else", async () => {
    const r = await dist.call("placeOrder", { requestId: "t-urgency-order-0001", lines: [{ sku: SKU_A, packs: 1, urgency: "regular" }] });
    const ref = doc(dist.db, "orders", r.orderId);
    assert.deepEqual((await adminDb.doc(`orders/${r.orderId}`).get()).data().urgencyBySku, { [SKU_A]: "regular" });
    const by = { uid: "t-dist", name: "Karnal Auto Spares", role: "distributor" };
    await updateDoc(ref, { urgencyBySku: { [SKU_A]: "very_urgent" }, urgencyUpdatedBy: by, urgencyUpdatedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    await denied(updateDoc(ref, { totalPaise: 1 }));
    await denied(updateDoc(ref, { status: "delivered" }));
    await denied(updateDoc(ref, { urgencyBySku: { [SKU_A]: "urgent" }, urgencyUpdatedBy: { ...by, uid: "someone-else" } }));
    // The salesperson who placed it may change it too; another dealer's distributor may not.
    await adminDb.doc(`orders/${r.orderId}`).update({ salespersonId: sp.uid });
    await updateDoc(doc(sp.db, "orders", r.orderId), { urgencyBySku: { [SKU_A]: "urgent" }, urgencyUpdatedBy: { uid: sp.uid }, updatedAt: serverTimestamp() });
    // Once dispatched, it can't change.
    await adminDb.doc(`orders/${r.orderId}`).update({ status: "dispatched" });
    await denied(updateDoc(ref, { urgencyBySku: { [SKU_A]: "regular" }, urgencyUpdatedBy: by, updatedAt: serverTimestamp() }));
  });

  test("placeOrder: only the lists' own distributor can use them", async () => {
    const a = doc(collection(dealerA.db, "dealerOrders"));
    await setDoc(a, list(dealerA));
    await rejectsWith(sp.call("placeOrder", { distributorId: "t-dist", fromDealerOrders: [a.id], lines: [{ sku: SKU_A, packs: 1 }] }), "permission-denied");
    await rejectsWith(dist.call("placeOrder", { fromDealerOrders: ["no-such-list"], lines: [{ sku: SKU_A, packs: 1 }] }), "not-found");
    const x = (await adminDb.doc(`dealerOrders/${a.id}`).get()).data();
    assert.equal(x.status, "sent");
  });
});

describe("changeOrder: the placer changes or deletes an order until it's accepted (29 Dec 2026)", () => {
  test("the placer changes products and packs; re-priced; kept in changeLog; others can't", async () => {
    const r = await dist.call("placeOrder", { requestId: "t-change-order-0001", lines: [{ sku: SKU_A, packs: 1, urgency: "regular" }] });
    await rejectsWith(sp.call("changeOrder", { orderId: r.orderId, action: "edit", lines: [{ sku: SKU_A, packs: 9 }] }), "permission-denied");
    const c = await dist.call("changeOrder", { orderId: r.orderId, action: "edit", lines: [{ sku: SKU_A, packs: 2, urgency: "urgent" }, { sku: SKU_B, packs: 1 }] });
    // ₹2,600 × 2 + ₹550 × 1 = ₹5,750
    assert.equal(c.totalPaise, 575_000);
    const o = (await adminDb.doc(`orders/${r.orderId}`).get()).data();
    assert.equal(o.totalPaise, 575_000);
    assert.equal(o.totalQty, 3);
    assert.equal(o.urgencyBySku[SKU_A], "urgent");
    assert.equal(o.status, "pending");
    assert.equal(o.changeLog.length, 1);
    assert.equal(o.changeLog[0].action, "changed");
    assert.match(o.changeLog[0].after, /x2/);
  });

  test("once accepted it can't be changed or deleted by the placer", async () => {
    const r = await dist.call("placeOrder", { requestId: "t-change-order-0002", lines: [{ sku: SKU_A, packs: 1 }] });
    await adminDb.doc(`orders/${r.orderId}`).update({ status: "accepted" });
    await rejectsWith(dist.call("changeOrder", { orderId: r.orderId, action: "edit", lines: [{ sku: SKU_A, packs: 2 }] }), "failed-precondition", /accepted/);
    await rejectsWith(dist.call("changeOrder", { orderId: r.orderId, action: "delete" }), "failed-precondition");
  });

  test("delete hides the order (kept, cancelled) and the dealer lists wait again", async () => {
    const a = doc(collection(dealerA.db, "dealerOrders"));
    await setDoc(a, list(dealerA));
    const r = await dist.call("placeOrder", { requestId: "t-change-order-0003", fromDealerOrders: [a.id], lines: [{ sku: SKU_A, packs: 2 }] });
    assert.equal((await adminDb.doc(`dealerOrders/${a.id}`).get()).data().status, "accepted");
    await dist.call("changeOrder", { orderId: r.orderId, action: "delete" });
    const o = (await adminDb.doc(`orders/${r.orderId}`).get()).data();
    assert.equal(o.deleted, true);
    assert.equal(o.status, "cancelled");
    assert.match(o.cancelReason, /Deleted by/);
    const l = (await adminDb.doc(`dealerOrders/${a.id}`).get()).data();
    assert.equal(l.status, "sent");
    assert.equal(l.orderId, undefined);
    // Gone for good from the placer's point of view.
    await rejectsWith(dist.call("changeOrder", { orderId: r.orderId, action: "delete" }), "not-found");
  });
});

describe("the dealer sees their list's order progress (30 Dec 2026)", () => {
  test("placing, accepting and marking ready copy the order's status onto the dealer list", async () => {
    const office = await as("admin");
    const a = doc(collection(dealerA.db, "dealerOrders"));
    await setDoc(a, list(dealerA));
    const r = await dist.call("placeOrder", { requestId: "t-dealer-status-0001", fromDealerOrders: [a.id], lines: [{ sku: SKU_A, packs: 2 }] });
    const statusOf = async () => (await getDoc(doc(dealerA.db, "dealerOrders", a.id))).data().orderStatus;
    assert.equal(await statusOf(), "pending");
    await office.call("setOrderStatus", { orderId: r.orderId, status: "accepted" });
    assert.equal(await statusOf(), "accepted");
    await office.call("setOrderStatus", { orderId: r.orderId, status: "cancelled", note: "test" });
    assert.equal(await statusOf(), "cancelled");
  });

  test("a distributor orders only within their type and their allotted products (30 Dec 2026)", async () => {
    const distDoc = adminDb.doc("distributors/t-dist");
    const before = await distDoc.get();
    try {
      // Automotive can't order an Industrial product (SKU_A is Industrial).
      await distDoc.set({ name: "Karnal Auto Spares", distributorType: "Automotive", assignedProducts: [], deleted: false });
      await rejectsWith(dist.call("placeOrder", { lines: [{ sku: SKU_A, packs: 1 }] }), "failed-precondition", /can't order/);
      const preview = await dist.call("placeOrder", { preview: true, lines: [{ sku: SKU_A, packs: 1 }] });
      assert.deepEqual(preview.unpriced, [{ sku: SKU_A, reason: "Not on your products" }]);
      const prices = await dist.call("getMyPrices", {});
      assert.equal(prices.rows.find((r) => r.sku === SKU_A).canOrder, false);

      // Industrial with other products allotted: still no; with this one allotted: yes.
      await distDoc.set({ name: "Karnal Auto Spares", distributorType: "Industrial", assignedProducts: [{ productId: "some-other-oil", productName: "X", category: "y" }], deleted: false });
      await rejectsWith(dist.call("placeOrder", { lines: [{ sku: SKU_A, packs: 1 }] }), "failed-precondition");
      await distDoc.set({ name: "Karnal Auto Spares", distributorType: "Industrial", assignedProducts: [{ productId: "test-dealer-oil-68", productName: "TEST DEALER OIL 68", category: "bulk_oil" }], deleted: false });
      const ok = await dist.call("placeOrder", { preview: true, lines: [{ sku: SKU_A, packs: 1 }] });
      assert.deepEqual(ok.unpriced, []);
      assert.equal((await dist.call("getMyPrices", {})).rows.find((r) => r.sku === SKU_A).canOrder, true);

      // A salesperson sees the same limits for the distributor they're ordering for.
      await distDoc.set({ name: "Karnal Auto Spares", distributorType: "Automotive", assignedProducts: [], deleted: false });
      assert.equal((await sp.call("getMyPrices", { distributorId: "t-dist" })).rows.find((r) => r.sku === SKU_A).canOrder, false);
    } finally {
      if (before.exists) await distDoc.set(before.data());
      else await distDoc.delete();
    }
  });

  test("a salesperson makes a list for their own dealer; it goes to the distributor like the dealer's own", async () => {
    const mine = await makeDealer("t-do-dealer-sp@technofluid.test", "SP Dealer", "t-dist");
    await adminDb.doc(`dealers/${mine.uid}`).update({ salespersonId: sp.uid });
    const madeBy = { uid: sp.uid, name: "Test Sales", role: "salesperson" };
    const forMine = (over = {}) => list(mine, { salespersonId: sp.uid, madeBy, ...over });

    const ref = doc(collection(sp.db, "dealerOrders"));
    await setDoc(ref, forMine());
    // Not without saying who made it, not for another salesperson's dealer, not to another distributor.
    await denied(setDoc(doc(collection(sp.db, "dealerOrders")), list(mine, { salespersonId: sp.uid })));
    await denied(setDoc(doc(collection(sp.db, "dealerOrders")), list(dealerA, { salespersonId: sp.uid, madeBy })));
    await denied(setDoc(doc(collection(sp.db, "dealerOrders")), forMine({ distributorId: "t-other-dist" })));
    await denied(setDoc(doc(collection(sp.db, "dealerOrders")), forMine({ status: "accepted" })));

    // The dealer sees it; the salesperson can change it while it waits.
    assert.equal((await getDoc(doc(mine.db, "dealerOrders", ref.id))).data().madeBy.name, "Test Sales");
    await updateDoc(ref, { lines: [{ sku: SKU_A, name: "x", packLabel: "26 L can", packs: 3, urgency: "urgent" }], updatedAt: serverTimestamp() });

    // The distributor approves it by placing the order (at Distributor prices).
    const r = await dist.call("placeOrder", { requestId: "t-sp-dealer-list-0001", fromDealerOrders: [ref.id], lines: [{ sku: SKU_A, packs: 3, urgency: "urgent" }] });
    assert.equal(r.totalPaise, 3 * 26 * 10000);
    const after = (await adminDb.doc(`dealerOrders/${ref.id}`).get()).data();
    assert.equal(after.status, "accepted");
    await denied(updateDoc(ref, { status: "cancelled", cancelledAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });
});
