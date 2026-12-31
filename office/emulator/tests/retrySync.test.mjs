/**
 * retrySync (30 Dec 2026): the four "try again" functions merged into one. Each kind keeps
 * its old rights and answer.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { adminDb, as, closeClients, rejectsWith, seedStaff } from "./helpers.mjs";

before(async () => {
  await seedStaff();
  // A sale and a purchase that failed to reach the books (a "try again" only flips them back).
  await adminDb.doc("sales/t-retry-sale").set({ syncStatus: "SYNCED", cancelSyncStatus: "FAILED", deleted: false });
  await adminDb.doc("purchases/t-retry-pur").set({ syncStatus: "SYNCED", deleted: false });
});
after(async () => {
  for (const p of ["sales/t-retry-sale", "purchases/t-retry-pur"]) await adminDb.doc(p).delete();
  await closeClients();
});

describe("retrySync (30 Dec 2026)", () => {
  test("a failed sale cancel is queued again; nothing to retry says so", async () => {
    const accounts = await as("accounts");
    assert.deepEqual(await accounts.call("retrySync", { kind: "sale", saleId: "t-retry-sale" }), { saleId: "t-retry-sale", retrying: "cancel" });
    assert.equal((await adminDb.doc("sales/t-retry-sale").get()).data().cancelSyncStatus, "PENDING");
    assert.deepEqual(await accounts.call("retrySync", { kind: "purchase", purchaseId: "t-retry-pur" }), { purchaseId: "t-retry-pur", retrying: null });
  });

  test("rights stay per kind; an unknown kind is refused", async () => {
    const stock = await as("stock");
    await rejectsWith(stock.call("retrySync", { kind: "sale", saleId: "t-retry-sale" }), "permission-denied");
    await rejectsWith(stock.call("retrySync", { kind: "money", entryId: "x" }), "permission-denied");
    const accounts = await as("accounts");
    await rejectsWith(accounts.call("retrySync", { kind: "nope" }), "invalid-argument");
    await rejectsWith(accounts.call("retrySync", { kind: "sale", saleId: "missing" }), "not-found");
  });
});
