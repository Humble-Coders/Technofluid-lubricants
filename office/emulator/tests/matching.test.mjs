/**
 * Matching payments to bills (Sharnya, 30 Dec 2026): getOpenItems, matchPayments and
 * unmatchPayment on the fake Humble Ledger, customer side (our invoices) and supplier side
 * (their bills, netting model), with the refusals and the rights.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { adminDb, as, closeClients, rejectsWith, seedStaff } from "./helpers.mjs";

let admin, accounts, stock;
let n = 0;
const rid = () => `test-mat-${process.pid}-${Date.now()}-${n++}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const get = async (col, id) => (await adminDb.doc(`${col}/${id}`).get()).data();
async function waitFor(fn, what, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(200);
  }
}
const status = (col, id, want) => waitFor(async () => ((await get(col, id))?.syncStatus === want ? get(col, id) : null), `${col}/${id} ${want}`);

const SKU = "TEST-MAT-HYD-26L";
const POOL = "pool_test-mat-hyd";
const OIL = "test-mat-oil";
const party = (name, kinds) => ({ name, kinds, phones: [], email: null, gstin: null, address: { line1: "", line2: "", city: "Karnal", district: "", pincode: "", stateCode: "06" }, priceTier: kinds.includes("customer") ? "Dealer" : null, creditLimitPaise: null, notes: null });
const ref = {
  party: (e) => ({ kind: "PARTY", entityId: e, name: "x" }),
  cash: () => ({ kind: "CASH", registerId: "default-cash", name: "x" }),
};

async function wipe() {
  for (const c of ["sales", "saleRequests", "saleSync", "invoiceSeries", "officeSettings", "purchases", "purchaseRequests", "purchaseSync", "purchaseSeries", "moneyEntries", "moneyRequests", "registers", "_fakeHl/books/customers", "_fakeHl/books/accounts", "_fakeHl/books/txns", "_fakeHl/books/invoices", "_fakeHl/books/bills", "_fakeHl/books/allocations", "_fakeHl/books/allocationLog", "_fakeHl/books/log"]) {
    const s = await adminDb.collection(c).get();
    await Promise.all(s.docs.map((d) => d.ref.delete()));
  }
  await adminDb.doc("_fakeHl/control").delete();
  const moves = await adminDb.collection("stockMovements").where("itemId", "in", [POOL, OIL]).get();
  await Promise.all(moves.docs.map((d) => d.ref.delete()));
  for (const id of [POOL, OIL]) await adminDb.doc(`stockItems/${id}`).delete();
  await adminDb.doc(`products/${SKU}`).delete();
  await adminDb.doc(`product_prices/${SKU}`).delete();
  const ents = await adminDb.collection("entities").where("nameLower", ">=", "test mat").where("nameLower", "<", "test mau").get();
  for (const d of ents.docs) {
    const h = await d.ref.collection("history").get();
    await Promise.all(h.docs.map((x) => x.ref.delete()));
    await d.ref.delete();
  }
}

let customer, supplier;

before(async () => {
  await seedStaff();
  await wipe();
  [admin, accounts, stock] = await Promise.all([as("admin"), as("accounts"), as("stock")]);
  await adminDb.doc(`products/${SKU}`).set({ sku: SKU, product: "TEST MAT Hydraulic", grade: "68", orderableUnit: "26 Ltr Can", productKey: "test-mat-hyd", packQty: 26, baseUnit: "L", gstPct: 18, hsnCode: null, active: true, deleted: false });
  await adminDb.doc(`product_prices/${SKU}`).set({ pricePer: "per litre", dealerPrice: 10_000, distributorPrice: 9_000 });
  await adminDb.doc(`stockItems/${POOL}`).set({ kind: "product_pool", productKey: "test-mat-hyd", name: "TEST MAT Hydraulic", nameLower: "test mat hydraulic", baseUnit: "L", onHandMilli: 1_000_000, lastMovementAt: null, deleted: false });
  await adminDb.doc(`stockItems/${OIL}`).set({ kind: "raw_material", name: "TEST MAT Base Oil", nameLower: "test mat base oil", baseUnit: "L", code: null, aliases: [], onHandMilli: 0, lastMovementAt: null, deleted: false });
  customer = (await accounts.call("saveEntity", { requestId: rid(), input: party("TEST MAT Karnal Motors", ["customer"]) })).entityId;
  supplier = (await accounts.call("saveEntity", { requestId: rid(), input: { ...party("TEST MAT Base Oils", ["supplier"]), gstin: "06AACCF5678G1ZH" } })).entityId;
  await admin.call("saveCompanyProfile", {
    legalName: "Lube Chem Industries",
    tradeName: "Technofluid Lubricants",
    gstin: "06AAACL1234M1ZO",
    address: { line1: "Near Gaushala Road", line2: "Matak Majri", city: "Karnal", pincode: "132001" },
    phone: "+91 88148 85245",
    email: null,
    invoicePrefix: "TF",
  });
  await admin.call("ensureDefaultRegisters", {});
  for (const [col, id] of [["entities", customer], ["entities", supplier], ["registers", "default-cash"]]) await status(col, id, "SYNCED");
});

after(async () => {
  await wipe();
  await closeClients();
});

describe("matching payments to bills (30 Dec 2026)", () => {
  let invA, invB, payTxn;

  test("customer: on-account payment and open invoices show; matching pays them", async () => {
    // Two credit invoices (26 L × ₹100 + 18% = ₹3,068 each) and ₹4,000 received on account.
    for (let i = 0; i < 2; i++) {
      const s = await accounts.call("createSale", { requestId: rid(), customerEntityId: customer, invoiceDate: today, lines: [{ sku: SKU, packs: 1, discountBp: 0 }], freightPaise: 0, payments: [], note: null });
      await status("sales", s.saleId, "SYNCED");
    }
    const e = await accounts.call("recordMoneyEntry", { requestId: rid(), from: ref.party(customer), to: ref.cash(), amountPaise: 400_000, businessDay: today, note: "Cheque 1234" });
    await status("moneyEntries", e.entryId, "SYNCED");

    const open = await accounts.call("getOpenItems", { entityId: customer });
    assert.equal(open.inBooks, true);
    assert.equal(open.invoices.payments.length, 1);
    assert.equal(open.invoices.payments[0].leftPaise, 400_000);
    assert.match(open.invoices.payments[0].label, /Cheque 1234/);
    assert.equal(open.invoices.documents.length, 2);
    assert.ok(open.invoices.documents.every((d) => d.duePaise === 306_800 && d.number && d.recordId));
    [invA, invB] = open.invoices.documents.map((d) => d.id);
    payTxn = open.invoices.payments[0].txnId;

    // Too much for one invoice / for the payment: refused, nothing changes.
    await rejectsWith(accounts.call("matchPayments", { entityId: customer, side: "invoices", txnId: payTxn, lines: [{ docId: invA, amountPaise: 306_801 }], requestId: rid() }), "failed-precondition", /still owes/);
    await rejectsWith(accounts.call("matchPayments", { entityId: customer, side: "invoices", txnId: payTxn, lines: [{ docId: invA, amountPaise: 306_800 }, { docId: invB, amountPaise: 100_000 }], requestId: rid() }), "failed-precondition", /payment has left/);

    const r = await accounts.call("matchPayments", { entityId: customer, side: "invoices", txnId: payTxn, lines: [{ docId: invA, amountPaise: 306_800 }, { docId: invB, amountPaise: 93_200 }], requestId: rid() });
    assert.equal(r.matchedPaise, 400_000);
    const after = await accounts.call("getOpenItems", { entityId: customer });
    assert.equal(after.invoices.payments.length, 0, "nothing left on account");
    assert.deepEqual(after.invoices.documents.map((d) => d.duePaise), [213_600]);
    assert.equal(after.invoices.history[0].action, "ALLOCATE");
    assert.equal(after.invoices.history[0].lines.length, 2);
  });

  test("customer: a match can be undone with a reason; the money is free again", async () => {
    await rejectsWith(accounts.call("unmatchPayment", { entityId: customer, side: "invoices", txnId: payTxn, docId: invB, reason: "", requestId: rid() }), "invalid-argument", /why/);
    await accounts.call("unmatchPayment", { entityId: customer, side: "invoices", txnId: payTxn, docId: invB, reason: "Wrong invoice", requestId: rid() });
    const open = await accounts.call("getOpenItems", { entityId: customer });
    assert.equal(open.invoices.payments[0].leftPaise, 93_200);
    assert.deepEqual(open.invoices.documents.map((d) => d.duePaise), [306_800]);
    assert.equal(open.invoices.history[0].action, "REMOVE");
    assert.match(open.invoices.history[0].reason, /Wrong invoice/);
    await rejectsWith(accounts.call("unmatchPayment", { entityId: customer, side: "invoices", txnId: payTxn, docId: invB, reason: "Again", requestId: rid() }), "failed-precondition", /directly|isn't matched|reverse/i);
  });

  test("supplier: a payout on account matches their bill", async () => {
    const p = await accounts.call("createPurchase", { requestId: rid(), supplierEntityId: supplier, billNo: "TM-9", billDate: today, lines: [{ itemId: OIL, qtyMilli: 100_000, taxablePaise: 1_000_000, gstRateBp: 1800 }], freightPaise: 0, roundOffPaise: 0, supplierBillTotalPaise: 1_180_000, payments: [], stockAlreadyCounted: false });
    await status("purchases", p.purchaseId, "SYNCED");
    const e = await accounts.call("recordMoneyEntry", { requestId: rid(), from: ref.cash(), to: ref.party(supplier), amountPaise: 500_000, businessDay: today, note: null });
    await status("moneyEntries", e.entryId, "SYNCED");
    const open = await accounts.call("getOpenItems", { entityId: supplier });
    assert.equal(open.bills.documents.length, 1);
    assert.equal(open.bills.documents[0].duePaise, 1_180_000);
    assert.equal(open.bills.payments[0].leftPaise, 500_000);
    await accounts.call("matchPayments", { entityId: supplier, side: "bills", txnId: open.bills.payments[0].txnId, lines: [{ docId: open.bills.documents[0].id, amountPaise: 500_000 }], requestId: rid() });
    const after = await accounts.call("getOpenItems", { entityId: supplier });
    assert.equal(after.bills.documents[0].duePaise, 680_000);
    assert.equal(after.bills.payments.length, 0);
  });

  test("rights: Stock & Production can't read or match; bad input is refused", async () => {
    await rejectsWith(stock.call("getOpenItems", { entityId: customer }), "permission-denied");
    await rejectsWith(stock.call("matchPayments", { entityId: customer, side: "invoices", txnId: payTxn, lines: [{ docId: invB, amountPaise: 1 }], requestId: rid() }), "permission-denied");
    await rejectsWith(accounts.call("matchPayments", { entityId: customer, side: "x", txnId: payTxn, lines: [], requestId: rid() }), "invalid-argument");
    await rejectsWith(accounts.call("matchPayments", { entityId: customer, side: "invoices", txnId: payTxn, lines: [{ docId: invB, amountPaise: -5 }], requestId: rid() }), "invalid-argument");
  });
});
