/**
 * Website enquiries through submitAreaEnquiry (Sharnya, 30 Dec 2026): a covered PIN code goes to
 * that area's distributor(s), anything else to the office; spam limits; who may read and change.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { adminDb, as, closeClients, denied, rejectsWith, seedStaff, signedOut, STAFF } from "./helpers.mjs";

const PIN = "999111";
const dist = (id, over = {}) =>
  adminDb.doc(`distributors/${id}`).set({ name: id, status: "approved", isActive: true, deleted: false, servicePincodes: [PIN], createdBy: STAFF.admin.uid, ...over });
const msg = (over = {}) => ({ name: "Test Visitor", phone: "9876500001", message: "Need 20 L hydraulic oil", pincode: PIN, ...over });
const made = [];

before(async () => {
  await seedStaff();
  await dist("t-enq-a");
  await dist("t-enq-b"); // overlapping PIN lists: both get it
  await dist("t-enq-off", { isActive: false }); // switched off: never gets it
  for (const d of (await adminDb.collection("enquiry_limits").get()).docs) await d.ref.delete();
});

after(async () => {
  for (const id of ["t-enq-a", "t-enq-b", "t-enq-off"]) await adminDb.doc(`distributors/${id}`).delete();
  for (const id of made) await adminDb.doc(`enquiries/${id}`).delete();
  for (const d of (await adminDb.collection("notifications").where("link", "==", "/distributor/enquiries").get()).docs) await d.ref.delete();
  for (const d of (await adminDb.collection("enquiry_limits").get()).docs) await d.ref.delete();
  await closeClients();
});

const latest = async (phone) => {
  const d = (await adminDb.collection("enquiries").where("phone", "==", phone).get()).docs.sort((a, b) => b.createTime.toMillis() - a.createTime.toMillis())[0];
  if (d) made.push(d.id);
  return d;
};

describe("website enquiries (30 Dec 2026)", () => {
  test("a covered PIN code goes to every active distributor covering it, with a notification", async () => {
    const r = await signedOut().call("submitAreaEnquiry", msg());
    assert.deepEqual(r, { ok: true, toDistributor: true });
    const e = (await latest("9876500001")).data();
    assert.deepEqual([...e.distributorIds].sort(), ["t-enq-a", "t-enq-b"]);
    assert.equal(e.status, "new");
    const n = await adminDb.collection("notifications").where("userId", "==", "t-enq-a").where("link", "==", "/distributor/enquiries").get();
    assert.equal(n.size, 1);
  });

  test("no PIN code, or one nobody covers, goes to the office", async () => {
    assert.deepEqual(await signedOut().call("submitAreaEnquiry", msg({ phone: "9876500002", pincode: "" })), { ok: true, toDistributor: false });
    assert.deepEqual((await latest("9876500002")).data().distributorIds, []);
    assert.deepEqual(await signedOut().call("submitAreaEnquiry", msg({ phone: "9876500003", pincode: "110001" })), { ok: true, toDistributor: false });
  });

  test("bad input is refused; a filled hidden field saves nothing", async () => {
    await rejectsWith(signedOut().call("submitAreaEnquiry", msg({ phone: "12345" })), "invalid-argument", /mobile/);
    await rejectsWith(signedOut().call("submitAreaEnquiry", msg({ pincode: "12" })), "invalid-argument", /PIN/);
    assert.deepEqual(await signedOut().call("submitAreaEnquiry", msg({ phone: "9876500004", website: "spam.example" })), { ok: true });
    assert.equal(await latest("9876500004"), undefined);
  });

  test("3 a day per mobile number", async () => {
    for (let i = 0; i < 3; i++) await signedOut().call("submitAreaEnquiry", msg({ phone: "9876500005", pincode: "" }));
    await rejectsWith(signedOut().call("submitAreaEnquiry", msg({ phone: "9876500005", pincode: "" })), "resource-exhausted", /call or WhatsApp/);
    for (const d of (await adminDb.collection("enquiries").where("phone", "==", "9876500005").get()).docs) made.push(d.id);
  });

  test("a distributor reads only theirs and can only mark it done; the office reads all", async () => {
    const mine = (await latest("9876500001")).id;
    const office = (await latest("9876500002")).id;
    await adminDb.doc("users/t-enq-a").set({ role: "distributor", status: "approved", isActive: true, deleted: false });
    // Sign in as the distributor through a custom user (the helper has a fixed distributor login).
    const { adminAuth, signInWith } = await import("./helpers.mjs");
    await adminAuth.deleteUser("t-enq-a").catch(() => {});
    await adminAuth.createUser({ uid: "t-enq-a", email: "t-enq-a@technofluid.test", password: "enq-test-pass-1" });
    const d = await signInWith("t-enq-a@technofluid.test", "enq-test-pass-1");
    assert.equal((await getDoc(doc(d.db, "enquiries", mine))).data().name, "Test Visitor");
    await denied(getDoc(doc(d.db, "enquiries", office)));
    await updateDoc(doc(d.db, "enquiries", mine), { status: "handled", handledBy: "t-enq-a", updatedAt: new Date() });
    await denied(updateDoc(doc(d.db, "enquiries", mine), { phone: "9000000000" }));
    await denied(updateDoc(doc(d.db, "enquiries", mine), { distributorIds: ["t-enq-a", "someone"] }));
    const admin = await as("admin");
    assert.ok((await getDoc(doc(admin.db, "enquiries", office))).exists());
    await adminAuth.deleteUser("t-enq-a").catch(() => {});
    await adminDb.doc("users/t-enq-a").delete();
  });
});
