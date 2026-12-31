/**
 * Purchases (brief: docs/office/purchases-brief.md) with the fake Humble Ledger: the
 * shared rules table against the server's copy, PB numbering, duplicates, stock in (and
 * "already counted"), posting (inventory + input GST against the supplier, payouts),
 * payments later, cancelling, "books not connected", and the rules.
 * Real rules and Cloud Functions in throw-away emulators. Made-up suppliers only.
 *
 *   npm run test:emulator
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { collection, doc, getDoc, getDocs, query, setDoc, where } from "firebase/firestore";
import { adminDb, as, closeClients, denied, PROJECT, rejectsWith, seedStaff } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CASES = JSON.parse(readFileSync(path.resolve(here, "../../core/src/purchase.cases.json"), "utf8"));
const fnRequire = createRequire(path.join(path.resolve(here, "../../../firebase/functions"), "package.json"));
const model = fnRequire("./lib/purchases/purchaseModel.js");
const { syncPurchase } = fnRequire("./lib/purchases/sync.js");
const { reconcileLedgerOnce } = fnRequire("./lib/money/sync.js");
const { FakeHlClient } = fnRequire("./lib/ledger/fakeHlClient.js");
const { NotConnectedHlClient, HlError } = fnRequire("./lib/ledger/hlClient.js");
const fnAdminApp = fnRequire("firebase-admin/app").initializeApp({ projectId: PROJECT }, `fn-purchases-${process.pid}`);
const libDb = fnRequire("firebase-admin/firestore").getFirestore(fnAdminApp);

let admin, accounts, stock;
let n = 0;
const rid = () => `test-pur-${process.pid}-${Date.now()}-${n++}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() - 86_400_000));
const fy = model.purchaseFinancialYear(yesterday);
const get = async (col, id) => (await adminDb.doc(`${col}/${id}`).get()).data();
const control = (data) => adminDb.doc("_fakeHl/control").set(data);

async function waitFor(fn, what, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(200);
  }
}
const status = (col, id, want, field = "syncStatus") => waitFor(async () => ((await get(col, id))?.[field] === want ? get(col, id) : null), `${col}/${id} ${field}=${want}`);
const txn = async (sourceId) => (await adminDb.doc(`_fakeHl/books/txns/technofluid-office~${sourceId}`).get()).data();
async function accountIdByName(name) {
  const s = await adminDb.collection("_fakeHl/books/accounts").where("nameLower", "==", name.toLowerCase()).get();
  return s.docs[0]?.id ?? null;
}
/** The txn that undid a cancelled purchase: HL's bill cancel when it was kept as a supplier bill, else our reversal. */
const cancelTxn = async (purchaseId) => {
  const p = (await adminDb.doc(`purchases/${purchaseId}`).get()).data();
  return p?.hlBillId ? txn(`billcancel_${p.hlBillId}`) : txn(`purchase_${purchaseId}:cancel`);
};
const net = (legs) => legs.reduce((s, l) => s + (l.type === "DEBIT" ? l.amountPaise : -l.amountPaise), 0);

// Made-up stock items: a raw material, a consumable, a bought-in product pool, a premix, one with no unit.
const ITEMS = {
  oil: { kind: "raw_material", name: "TEST PUR Base Oil", baseUnit: "L" },
  can: { kind: "consumable", name: "TEST PUR 26 L Can", baseUnit: "piece" },
  pool: { kind: "product_pool", name: "TEST PUR Bought Grease", baseUnit: "kg" },
  premix: { kind: "premix", name: "TEST PUR Premix", baseUnit: "L" },
  nounit: { kind: "raw_material", name: "TEST PUR Additive", baseUnit: null },
};
const itemId = (k) => `test-pur-${k}`;

const partyInput = (name, over = {}) => ({
  name,
  kinds: ["supplier"],
  phones: [],
  email: null,
  gstin: null,
  address: { line1: "", line2: "", city: "Karnal", district: "", pincode: "", stateCode: "06" },
  priceTier: null,
  creditLimitPaise: null,
  notes: null,
  ...over,
});

/** A bill of 500 L base oil at ₹90/L, 18 % — ₹53,100.00 from a Haryana supplier. */
const oilBill = (supplierEntityId, over = {}) => ({
  requestId: rid(),
  supplierEntityId,
  billNo: "TP-001",
  billDate: yesterday,
  lines: [{ itemId: itemId("oil"), qtyMilli: 500_000, taxablePaise: 4_500_000, gstRateBp: 1800 }],
  freightPaise: 0,
  roundOffPaise: 0,
  supplierBillTotalPaise: 5_310_000,
  payments: [],
  stockAlreadyCounted: false,
  note: null,
  ...over,
});
const buy = (who, data) => who.call("createPurchase", data);

async function wipe() {
  for (const c of ["purchases", "purchaseRequests", "purchaseSync", "purchaseSeries", "moneyEntries", "moneyRequests", "registers", "_fakeHl/books/customers", "_fakeHl/books/accounts", "_fakeHl/books/txns", "_fakeHl/books/invoices", "_fakeHl/books/bills", "_fakeHl/books/log"]) {
    const s = await adminDb.collection(c).get();
    await Promise.all(s.docs.map((d) => d.ref.delete()));
  }
  await adminDb.doc("_fakeHl/control").delete();
  const ids = Object.keys(ITEMS).map(itemId);
  const moves = await adminDb.collection("stockMovements").where("itemId", "in", ids).get();
  await Promise.all(moves.docs.map((d) => d.ref.delete()));
  for (const id of ids) await adminDb.doc(`stockItems/${id}`).delete();
  const ents = await adminDb.collection("entities").where("nameLower", ">=", "test pur").where("nameLower", "<", "test pus").get();
  for (const d of ents.docs) {
    const h = await d.ref.collection("history").get();
    await Promise.all(h.docs.map((x) => x.ref.delete()));
    await d.ref.delete();
  }
}

let haryana, delhi, unregistered;

before(async () => {
  await seedStaff();
  await wipe();
  [admin, accounts, stock] = await Promise.all([as("admin"), as("accounts"), as("stock")]);
  for (const [k, it] of Object.entries(ITEMS)) {
    await adminDb.doc(`stockItems/${itemId(k)}`).set({ ...it, nameLower: it.name.toLowerCase(), code: null, aliases: [], onHandMilli: k === "oil" ? 100_000 : 0, lastMovementAt: null, deleted: false });
  }
  haryana = (await accounts.call("saveEntity", { requestId: rid(), input: partyInput("TEST PUR Haryana Oils", { gstin: "06AACCF5678G1ZH" }) })).entityId;
  delhi = (await accounts.call("saveEntity", { requestId: rid(), input: partyInput("TEST PUR Delhi Cans", { gstin: "07AABCD1234E1ZA", address: { stateCode: "07" } }) })).entityId;
  unregistered = (await accounts.call("saveEntity", { requestId: rid(), input: partyInput("TEST PUR Local Grease") })).entityId;
  await admin.call("ensureDefaultRegisters", {});
  for (const [col, id] of [["entities", haryana], ["entities", delhi], ["entities", unregistered], ["registers", "default-cash"], ["registers", "default-bank"]]) await status(col, id, "SYNCED");
});

after(async () => {
  await wipe();
  await closeClients();
  await libDb.terminate();
  await fnRequire("firebase-admin/app").deleteApp(fnAdminApp);
});

describe("the shared rules table (purchase.cases.json) against the server's copy", () => {
  test("pricing, header and totals checks, references, bill-number keys, round-off, FY", () => {
    for (const c of CASES.price) {
      const r = model.pricePurchase({ items: CASES.items, lines: c.input.lines, freightPaise: c.input.freightPaise, supplierStateCode: c.input.supplierState, sellerStateCode: CASES.seller, roundOffPaise: c.input.roundOffPaise, afterGstPaise: c.input.afterGstPaise ?? 0 });
      const got = !r.ok
        ? { errors: r.errors }
        : (() => {
            const { byRate, ...totals } = r.totals;
            return {
              lines: r.lines.map(({ itemName, printName, itemKind, baseUnit, ...l }) => l),
              freight: r.freight,
              totals,
              ...("byRate" in c.expect ? { byRate } : {}),
            };
          })();
      assert.deepEqual(got, c.expect, c.case);
    }
    for (const c of CASES.header) assert.equal(model.purchaseError({ ...CASES.headerBase, ...c.input }, CASES.today), c.expect, c.case);
    for (const c of CASES.totals) assert.equal(model.purchaseTotalsError(c.totals, c.supplierTotal, c.payments), c.expect, c.case);
    for (const c of CASES.refs) assert.equal(model.purchaseRef(c.fy, c.seq), c.expect);
    for (const c of CASES.billNoKeys) assert.equal(model.billNoKey(c.in), c.expect);
    for (const c of CASES.roundOff) assert.equal(model.suggestRoundOff(c.exact), c.expect);
    for (const c of CASES.fy) assert.equal(model.purchaseFinancialYear(c.date), c.expect);
  });
});

describe("recording a bill", () => {
  const ids = {};

  test("Haryana supplier: PB number, re-priced, stock in with no money on the stock line, CGST + SGST input, paid part now", async () => {
    const r = await buy(accounts, oilBill(haryana, { payments: [{ registerId: "default-cash", amountPaise: 1_000_000 }] }));
    assert.equal(r.ref, `PB/${fy}/0001`);
    assert.equal(r.billTotalPaise, 5_310_000);
    ids.oil = r.purchaseId;

    const p = await status("purchases", r.purchaseId, "SYNCED");
    assert.equal(p.supplyType, "INTRA");
    assert.equal(p.billNoKey, "TP-001");
    assert.equal(p.lines[0].unitCostPaise, 9000); // ₹90.00 / L
    assert.equal(p.lines[0].lineCostPaise, 4_500_000);
    assert.equal(p.paidAtPurchasePaise, 1_000_000);

    // Stock: +500 L in base units; the diary line says where it came from but carries no money.
    assert.equal((await get("stockItems", itemId("oil"))).onHandMilli, 600_000);
    const m = await get("stockMovements", p.stockMovementIds[0]);
    assert.equal(m.type, "PURCHASE");
    assert.equal(m.qtyMilli, 500_000);
    assert.equal(m.note, `Bought · PB/${fy}/0001`);
    assert.equal(m.journalDate, yesterday);
    for (const k of Object.keys(m)) assert.doesNotMatch(k, /paise|cost|price|supplier/i, `no money on the stock line (${k})`);

    // Books: DR inventory 45,000 + DR input CGST/SGST 4,050 each = CR supplier 53,100.
    const t = await txn(`purchase_${r.purchaseId}:bill`);
    assert.equal(t.postingType, "PURCHASE");
    const named = {
      [(await get("entities", haryana)).hlAccountId]: "supplier",
      [await accountIdByName("Inventory · Purchased stock")]: "inventory",
      [await accountIdByName("Input CGST")]: "cgst",
      [await accountIdByName("Input SGST")]: "sgst",
    };
    assert.deepEqual(t.legs.map((l) => [named[l.accountId], l.type, l.amountPaise]), [
      ["inventory", "DEBIT", 4_500_000],
      ["cgst", "DEBIT", 405_000],
      ["sgst", "DEBIT", 405_000],
      ["supplier", "CREDIT", 5_310_000],
    ]);
    assert.deepEqual(p.hlLegs, t.legs);
    // The payment with the bill: a payout from cash to the supplier.
    const pay = await txn(`purchase_${r.purchaseId}:payout_0`);
    assert.equal(pay.postingType, "PAYOUT");
    assert.equal(pay.legs.find((l) => l.type === "DEBIT").accountId, (await get("entities", haryana)).hlAccountId);
    assert.deepEqual(p.paymentTxnIds, [p.payments[0].hlTxnId]);
  });

  test("the same supplier's bill number twice is refused (spaces and capitals ignored); retries are harmless", async () => {
    await rejectsWith(buy(accounts, oilBill(haryana, { billNo: " tp-001 " })), "already-exists", new RegExp(`PB/${fy}/0001`));
    const again = oilBill(delhi, { billNo: "TP-001", lines: [{ itemId: itemId("can"), qtyMilli: 10_000, taxablePaise: 100_000, gstRateBp: 1800 }], supplierBillTotalPaise: 118_000 });
    const a = await buy(accounts, again);
    const b = await buy(accounts, again); // same requestId → the same answer, nothing new
    assert.equal(b.alreadyDone, true);
    assert.equal(b.purchaseId, a.purchaseId);
    assert.equal(a.ref, `PB/${fy}/0002`);
    assert.equal((await get("stockItems", itemId("can"))).onHandMilli, 10_000);
  });

  test("Delhi supplier: IGST, freight at the highest rate, round-off; a total that doesn't match is refused with both figures", async () => {
    const bill = {
      billNo: "DC/77",
      lines: [{ itemId: itemId("can"), qtyMilli: 200_000, taxablePaise: 1_234_567, gstRateBp: 1800 }],
      freightPaise: 10_000,
      roundOffPaise: -9,
    };
    // exact 1,234,567 + 10,000 = 1,244,567 taxable; IGST 18 % = 224,022 → 1,468,589; −9 → 1,468,580.
    await rejectsWith(buy(accounts, oilBill(delhi, { ...bill, supplierBillTotalPaise: 1_468_600 })), "invalid-argument", /₹14,685\.80.*₹14,686\. /);
    const r = await buy(accounts, oilBill(delhi, { ...bill, supplierBillTotalPaise: 1_468_580 }));
    const p = await status("purchases", r.purchaseId, "SYNCED");
    assert.equal(p.supplyType, "INTER");
    assert.equal(p.freight.igstPaise, 1_800);
    // An older app's one freight amount is stored as one "Freight" charge.
    assert.deepEqual(p.charges, [{ label: "Freight", amountPaise: 10_000 }]);
    assert.deepEqual(p.afterGstCharges, []);
    assert.equal(p.totals.subtotalPaise, 1_244_558);
    const t = await txn(`purchase_${r.purchaseId}:bill`);
    assert.equal(net(t.legs), 0);
    assert.deepEqual(t.legs.map((l) => [l.type, l.amountPaise]), [["DEBIT", 1_244_558], ["DEBIT", 224_022], ["CREDIT", 1_468_580]]);
  });

  test("named charges: loading before GST is taxed, a toll after GST isn't; both go into the stock account", async () => {
    // Like Paras's bill: 3,150 L at ₹147 = ₹4,63,050 + loading ₹300, IGST 18 % = ₹83,403, plus a ₹50 toll after GST.
    const bill = {
      billNo: "PPSI/944",
      lines: [{ itemId: itemId("oil"), qtyMilli: 3_150_000, taxablePaise: 46_305_000, gstRateBp: 1800 }],
      freightPaise: undefined,
      charges: [{ label: "Loading", amountPaise: 30_000 }],
      afterGstCharges: [{ label: "Toll", amountPaise: 5_000 }],
    };
    await rejectsWith(buy(accounts, oilBill(delhi, { ...bill, afterGstCharges: [{ label: " ", amountPaise: 5_000 }], supplierBillTotalPaise: 54_680_300 })), "invalid-argument", /needs a name/);
    await rejectsWith(buy(accounts, oilBill(delhi, { ...bill, supplierBillTotalPaise: 54_675_300 })), "invalid-argument", /₹5,46,803 but/);
    const r = await buy(accounts, oilBill(delhi, { ...bill, supplierBillTotalPaise: 54_680_300 }));
    assert.equal(r.billTotalPaise, 54_680_300);
    const p = await status("purchases", r.purchaseId, "SYNCED");
    assert.deepEqual(p.charges, [{ label: "Loading", amountPaise: 30_000 }]);
    assert.deepEqual(p.afterGstCharges, [{ label: "Toll", amountPaise: 5_000 }]);
    assert.equal(p.freight.taxablePaise, 30_000);
    assert.equal(p.totals.igstPaise, 8_340_300);
    assert.equal(p.totals.afterGstPaise, 5_000);
    assert.equal(p.totals.subtotalPaise, 46_340_000);
    const t = await txn(`purchase_${r.purchaseId}:bill`);
    assert.equal(net(t.legs), 0);
    assert.deepEqual(t.legs.map((l) => [l.type, l.amountPaise]), [["DEBIT", 46_340_000], ["DEBIT", 8_340_300], ["CREDIT", 54_680_300]]);
  });

  test("goods already counted in stock: the books only, no stock line", async () => {
    const before = (await get("stockItems", itemId("oil"))).onHandMilli;
    const r = await buy(accounts, oilBill(haryana, { billNo: "TP-002", stockAlreadyCounted: true }));
    const p = await status("purchases", r.purchaseId, "SYNCED");
    assert.deepEqual(p.stockMovementIds, []);
    assert.equal((await get("stockItems", itemId("oil"))).onHandMilli, before);
    assert.ok(await txn(`purchase_${r.purchaseId}:bill`));
  });

  test("unregistered supplier: GST refused, 0 % accepted, no input-tax legs", async () => {
    const line = { itemId: itemId("pool"), qtyMilli: 50_000, taxablePaise: 800_000, gstRateBp: 1800 };
    await rejectsWith(buy(accounts, oilBill(unregistered, { billNo: "L-1", lines: [line], supplierBillTotalPaise: 944_000 })), "invalid-argument", /no GSTIN/);
    const r = await buy(accounts, oilBill(unregistered, { billNo: "L-1", lines: [{ ...line, gstRateBp: 0 }], supplierBillTotalPaise: 800_000 }));
    const p = await status("purchases", r.purchaseId, "SYNCED");
    assert.equal(p.supplyType, "NONE");
    assert.equal(p.supplier.gstin, null);
    const t = await txn(`purchase_${r.purchaseId}:bill`);
    assert.equal(t.legs.length, 2);
    assert.equal((await get("stockItems", itemId("pool"))).onHandMilli, 50_000);
  });

  test("refused: premix, an item with no unit, the walk-in, a future date; Stock & Production can't record", async () => {
    const one = (k) => [{ itemId: itemId(k), qtyMilli: 1_000, taxablePaise: 10_000, gstRateBp: 1800 }];
    await rejectsWith(buy(accounts, oilBill(haryana, { billNo: "X1", lines: one("premix"), supplierBillTotalPaise: 11_800 })), "invalid-argument", /made in the factory/);
    await rejectsWith(buy(accounts, oilBill(haryana, { billNo: "X2", lines: one("nounit"), supplierBillTotalPaise: 11_800 })), "invalid-argument", /no unit/);
    await rejectsWith(buy(accounts, oilBill("walk-in-customer", { billNo: "X3" })), "invalid-argument", /walk-in/);
    await rejectsWith(buy(accounts, oilBill(haryana, { billNo: "X4", billDate: "2999-01-01" })), "invalid-argument", /future/);
    await rejectsWith(buy(stock, oilBill(haryana, { billNo: "X5" })), "permission-denied");
  });

  test("paying later: never more than still due, only to the bill's supplier; then paid in full", async () => {
    const pay = (amountPaise, to = haryana) =>
      accounts.call("recordMoneyEntry", {
        requestId: rid(),
        from: { kind: "BANK", registerId: "default-bank" },
        to: { kind: "PARTY", entityId: to },
        amountPaise,
        businessDay: today,
        note: null,
        purchaseId: ids.oil,
      });
    // 53,100 − 10,000 paid with the bill = 43,100 due.
    await rejectsWith(pay(4_310_001), "invalid-argument", /still due/);
    await rejectsWith(pay(100, delhi), "invalid-argument", /Haryana Oils's bill/);
    const { entryId } = await pay(4_310_000);
    const e = await status("moneyEntries", entryId, "SYNCED");
    assert.equal(e.purchaseRef, `PB/${fy}/0001`);
    assert.ok(e.sideIds.includes(ids.oil));
    await rejectsWith(pay(1), "invalid-argument", /paid in full/);
  });
});

describe("cancelling", () => {
  test("stock goes back out, the books reverse exactly, a second cancel is refused, the stock line can't be undone on its own", async () => {
    const r = await buy(accounts, oilBill(haryana, { billNo: "TP-C1" }));
    const p = await status("purchases", r.purchaseId, "SYNCED");
    await rejectsWith(admin.call("reverseStockMovement", { movementId: p.stockMovementIds[0], note: "oops" }), "failed-precondition", /cancel the purchase/);
    const before = (await get("stockItems", itemId("oil"))).onHandMilli;

    await rejectsWith(accounts.call("cancelPurchase", { requestId: rid(), purchaseId: r.purchaseId, reason: " " }), "invalid-argument", /reason/);
    const c = await accounts.call("cancelPurchase", { requestId: rid(), purchaseId: r.purchaseId, reason: "Wrong rate typed" });
    assert.equal(c.ref, p.ref);
    assert.equal((await get("stockItems", itemId("oil"))).onHandMilli, before - 500_000);
    const back = await get("stockMovements", `purchasecancel_${r.purchaseId}-0`);
    assert.equal(back.type, "PURCHASE_CANCEL");
    assert.equal(back.qtyMilli, -500_000);
    assert.equal(back.journalDate, today);

    const done = await status("purchases", r.purchaseId, "SYNCED", "cancelSyncStatus");
    const bill = await txn(`purchase_${r.purchaseId}:bill`);
    // Kept as a supplier bill: HL's own cancel reverses the purchase and marks the bill CANCELLED.
    assert.ok(done.hlBillId);
    const hlBill = (await adminDb.doc(`_fakeHl/books/bills/${done.hlBillId}`).get()).data();
    assert.equal(hlBill.status, "CANCELLED");
    const rev = await txn(`billcancel_${done.hlBillId}`);
    assert.equal(rev.postingType, "REVERSAL");
    assert.equal(net([...bill.legs, ...rev.legs]), 0);
    for (const l of bill.legs) assert.ok(rev.legs.some((x) => x.accountId === l.accountId && x.amountPaise === l.amountPaise && x.type !== l.type));

    await rejectsWith(accounts.call("cancelPurchase", { requestId: rid(), purchaseId: r.purchaseId, reason: "again" }), "failed-precondition", /already cancelled/);
    // A cancelled bill's number can be entered again — in HL with our reference added (HL keeps numbers unique per party).
    const again = await buy(accounts, oilBill(haryana, { billNo: "TP-C1" }));
    const a = await status("purchases", again.purchaseId, "SYNCED");
    assert.equal(a.hlBillNumber, `TP-C1 · ${again.ref}`);
  });

  test("cancelled before it reached the books: posted first, then reversed (via Retry)", async () => {
    await control({ down: true });
    const r = await buy(accounts, oilBill(haryana, { billNo: "TP-C2", payments: [{ registerId: "default-cash", amountPaise: 500_000 }] }));
    await status("purchases", r.purchaseId, "FAILED");
    await accounts.call("cancelPurchase", { requestId: rid(), purchaseId: r.purchaseId, reason: "Duplicate of a paper bill" });
    assert.equal((await get("purchases", r.purchaseId)).cancelSyncStatus, null);
    await control({});
    assert.equal((await accounts.call("retrySync", { kind: "purchase", purchaseId: r.purchaseId })).retrying, "bill");
    const p = await status("purchases", r.purchaseId, "SYNCED", "cancelSyncStatus");
    assert.equal(p.syncStatus, "SYNCED");
    assert.ok(await txn(`purchase_${r.purchaseId}:payout_0`)); // the cash paid stays in the books
    assert.equal(net([...(await txn(`purchase_${r.purchaseId}:bill`)).legs, ...(await cancelTxn(r.purchaseId)).legs]), 0);

    // The supplier's statement labels all three from our own records (txnSources).
    const st = await accounts.call("getEntityStatement", { entityId: haryana, from: "2026-04-01", to: today });
    const whats = st.rows.map((x) => x.what);
    assert.ok(whats.includes(`Purchase ${p.ref} (bill TP-C2)`), whats.join(" | "));
    assert.ok(whats.includes(`Payment made for ${p.ref} (bill TP-C2)`), whats.join(" | "));
    assert.ok(whats.includes(`Purchase ${p.ref} cancelled`), whats.join(" | "));
  });
});

describe("time limit for cancelling", () => {
  test("Accounts may cancel only for 2 days after saving (Gaurav, 22 Dec 2026); Admin any time", async () => {
    const r = await buy(accounts, oilBill(haryana, { billNo: "TP-LIMIT" }));
    await status("purchases", r.purchaseId, "SYNCED");
    await adminDb.doc(`purchases/${r.purchaseId}`).update({ createdAt: new Date(Date.now() - 2 * 86_400_000 - 60_000) });
    await rejectsWith(accounts.call("cancelPurchase", { requestId: rid(), purchaseId: r.purchaseId, reason: "Too late" }), "permission-denied", /Only an Admin.*2 days/);
    await admin.call("cancelPurchase", { requestId: rid(), purchaseId: r.purchaseId, reason: "Admin fixes it" });
    assert.equal((await get("purchases", r.purchaseId)).status, "CANCELLED");
  });
});

describe("changing a bill (cancel + new number, 22 Dec 2026)", () => {
  const change = (who, purchaseId, purchase, reason = "Wrong quantity") => who.call("editPurchase", { requestId: rid(), purchaseId, reason, purchase });
  const strip = ({ requestId, ...rest }) => rest;

  test("the old one is cancelled, a new PB number replaces it, stock and the money paid move across", async () => {
    const r = await buy(accounts, oilBill(haryana, { billNo: "TP-CH1", payments: [{ registerId: "default-cash", amountPaise: 1_000_000 }] }));
    await status("purchases", r.purchaseId, "SYNCED");
    const before = (await get("stockItems", itemId("oil"))).onHandMilli;
    const bigger = strip(oilBill(haryana, { billNo: "TP-CH1", lines: [{ itemId: itemId("oil"), qtyMilli: 600_000, taxablePaise: 5_400_000, gstRateBp: 1800 }], supplierBillTotalPaise: 6_372_000 }));
    const e = await change(accounts, r.purchaseId, bigger);
    assert.equal(e.movedPaise, 1_000_000);
    assert.equal((await get("stockItems", itemId("oil"))).onHandMilli, before - 500_000 + 600_000);
    const o = await status("purchases", r.purchaseId, "SYNCED", "cancelSyncStatus");
    assert.equal(o.status, "CANCELLED");
    assert.deepEqual(o.cancel.replacedBy, { purchaseId: e.purchaseId, ref: e.ref });
    assert.ok(o.paybacks[0].hlTxnId);
    const n = await status("purchases", e.purchaseId, "SYNCED");
    assert.equal(n.replaces.ref, o.ref);
    assert.equal(n.paidAtPurchasePaise, 1_000_000);
    const back = (await adminDb.doc(`_fakeHl/books/txns/${o.paybacks[0].hlTxnId}`).get()).data();
    assert.equal(back.postingType, "REVERSAL");
    await rejectsWith(change(accounts, r.purchaseId, bigger), "failed-precondition", /already changed/);
  });

  test("refused past the 2-day limit for Accounts; Admin still can", async () => {
    const r = await buy(accounts, oilBill(haryana, { billNo: "TP-CH2" }));
    await status("purchases", r.purchaseId, "SYNCED");
    await adminDb.doc(`purchases/${r.purchaseId}`).update({ createdAt: new Date(Date.now() - 3 * 86_400_000) });
    const same = strip(oilBill(haryana, { billNo: "TP-CH2", note: "fixed" }));
    await rejectsWith(change(accounts, r.purchaseId, same), "permission-denied", /Only an Admin/);
    const e = await change(admin, r.purchaseId, same);
    assert.ok(e.ref);
  });
});

describe("review fixes", () => {
  const payFor = (purchaseId, amountPaise, requestId = rid()) =>
    accounts.call("recordMoneyEntry", {
      requestId,
      from: { kind: "BANK", registerId: "default-bank" },
      to: { kind: "PARTY", entityId: haryana },
      amountPaise,
      businessDay: today,
      note: null,
      purchaseId,
    });
  /** The fake books, with one call watched or broken. */
  const fakeWith = (over) => Object.assign(new FakeHlClient(libDb), over);

  test("two full-due payments at once: one is saved, the other refused; a retried request is the same payment", async () => {
    const r = await buy(accounts, oilBill(haryana, { billNo: "TP-R1" }));
    const p = await status("purchases", r.purchaseId, "SYNCED");
    const both = await Promise.allSettled([payFor(r.purchaseId, 5_310_000), payFor(r.purchaseId, 5_310_000)]);
    const ok = both.filter((x) => x.status === "fulfilled");
    const no = both.filter((x) => x.status === "rejected");
    assert.equal(ok.length, 1, JSON.stringify(both.map((x) => x.status)));
    assert.match(no[0].reason.message, /paid in full|still due/);
    const linked = await adminDb.collection("moneyEntries").where("purchaseId", "==", r.purchaseId).get();
    assert.equal(linked.size, 1);

    // The same request id again (a retry after a timeout) returns the first result, no second entry.
    const r2 = await buy(accounts, oilBill(haryana, { billNo: "TP-R1b" }));
    await status("purchases", r2.purchaseId, "SYNCED");
    const once = rid();
    const first = await payFor(r2.purchaseId, 1_000_000, once);
    const again = await payFor(r2.purchaseId, 1_000_000, once);
    assert.equal(again.entryId, first.entryId);
    assert.equal(again.alreadyDone, true);
    assert.equal((await adminDb.collection("moneyEntries").where("purchaseId", "==", r2.purchaseId).get()).size, 1);

    // A payment made later reads "Payment made for PB/…" on the supplier's statement.
    await status("moneyEntries", ok[0].value.entryId, "SYNCED");
    const st = await accounts.call("getEntityStatement", { entityId: haryana, from: "2026-04-01", to: today });
    assert.ok(st.rows.some((x) => x.what === `Payment made for ${p.ref}`), st.rows.map((x) => x.what).join(" | "));
  });

  test("a bill with a 0 % line and an 18 % line sends no single rate on its tax lines", async () => {
    await control({ down: true });
    const lines = [
      { itemId: itemId("oil"), qtyMilli: 100_000, taxablePaise: 1_000_000, gstRateBp: 1800 },
      { itemId: itemId("can"), qtyMilli: 10_000, taxablePaise: 100_000, gstRateBp: 0 },
    ];
    const r = await buy(accounts, oilBill(haryana, { billNo: "TP-MIX", lines, supplierBillTotalPaise: 1_280_000 }));
    await status("purchases", r.purchaseId, "FAILED");
    await control({});
    const seen = [];
    const fake = new FakeHlClient(libDb);
    const post = fake.postCustomerPurchase.bind(fake);
    fake.postCustomerPurchase = (x) => (seen.push(x), post(x));
    assert.equal(await syncPurchase(libDb, fake, r.purchaseId), "synced");
    assert.deepEqual(seen[0].taxLines.map((l) => [l.label, l.rateBp, l.amountPaise]), [["Input CGST", 0, 90_000], ["Input SGST", 0, 90_000]]);
  });

  test("the bill went in but its payment failed for good: the view knows, and cancelling still reverses the bill", async () => {
    const brokenPayout = () => fakeWith({ postPayout: async () => { throw new HlError("Payment account closed (test).", 400, false); } });

    // a) Cancelled after the failure.
    await control({ down: true });
    const a = await buy(accounts, oilBill(haryana, { billNo: "TP-PF1", payments: [{ registerId: "default-cash", amountPaise: 100_000 }] }));
    await status("purchases", a.purchaseId, "FAILED");
    await control({});
    assert.equal(await syncPurchase(libDb, brokenPayout(), a.purchaseId), "failed");
    const failed = await get("purchases", a.purchaseId);
    assert.equal(failed.syncStatus, "FAILED");
    assert.equal(failed.hlTxnId, `technofluid-office~purchase_${a.purchaseId}:bill`);
    assert.ok(Array.isArray(failed.hlLegs) && failed.hlLegs.length >= 2);
    await accounts.call("cancelPurchase", { requestId: rid(), purchaseId: a.purchaseId, reason: "Wrong supplier" });
    await status("purchases", a.purchaseId, "SYNCED", "cancelSyncStatus");
    assert.equal(net([...(await txn(`purchase_${a.purchaseId}:bill`)).legs, ...(await cancelTxn(a.purchaseId)).legs]), 0);

    // b) Cancelled before the bill went in; then the bill posts and its payment fails.
    await control({ down: true });
    const b = await buy(accounts, oilBill(haryana, { billNo: "TP-PF2", payments: [{ registerId: "default-cash", amountPaise: 100_000 }] }));
    await status("purchases", b.purchaseId, "FAILED");
    await accounts.call("cancelPurchase", { requestId: rid(), purchaseId: b.purchaseId, reason: "Entered twice" });
    assert.equal((await get("purchases", b.purchaseId)).cancelSyncStatus, null);
    await control({});
    assert.equal(await syncPurchase(libDb, brokenPayout(), b.purchaseId), "failed");
    await status("purchases", b.purchaseId, "SYNCED", "cancelSyncStatus");
    assert.equal(net([...(await txn(`purchase_${b.purchaseId}:bill`)).legs, ...(await cancelTxn(b.purchaseId)).legs]), 0);
  });
});

describe("books not connected, reconcile, rules", () => {
  test("off: left as it is with nothing posted; the reconcile posts it once the books are back", async () => {
    await control({ down: true });
    const r = await buy(accounts, oilBill(delhi, { billNo: "OFF-1", lines: [{ itemId: itemId("can"), qtyMilli: 1_000, taxablePaise: 10_000, gstRateBp: 1800 }], supplierBillTotalPaise: 11_800 }));
    await status("purchases", r.purchaseId, "FAILED");
    await control({});
    assert.equal(await syncPurchase(libDb, new NotConnectedHlClient(), r.purchaseId), "skipped");
    assert.equal((await get("purchases", r.purchaseId)).syncStatus, "FAILED");
    // Reconcile skips docs touched in the last 3 minutes — pretend it's later.
    const out = await reconcileLedgerOnce(libDb, new FakeHlClient(libDb), Date.now() + 10 * 60_000);
    assert.ok(out.purchases.synced >= 1);
    assert.equal((await get("purchases", r.purchaseId)).syncStatus, "SYNCED");
  });

  test("Stock & Production can't read purchases but can read the stock lines; nobody writes purchases from the app", async () => {
    const q = await adminDb.collection("purchases").limit(1).get();
    const id = q.docs[0].id;
    await denied(getDoc(doc(stock.db, "purchases", id)));
    await denied(getDocs(query(collection(stock.db, "purchases"))));
    assert.equal((await getDoc(doc(accounts.db, "purchases", id))).exists(), true);
    assert.equal((await getDoc(doc(admin.db, "purchases", id))).exists(), true);
    const lines = await getDocs(query(collection(stock.db, "stockMovements"), where("itemId", "==", itemId("oil"))));
    assert.ok(lines.docs.some((d) => d.data().type === "PURCHASE"));
    await denied(setDoc(doc(admin.db, "purchases", "x"), { status: "ACTIVE" }));
    for (const c of ["purchaseSeries", "purchaseRequests", "purchaseSync"]) await denied(getDoc(doc(admin.db, c, "x")));
  });
});

describe("Supplier bills in the books (bill by bill)", () => {
  test("a purchase is kept as a supplier bill with its number; paid with the bill and later against it", async () => {
    const r = await buy(accounts, oilBill(haryana, { billNo: "SB-101", payments: [{ registerId: "default-cash", amountPaise: 1_000_000 }] }));
    const p = await status("purchases", r.purchaseId, "SYNCED");
    assert.equal(p.hlBillNumber, "SB-101");
    const b0 = (await adminDb.doc(`_fakeHl/books/bills/${p.hlBillId}`).get()).data();
    assert.equal(b0.billNumber, "SB-101");
    assert.equal(b0.reference, r.ref);
    assert.equal(b0.totalPaise, 5_310_000);
    assert.equal(b0.amountPaidPaise, 1_000_000, "the payment made with the bill is against it");
    assert.equal(b0.status, "PARTIALLY_PAID");
    const { entryId } = await accounts.call("recordMoneyEntry", {
      requestId: rid(), from: { kind: "BANK", registerId: "default-bank" }, to: { kind: "PARTY", entityId: haryana },
      amountPaise: 4_310_000, businessDay: today, note: null, purchaseId: r.purchaseId,
    });
    await status("moneyEntries", entryId, "SYNCED");
    const b1 = (await adminDb.doc(`_fakeHl/books/bills/${p.hlBillId}`).get()).data();
    assert.equal(b1.amountPaidPaise, 5_310_000);
    assert.equal(b1.status, "PAID");
  });
});

describe("Reading a supplier's bill with AI (paid from the client's wallet)", () => {
  const b64 = Buffer.from("not really a photo").toString("base64");
  const wallet = async () => (await adminDb.doc("aiWallet/main").get()).data() ?? {};

  // AI functions are left out of the exports while the feature is off (30 Dec 2026).
  test.skip("Admin sets the client's AI key in the app; no app can read it back", async () => {
    await adminDb.doc("aiWallet/main").delete();
    await adminDb.doc("aiSecrets/anthropic").delete();
    await rejectsWith(accounts.call("readPurchaseDocument", { requestId: rid(), mediaType: "image/jpeg", data: b64 }), "failed-precondition", /AI key isn't set/);
    await rejectsWith(accounts.call("setAiKey", { apiKey: "sk-ant-api03-TESTKEYTESTKEYTESTKEY-abcd" }), "permission-denied");
    await rejectsWith(admin.call("setAiKey", { apiKey: "not-a-key" }), "invalid-argument", /sk-ant-/);
    const r = await admin.call("setAiKey", { apiKey: "sk-ant-api03-TESTKEYTESTKEYTESTKEY-abcd" });
    assert.deepEqual(r, { keySet: true, keyLast4: "abcd" });
    const w = await wallet();
    assert.equal(w.keySet, true);
    assert.equal(w.keyLast4, "abcd");
    assert.equal(JSON.stringify(w).includes("TESTKEY"), false, "the screens never get the key itself");
    await denied(getDoc(doc(admin.db, "aiSecrets/anthropic")));
    await denied(setDoc(doc(admin.db, "aiSecrets/anthropic"), { apiKey: "sk-ant-x" }));
    // Change it later — no help needed.
    await admin.call("setAiKey", { apiKey: "sk-ant-api03-SECONDKEYSECONDKEYSECOND-wxyz" });
    assert.equal((await wallet()).keyLast4, "wxyz");
  });

  // AI functions are left out of the exports while the feature is off (30 Dec 2026).
  test.skip("refused while the wallet is empty; admin records a recharge; each read takes off its cost", async () => {
    await rejectsWith(accounts.call("readPurchaseDocument", { requestId: rid(), mediaType: "image/jpeg", data: b64 }), "failed-precondition", /used up/);
    await rejectsWith(accounts.call("recordAiRecharge", { requestId: rid(), amountUsd: 5 }), "permission-denied");
    await rejectsWith(admin.call("recordAiRecharge", { requestId: rid(), amountUsd: 0 }), "invalid-argument");
    const r = await admin.call("recordAiRecharge", { requestId: rid(), amountUsd: 5, note: "Card top-up" });
    assert.equal(r.balanceMicroUsd, 5_000_000);

    const requestId = rid();
    const read = await accounts.call("readPurchaseDocument", { requestId, mediaType: "image/jpeg", data: b64, fileName: "bill.jpg" });
    assert.equal(read.reading.billNumber, "HBO/2026/1187");
    assert.equal(read.reading.lines.length, 2);
    assert.ok(read.costMicroUsd > 0);
    assert.equal(read.balanceMicroUsd, 5_000_000 - read.costMicroUsd);
    // A retry of the same request is the same reading, not paid again.
    const again = await accounts.call("readPurchaseDocument", { requestId, mediaType: "image/jpeg", data: b64 });
    assert.equal(again.alreadyDone, true);
    const w = await wallet();
    assert.equal(w.balanceMicroUsd, 5_000_000 - read.costMicroUsd);
    assert.equal(w.reads, 1);
    const ledger = await adminDb.collection("aiWalletLedger").where("kind", "==", "READ").get();
    assert.ok(ledger.docs.some((d) => d.data().amountMicroUsd === -read.costMicroUsd && d.data().fileName === "bill.jpg"));

    await rejectsWith(accounts.call("readPurchaseDocument", { requestId: rid(), mediaType: "text/plain", data: b64 }), "invalid-argument", /photo/);
    await rejectsWith(stock.call("readPurchaseDocument", { requestId: rid(), mediaType: "image/jpeg", data: b64 }), "permission-denied");
  });

  // Needs the AI functions (left out of the exports while the feature is off, 30 Dec 2026).
  test.skip("rules: Admin and Accounts see the balance; only Admin sees the history; nobody writes", async () => {
    assert.equal((await getDoc(doc(accounts.db, "aiWallet/main"))).exists(), true);
    await denied(getDoc(doc(stock.db, "aiWallet/main")));
    await denied(setDoc(doc(admin.db, "aiWallet/main"), { balanceMicroUsd: 999_000_000 }));
    const any = (await adminDb.collection("aiWalletLedger").limit(1).get()).docs[0].id;
    assert.equal((await getDoc(doc(admin.db, `aiWalletLedger/${any}`))).exists(), true);
    await denied(getDoc(doc(accounts.db, `aiWalletLedger/${any}`)));
  });
});

describe("Items matched by hand on a bill photo are remembered (per supplier)", () => {
  test("saved with the purchase; Admin and Accounts read them; nobody writes them from the app", async () => {
    const line = { itemId: itemId("oil"), qtyMilli: 500_000, taxablePaise: 4_500_000, gstRateBp: 1800, billText: "BASE OIL SN-150 (Drum)" };
    await buy(accounts, oilBill(haryana, { billNo: "TP-AI-1", lines: [line] }));
    const id = `${haryana}_baseoilsn150drum`;
    const m = await get("billItemMatches", id);
    assert.equal(m.itemId, itemId("oil"));
    assert.equal(m.text, "BASE OIL SN-150 (Drum)");
    assert.equal(m.supplierEntityId, haryana);
    // Lines typed by hand (no billText) remember nothing.
    await buy(accounts, oilBill(haryana, { billNo: "TP-AI-2" }));
    assert.equal((await adminDb.collection("billItemMatches").get()).size, 1);
    // Rules.
    assert.equal((await getDoc(doc(accounts.db, `billItemMatches/${id}`))).exists(), true);
    await denied(getDoc(doc(stock.db, `billItemMatches/${id}`)));
    await denied(setDoc(doc(admin.db, `billItemMatches/${id}`), { itemId: "x" }));
  });
});
