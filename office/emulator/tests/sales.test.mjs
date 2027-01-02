/**
 * Sales & invoices (brief: docs/office/sales-brief.md) with the fake Humble Ledger: the
 * shared rules table against the server's copy, company details, invoice numbers, stock
 * out, posting (revenue + output GST + payments against the invoice), cancelling,
 * money received against an invoice, "books not connected", and the rules.
 * Real rules and Cloud Functions in throw-away emulators.
 *
 *   npm run test:emulator
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { adminDb, as, closeClients, denied, PROJECT, rejectsWith, seedStaff } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CASES = JSON.parse(readFileSync(path.resolve(here, "../../core/src/sale.cases.json"), "utf8"));
const fnRequire = createRequire(path.join(path.resolve(here, "../../../firebase/functions"), "package.json"));
const model = fnRequire("./lib/sales/saleModel.js");
const { syncSale } = fnRequire("./lib/sales/sync.js");
const { reconcileLedgerOnce } = fnRequire("./lib/money/sync.js");
const { FakeHlClient } = fnRequire("./lib/ledger/fakeHlClient.js");
const { NotConnectedHlClient, HlError } = fnRequire("./lib/ledger/hlClient.js");
const fnAdminApp = fnRequire("firebase-admin/app").initializeApp({ projectId: PROJECT }, `fn-sales-${process.pid}`);
const libDb = fnRequire("firebase-admin/firestore").getFirestore(fnAdminApp);

let admin, accounts, stock, distributor;
let n = 0;
const rid = () => `test-sal-${process.pid}-${Date.now()}-${n++}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() - 86_400_000));
const fy = model.financialYear(today);
const get = async (col, id) => (await adminDb.doc(`${col}/${id}`).get()).data();
const control = (data) => adminDb.doc("_fakeHl/control").set(data);
/** Runs fn with the Accounts role WITHOUT one right it has by default, then puts the role back. */
async function withoutRight(right, fn) {
  const ref = adminDb.doc("officeRoles/accounts");
  const before = (await ref.get()).data();
  const rights = (before?.rights ?? ["sales", "salesChange", "invoiceNumbers", "invoicePrices", "customers", "purchases", "purchasesChange", "money", "reports", "stockView", "prices", "orders", "ordersChange"]).filter((r) => r !== right);
  await ref.set({ name: "Accounts", saleChangeDays: 3, purchaseChangeDays: 2, ...before, rights });
  try {
    await fn();
  } finally {
    if (before) await ref.set(before);
    else await ref.delete();
  }
}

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

async function accountIdByName(name) {
  const s = await adminDb.collection("_fakeHl/books/accounts").where("nameLower", "==", name.toLowerCase()).get();
  return s.docs[0]?.id ?? null;
}
const saleTxn = async (saleId) => (await adminDb.doc(`_fakeHl/books/txns/technofluid-office~sale_${saleId}:sale`).get()).data();
const invoiceOf = async (sale) => (await adminDb.doc(`_fakeHl/books/invoices/${sale.hlInvoiceId}`).get()).data();

// Test products: a per-litre can, a per-piece case, a per-bucket grease, one with no price.
const PRODUCTS = [
  { sku: "TEST-SAL-HYD68-26L", product: "TEST SAL Hydraulic", grade: "68", orderableUnit: "26 Ltr Can", productKey: "test-sal-hyd68", packQty: 26, baseUnit: "L", gstPct: 18, hsnCode: null, prices: { pricePer: "per litre", dealerPrice: 14550, distributorPrice: 13800 } },
  { sku: "TEST-SAL-4T-CASE", product: "TEST SAL 4T", grade: "20W-40", orderableUnit: "20x1 liter case", productKey: "test-sal-4t", packQty: 20, baseUnit: "L", gstPct: 18, hsnCode: "27101980", prices: { pricePer: "per piece", dealerPrice: 32000, distributorPrice: 30000 } },
  { sku: "TEST-SAL-NOPRICE", product: "TEST SAL Gear", grade: "90", orderableUnit: "26 Ltr Can", productKey: "test-sal-gear90", packQty: 26, baseUnit: "L", gstPct: 18, hsnCode: null, prices: { pricePer: "per litre", dealerPrice: null, distributorPrice: null } },
];
const POOLS = ["pool_test-sal-hyd68", "pool_test-sal-4t", "pool_test-sal-gear90"];

const COMPANY = {
  legalName: "Lube Chem Industries",
  tradeName: "Technofluid Lubricants",
  gstin: "06AAACL1234M1ZO",
  address: { line1: "Adjoining Central Warehouse, Near Gaushala Road", line2: "Matak Majri", city: "Karnal", pincode: "132001" },
  phone: "+91 88148 85245",
  email: null,
  invoicePrefix: "TF",
};

const partyInput = (name, over = {}) => ({
  name,
  kinds: ["customer"],
  phones: [],
  email: null,
  gstin: null,
  address: { line1: "", line2: "", city: "Karnal", district: "", pincode: "", stateCode: "06" },
  priceTier: "Dealer",
  creditLimitPaise: null,
  notes: null,
  ...over,
});

const sell = (who, customerEntityId, lines, extra = {}) =>
  who.call("createSale", { requestId: rid(), customerEntityId, invoiceDate: today, lines, freightPaise: 0, payments: [], note: null, ...extra });

async function wipe() {
  for (const c of ["services", "sales", "saleRequests", "saleSync", "invoiceSeries", "officeSettings", "moneyEntries", "moneyRequests", "registers", "_fakeHl/books/customers", "_fakeHl/books/accounts", "_fakeHl/books/txns", "_fakeHl/books/invoices", "_fakeHl/books/log"]) {
    const s = await adminDb.collection(c).get();
    await Promise.all(s.docs.map((d) => d.ref.delete()));
  }
  await adminDb.doc("_fakeHl/control").delete();
  const moves = await adminDb.collection("stockMovements").where("itemId", "in", POOLS).get();
  await Promise.all(moves.docs.map((d) => d.ref.delete()));
  for (const p of PRODUCTS) {
    await adminDb.doc(`products/${p.sku}`).delete();
    await adminDb.doc(`product_prices/${p.sku}`).delete();
  }
  for (const id of POOLS) await adminDb.doc(`stockItems/${id}`).delete();
  for (const id of ["walk-in-customer"]) await adminDb.doc(`entities/${id}`).delete();
  const ents = await adminDb.collection("entities").where("nameLower", ">=", "test sal").where("nameLower", "<", "test sam").get();
  for (const d of ents.docs) {
    const h = await d.ref.collection("history").get();
    await Promise.all(h.docs.map((x) => x.ref.delete()));
    await d.ref.delete();
  }
}

let haryana, punjab, noTier;

before(async () => {
  await seedStaff();
  await wipe();
  [admin, accounts, stock, distributor] = await Promise.all([as("admin"), as("accounts"), as("stock"), as("distributor")]);
  for (const { prices, ...p } of PRODUCTS) {
    await adminDb.doc(`products/${p.sku}`).set({ ...p, active: true, deleted: false });
    await adminDb.doc(`product_prices/${p.sku}`).set(prices);
  }
  // 100 L of hydraulic in stock; the 4T pool is made by the first sale.
  await adminDb.doc("stockItems/pool_test-sal-hyd68").set({ kind: "product_pool", productKey: "test-sal-hyd68", name: "TEST SAL Hydraulic 68", nameLower: "test sal hydraulic 68", baseUnit: "L", onHandMilli: 100_000, lastMovementAt: null, deleted: false });
  haryana = (await accounts.call("saveEntity", { requestId: rid(), input: partyInput("TEST SAL Karnal Motors", { gstin: "06AAACL1234M1ZO" }) })).entityId;
  punjab = (await accounts.call("saveEntity", { requestId: rid(), input: partyInput("TEST SAL Ludhiana Traders", { priceTier: "Distributor", gstin: "03AABCP5678Q1ZT", address: { stateCode: "03" } }) })).entityId;
  noTier = (await accounts.call("saveEntity", { requestId: rid(), input: partyInput("TEST SAL No List Yet", { priceTier: null }) })).entityId;
  await admin.call("ensureDefaultRegisters", {});
  for (const [col, id] of [["entities", haryana], ["entities", punjab], ["entities", noTier], ["registers", "default-cash"], ["registers", "default-bank"]]) await status(col, id, "SYNCED");
});

after(async () => {
  await wipe();
  await closeClients();
  await libDb.terminate();
  await fnRequire("firebase-admin/app").deleteApp(fnAdminApp);
});

describe("the shared rules table (sale.cases.json) against the server's copy", () => {
  test("pricing, header and payment checks, invoice numbers, paid state, GST rate, company, words", () => {
    const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
    const project = (r) =>
      !r.ok
        ? { errors: r.errors }
        : {
            lines: r.lines.map((l) => pick(l, ["sku", "qtyMilli", "packPricePaise", "manualPrice", "grossPaise", "discountPaise", "taxablePaise", "gstRateBp", "cgstPaise", "sgstPaise", "igstPaise", "totalPaise"])),
            freight: r.freight,
            totals: pick(r.totals, ["supplyType", "grossPaise", "discountPaise", "taxablePaise", "cgstPaise", "sgstPaise", "igstPaise", "taxPaise", "roundOffPaise", "grandTotalPaise"]),
            missingHsn: r.missingHsn,
          };
    for (const c of CASES.price) {
      const r = model.priceSale({ products: CASES.products, lines: c.input.lines, tier: c.input.tier, sellerStateCode: "06", placeOfSupplyStateCode: c.input.placeOfSupply, freightPaise: c.input.freightPaise });
      assert.deepEqual(project(r), c.expect, c.case);
    }
    for (const c of CASES.header) assert.equal(model.saleError({ ...CASES.headerBase, ...c.input }, CASES.today), c.expect, c.case);
    for (const c of CASES.payment) assert.equal(model.salePaymentError(c.customer, c.grand, c.payments), c.expect, c.case);
    for (const c of CASES.dispatch) {
      const d = model.cleanDispatch(c.dispatch);
      const t = model.cleanShipTo(c.shipTo);
      assert.equal(model.dispatchError(d, t, c.isWalkIn === true), c.expect, c.case);
      if (c.cleaned) assert.deepEqual({ dispatch: d, shipTo: t }, c.cleaned, c.case);
    }
    for (const c of CASES.walkInBuyer) assert.equal(model.walkInBuyerError(c.walkIn, model.cleanWalkInBuyer(c.buyer), c.taxable), c.expect, c.case);
    for (const c of CASES.financialYear) assert.equal(model.financialYear(c.date), c.expect, c.date);
    for (const c of CASES.invoiceNumber) {
      if (c.expect === "THROWS") assert.throws(() => model.invoiceNumber(c.prefix, c.fy, c.seq));
      else assert.equal(model.invoiceNumber(c.prefix, c.fy, c.seq), c.expect);
    }
    for (const c of CASES.paid) assert.equal(model.paidState(c.grand, c.paid), c.expect);
    for (const c of CASES.gstRate) assert.equal(model.gstRateBp(c.pct), c.expect, String(c.pct));
    for (const c of CASES.company) assert.equal(model.companyError({ ...CASES.companyBase, ...c.input }), c.expect, c.case);
    for (const c of CASES.words) assert.equal(model.amountInWords(c.paise), c.expect, String(c.paise));
  });
});

describe("company details", () => {
  test("no billing until the seller is set up; Admin only; the GSTIN is checked and gives the state", async () => {
    await rejectsWith(sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }]), "failed-precondition", /company details/);
    await rejectsWith(accounts.call("saveCompanyProfile", COMPANY), "permission-denied");
    await rejectsWith(admin.call("saveCompanyProfile", { ...COMPANY, gstin: "06AAACL1234M1ZA" }), "invalid-argument", /GSTIN/);
    assert.equal((await admin.call("saveCompanyProfile", COMPANY)).stateCode, "06");
    assert.equal((await getDoc(doc(accounts.db, "officeSettings", "company"))).data().legalName, "Lube Chem Industries");
  });
});

describe("billing", () => {
  const ids = {};

  test("a Haryana sale: next number, priced on the server, CGST + SGST, stock out per pool, posted with its payment", async () => {
    const r = await sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 2, discountBp: 0 }, { sku: PRODUCTS[1].sku, packs: 1, discountBp: 500 }], {
      freightPaise: 50_000,
      payments: [{ registerId: "default-cash", amountPaise: 500_000 }],
    });
    assert.equal(r.invoiceNo, `TF/${fy}/0001`);
    assert.equal(r.grandTotalPaise, 1_669_200); // the first price case in sale.cases.json
    assert.deepEqual(r.missingHsn, [PRODUCTS[0].sku]);
    ids.first = r.saleId;

    const s = await status("sales", r.saleId, "SYNCED");
    assert.equal(s.totals.cgstPaise, 127_314);
    assert.equal(s.totals.sgstPaise, 127_314);
    assert.equal(s.totals.roundOffPaise, -28);
    assert.equal(s.seller.gstin, COMPANY.gstin);
    assert.equal(s.customer.priceTier, "Dealer");

    // Stock: one "Sold" line per pool, in base units; the 4T pool was made on the way.
    const hyd = await get("stockItems", "pool_test-sal-hyd68");
    assert.equal(hyd.onHandMilli, 100_000 - 52_000);
    assert.equal((await get("stockItems", "pool_test-sal-4t")).onHandMilli, -20_000);
    assert.deepEqual(r.belowZero.map((b) => b.itemId), ["pool_test-sal-4t"]);
    const m = await get("stockMovements", s.stockMovementIds[0]);
    assert.equal(m.type, "SALE");
    assert.equal(m.qtyMilli, -52_000);
    assert.equal(m.note, `Sold · TF/${fy}/0001`);

    // Books: DR the customer 16,692.00; CR revenue 14,145.72 (taxable − 0.28) + Output CGST/SGST.
    const t = await saleTxn(r.saleId);
    const named = {
      [(await get("entities", haryana)).hlAccountId]: "customer",
      [await accountIdByName("Sales Revenue")]: "revenue",
      [await accountIdByName("Output CGST")]: "cgst",
      [await accountIdByName("Output SGST")]: "sgst",
    };
    assert.deepEqual(t.legs.map((l) => [named[l.accountId], l.type, l.amountPaise]), [
      ["customer", "DEBIT", 1_669_200],
      ["revenue", "CREDIT", 1_414_572],
      ["cgst", "CREDIT", 127_314],
      ["sgst", "CREDIT", 127_314],
    ]);
    const inv = await invoiceOf(s);
    assert.equal(inv.invoiceNumber, `TF/${fy}/0001`);
    assert.equal(inv.totalPaise, 1_669_200);
    assert.equal(inv.amountPaidPaise, 500_000);
    assert.equal(inv.status, "PARTIAL");
    assert.ok(s.payments[0].hlTxnId);
    const { balances } = await accounts.call("getEntityBalances", {});
    assert.equal(balances[haryana].balancePaise, 1_169_200);
  });

  test("the next sale takes the next number; a retried request doesn't use one; numbers can't go back in date", async () => {
    const requestId = rid();
    const lines = [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }];
    const a = await accounts.call("createSale", { requestId, customerEntityId: punjab, invoiceDate: today, lines });
    const again = await accounts.call("createSale", { requestId, customerEntityId: punjab, invoiceDate: today, lines });
    assert.equal(a.invoiceNo, `TF/${fy}/0002`);
    assert.equal(again.saleId, a.saleId);
    assert.equal(again.alreadyDone, true);
    ids.punjab = a.saleId;
    const s = await status("sales", a.saleId, "SYNCED");
    assert.equal(s.totals.supplyType, "INTER_STATE");
    assert.equal(s.lines[0].listPricePaise, 13_800); // the Distributor price list
    assert.equal(s.totals.igstPaise, 64_584);
    const next = await sell(accounts, haryana, lines);
    assert.equal(next.invoiceNo, `TF/${fy}/0003`);
    ids.third = next.saleId;
  });

  test("refusals: no price list, an unpriced product, more paid than due, the future, Stock & Production", async () => {
    await rejectsWith(sell(accounts, noTier, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }]), "invalid-argument", /price list/);
    await assert.rejects(sell(accounts, haryana, [{ sku: PRODUCTS[2].sku, packs: 1, discountBp: 0 }]), (e) => e.details?.code === "NO_PRICE" && /Line 1/.test(e.message));
    await assert.rejects(sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }], { payments: [{ registerId: "default-cash", amountPaise: 99_999_999 }] }), (e) => e.details?.code === "PAYMENT_TOO_MUCH");
    await assert.rejects(sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }], { invoiceDate: "2999-01-01" }), (e) => e.details?.code === "FUTURE_DATE");
    await rejectsWith(sell(stock, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }]), "permission-denied");
  });

  test("a walk-in pays in full now; the walk-in record is made on first use; place of supply is ours", async () => {
    const lines = [{ sku: PRODUCTS[1].sku, packs: 1, discountBp: 0 }];
    await assert.rejects(sell(accounts, "walk-in-customer", lines), (e) => e.details?.code === "WALK_IN_MUST_PAY_FULL");
    // 6,400 + 18% = 7,552.00
    const r = await sell(accounts, "walk-in-customer", lines, { payments: [{ registerId: "default-cash", amountPaise: 400_000 }, { registerId: "default-bank", amountPaise: 355_200 }] });
    assert.equal(r.grandTotalPaise, 755_200);
    assert.ok(await get("entities", "walk-in-customer"));
    await status("entities", "walk-in-customer", "SYNCED");
    const s = await status("sales", r.saleId, "SYNCED");
    assert.equal(s.placeOfSupply, "06");
    assert.equal((await invoiceOf(s)).status, "PAID");
  });

  test("money received against an invoice: applied to it in the books; never more than is due; the right customer only", async () => {
    // Invoice 0001: 16,692 total, 5,000 paid at billing → 11,692 due.
    await assert.rejects(
      accounts.call("recordMoneyEntry", { requestId: rid(), from: { kind: "PARTY", entityId: haryana, name: "x" }, to: { kind: "BANK", registerId: "default-bank", name: "x" }, amountPaise: 1_169_201, businessDay: today, note: null, saleId: ids.first }),
      (e) => e.details?.code === "MORE_THAN_DUE",
    );
    await rejectsWith(
      accounts.call("recordMoneyEntry", { requestId: rid(), from: { kind: "PARTY", entityId: punjab, name: "x" }, to: { kind: "BANK", registerId: "default-bank", name: "x" }, amountPaise: 100, businessDay: today, note: null, saleId: ids.first }),
      "invalid-argument",
      /not TEST SAL Ludhiana Traders/,
    );
    const { entryId } = await accounts.call("recordMoneyEntry", { requestId: rid(), from: { kind: "PARTY", entityId: haryana, name: "x" }, to: { kind: "BANK", registerId: "default-bank", name: "x" }, amountPaise: 1_169_200, businessDay: today, note: "Cheque 4411", saleId: ids.first });
    const e = await status("moneyEntries", entryId, "SYNCED");
    assert.equal(e.invoiceNo, `TF/${fy}/0001`);
    const s = await get("sales", ids.first);
    const inv = await invoiceOf(s);
    assert.equal(inv.status, "PAID");
    assert.equal(inv.amountPaidPaise, 1_669_200);
    const t = (await adminDb.doc(`_fakeHl/books/txns/technofluid-office~money_${entryId}`).get()).data();
    assert.match(t.description, /Payment received for TF\//);
  });
});

describe("cancelling", () => {
  test("stock comes back, the invoice is cancelled in the books, the number stays used; once only; not from the stock screen", async () => {
    const r = await sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }]);
    const s = await status("sales", r.saleId, "SYNCED");
    const before = (await get("stockItems", "pool_test-sal-hyd68")).onHandMilli;
    await rejectsWith(stock.call("reverseStockMovement", { movementId: s.stockMovementIds[0], note: "Try undo" }), "failed-precondition", /cancel the invoice/);
    await rejectsWith(accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "" }), "invalid-argument", /reason/);
    await accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "Wrong customer" });
    const c = await status("sales", r.saleId, "SYNCED", "cancelSyncStatus");
    assert.equal(c.status, "CANCELLED");
    assert.equal(c.cancel.reason, "Wrong customer");
    assert.equal((await get("stockItems", "pool_test-sal-hyd68")).onHandMilli, before + 26_000);
    assert.equal((await invoiceOf(c)).status, "CANCELLED");
    const mirror = (await adminDb.doc(`_fakeHl/books/txns/technofluid-office~reversal_${c.hlSaleTxnId}`).get()).data();
    assert.equal(mirror.postingType, "REVERSAL");
    await rejectsWith(accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "again" }), "failed-precondition", /already cancelled/);
    const next = await sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }]);
    assert.equal(Number(next.invoiceNo.slice(-4)), Number(r.invoiceNo.slice(-4)) + 1);
  });

  test("Accounts may cancel only for 3 days after saving (Gaurav, 22 Dec 2026); Admin any time", async () => {
    const r = await sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }]);
    await status("sales", r.saleId, "SYNCED");
    await adminDb.doc(`sales/${r.saleId}`).update({ createdAt: new Date(Date.now() - 3 * 86_400_000 - 60_000) });
    await rejectsWith(accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "Too late" }), "permission-denied", /Only an Admin.*3 days/);
    assert.equal((await get("sales", r.saleId)).status, "ACTIVE");
    await admin.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "Admin fixes it" });
    assert.equal((await get("sales", r.saleId)).status, "CANCELLED");
  });

  test("cancelled before it reached the books: it is posted (with the cash taken) and then cancelled", async () => {
    await control({ down: true });
    const r = await sell(accounts, "walk-in-customer", [{ sku: PRODUCTS[1].sku, packs: 1, discountBp: 0 }], { payments: [{ registerId: "default-cash", amountPaise: 755_200 }] });
    await status("sales", r.saleId, "FAILED");
    await accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "Customer changed mind" });
    assert.equal((await get("sales", r.saleId)).cancelSyncStatus, null);
    await control({});
    await accounts.call("retrySync", { kind: "sale", saleId: r.saleId });
    const s = await status("sales", r.saleId, "SYNCED", "cancelSyncStatus");
    assert.equal(s.syncStatus, "SYNCED");
    assert.equal((await invoiceOf(s)).status, "CANCELLED");
    // The cash taken stays in the books — as the walk-in's credit, to be paid back.
    const pay = (await adminDb.doc(`_fakeHl/books/txns/technofluid-office~sale_${r.saleId}:payment_0`).get()).data();
    assert.equal(pay.legs[0].amountPaise, 755_200);
  });

  test("the invoice went in but its payment failed for good: the view knows, cancelling still cancels it, and a retry records the cash", async () => {
    const brokenPayment = () => Object.assign(new FakeHlClient(libDb), { postPayment: async () => { throw new HlError("Payment account closed (test).", 400, false); } });
    const line = [{ sku: PRODUCTS[1].sku, packs: 1, discountBp: 0 }];
    const cash = { payments: [{ registerId: "default-cash", amountPaise: 755_200 }] };
    const payTxn = async (id) => (await adminDb.doc(`_fakeHl/books/txns/technofluid-office~sale_${id}:payment_0`).get()).data();

    // a) Cancelled after the failure.
    await control({ down: true });
    const a = await sell(accounts, "walk-in-customer", line, cash);
    await status("sales", a.saleId, "FAILED");
    await control({});
    assert.equal(await syncSale(libDb, brokenPayment(), a.saleId), "failed");
    const failed = await get("sales", a.saleId);
    assert.equal(failed.syncStatus, "FAILED");
    assert.ok(failed.hlInvoiceId && failed.hlSaleTxnId);
    await accounts.call("cancelSale", { requestId: rid(), saleId: a.saleId, reason: "Wrong customer" });
    const cancelled = await status("sales", a.saleId, "SYNCED", "cancelSyncStatus");
    assert.equal((await invoiceOf(cancelled)).status, "CANCELLED");
    // Retry: the cash taken is recorded for the walk-in, without the (cancelled) invoice.
    await accounts.call("retrySync", { kind: "sale", saleId: a.saleId });
    await status("sales", a.saleId, "SYNCED");
    assert.equal((await payTxn(a.saleId)).legs[0].amountPaise, 755_200);

    // b) Cancelled before the invoice went in; then it posts and its payment fails.
    await control({ down: true });
    const b = await sell(accounts, "walk-in-customer", line, cash);
    await status("sales", b.saleId, "FAILED");
    await accounts.call("cancelSale", { requestId: rid(), saleId: b.saleId, reason: "Entered twice" });
    assert.equal((await get("sales", b.saleId)).cancelSyncStatus, null);
    await control({});
    assert.equal(await syncSale(libDb, brokenPayment(), b.saleId), "failed");
    const done = await status("sales", b.saleId, "SYNCED", "cancelSyncStatus");
    assert.equal((await invoiceOf(done)).status, "CANCELLED");
  });
});

describe("changing an invoice (cancel + new number, 22 Dec 2026)", () => {
  const one = [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }];
  const two = [{ sku: PRODUCTS[0].sku, packs: 2, discountBp: 0 }];
  const change = (who, saleId, sale, reason = "Wrong quantity") => who.call("editSale", { requestId: rid(), saleId, reason, sale });
  const body = (customerEntityId, lines, extra = {}) => ({ customerEntityId, invoiceDate: today, lines, freightPaise: 0, payments: [], note: null, ...extra });

  test("the old one is cancelled, a new number replaces it, stock and the money received move across", async () => {
    const r = await sell(accounts, haryana, one, { payments: [{ registerId: "default-cash", amountPaise: 100_000 }] });
    const old = await status("sales", r.saleId, "SYNCED");
    const before = (await get("stockItems", "pool_test-sal-hyd68")).onHandMilli;
    const e = await change(accounts, r.saleId, body(haryana, two));
    assert.equal(Number(e.invoiceNo.slice(-4)), Number(r.invoiceNo.slice(-4)) + 1);
    assert.equal(e.movedPaise, 100_000);
    // Stock: one pack back, two out.
    assert.equal((await get("stockItems", "pool_test-sal-hyd68")).onHandMilli, before + 26_000 - 52_000);
    const o = await status("sales", r.saleId, "SYNCED", "cancelSyncStatus");
    assert.equal(o.status, "CANCELLED");
    assert.deepEqual(o.cancel.replacedBy, { saleId: e.saleId, invoiceNo: e.invoiceNo });
    assert.match(o.cancel.reason, /Changed: Wrong quantity/);
    const n = await status("sales", e.saleId, "SYNCED");
    assert.equal(n.replaces.invoiceNo, r.invoiceNo);
    assert.equal(n.paidAtBillingPaise, 100_000);
    assert.equal(n.payments[0].carried, true);
    // In the books: refunded on the old invoice, received again on the new one.
    assert.equal((await invoiceOf(old)).status, "CANCELLED");
    assert.equal((await invoiceOf(old)).refundedPaise, 100_000);
    assert.equal((await invoiceOf(n)).amountPaidPaise, 100_000);
    // Only once.
    await rejectsWith(change(accounts, r.saleId, body(haryana, one)), "failed-precondition", /already changed/);
  });

  test("a lower total keeps the extra as credit; another customer takes no money; any past date", async () => {
    const r = await sell(accounts, haryana, two, { payments: [{ registerId: "default-cash", amountPaise: 800_000 }] });
    await status("sales", r.saleId, "SYNCED");
    const e = await change(accounts, r.saleId, body(haryana, one));
    const n = await status("sales", e.saleId, "SYNCED");
    assert.equal(n.paidAtBillingPaise, n.totals.grandTotalPaise);
    assert.equal((await status("sales", r.saleId, "SYNCED", "cancelSyncStatus")).refunds[0].amountPaise, n.totals.grandTotalPaise);

    const r2 = await sell(accounts, haryana, one, { payments: [{ registerId: "default-cash", amountPaise: 100_000 }] });
    await status("sales", r2.saleId, "SYNCED");
    const back = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() - 2 * 86_400_000));
    const e2 = await change(accounts, r2.saleId, body(punjab, one, { invoiceDate: model.financialYear(back) === fy ? back : today }));
    const n2 = await status("sales", e2.saleId, "SYNCED");
    assert.equal(n2.paidAtBillingPaise, 0);
    assert.deepEqual((await get("sales", r2.saleId)).refunds, []);
  });

  test("refused: not in the books yet, past the days limit (Admin still can), without the right", async () => {
    await control({ down: true });
    const r = await sell(accounts, haryana, one);
    await status("sales", r.saleId, "FAILED");
    await rejectsWith(change(accounts, r.saleId, body(haryana, two)), "failed-precondition", /isn't in the books yet/);
    await control({});
    await accounts.call("retrySync", { kind: "sale", saleId: r.saleId });
    await status("sales", r.saleId, "SYNCED");
    await adminDb.doc(`sales/${r.saleId}`).update({ createdAt: new Date(Date.now() - 4 * 86_400_000) });
    await rejectsWith(change(accounts, r.saleId, body(haryana, two)), "permission-denied", /Only an Admin/);
    await rejectsWith(change(stock, r.saleId, body(haryana, two)), "permission-denied");
    const e = await change(admin, r.saleId, body(haryana, two));
    assert.ok(e.invoiceNo);
  });
});

describe("e-invoice + e-way bill (test provider in the emulators, 22 Dec 2026)", () => {
  const ein = (who, saleId, action, extra = {}) => who.call("generateEInvoice", { saleId, action, ...extra });
  const withHsn = [{ sku: PRODUCTS[1].sku, packs: 1, discountBp: 0 }];

  test("checks before sending, makes the IRN + e-way bill, blocks cancelling the invoice until the e-invoice is cancelled", async () => {
    await adminDb.doc(`entities/${haryana}`).update({ address: { line1: "GT Road, Sector 12", line2: "", city: "Karnal", district: "Karnal", pincode: "132001", stateCode: "06" } });
    // No HSN on this product → listed, nothing sent.
    const bad = await sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }]);
    const chk = await ein(accounts, bad.saleId, "check");
    assert.equal(chk.needed, true);
    assert.ok(chk.problems.some((p) => /no HSN code/.test(p)), chk.problems.join(" | "));
    await rejectsWith(ein(accounts, bad.saleId, "irn"), "failed-precondition", /no HSN code/);
    // A walk-in sale needs none.
    const walk = await sell(accounts, "walk-in-customer", withHsn, { payments: [{ registerId: "default-cash", amountPaise: 755_200 }] });
    assert.equal((await ein(accounts, walk.saleId, "check")).needed, false);

    const r = await sell(accounts, haryana, withHsn);
    assert.deepEqual((await ein(accounts, r.saleId, "check", { withEwb: true, ewb: { vehicleNo: "hr 45 ab 1234" } })).problems, []);
    await rejectsWith(ein(accounts, r.saleId, "irn", { withEwb: true, ewb: { vehicleNo: "XYZ" } }), "failed-precondition", /Vehicle number/);
    // The LR (lorry receipt) number goes with its date, never before the invoice.
    assert.ok((await ein(accounts, r.saleId, "check", { withEwb: true, ewb: { vehicleNo: "HR45AB1234", lrNo: "077" } })).problems.some((p) => /LR date/.test(p)));
    assert.ok((await ein(accounts, r.saleId, "check", { withEwb: true, ewb: { vehicleNo: "HR45AB1234", lrNo: "077", lrDate: "2020-01-01" } })).problems.some((p) => /before the invoice date/.test(p)));
    assert.ok((await ein(accounts, r.saleId, "check", { withEwb: true, ewb: { vehicleNo: "HR45AB1234", lrNo: "LR#1", lrDate: today } })).problems.some((p) => /LR number/.test(p)));
    const g = await ein(accounts, r.saleId, "irn", { withEwb: true, ewb: { vehicleNo: "HR45AB1234", distanceKm: 0, lrNo: "077", lrDate: today } });
    assert.equal(g.irn.length, 64);
    assert.ok(g.ewbNo);
    const e = (await get("sales", r.saleId)).einvoice;
    assert.equal(e.status, "GENERATED");
    assert.equal(e.ewb.status, "GENERATED");
    assert.equal(e.ewb.vehicleNo, "HR45AB1234");
    assert.equal(e.ewb.lrNo, "077");
    assert.equal(e.ewb.lrDate, today);
    assert.ok(e.signedQr);
    await rejectsWith(ein(accounts, r.saleId, "irn"), "already-exists");
    // The invoice itself can't be cancelled or changed while its e-invoice is live.
    await rejectsWith(accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "x" }), "failed-precondition", /Cancel the e-invoice first/);
    await rejectsWith(stock.call("cancelEInvoice", { saleId: r.saleId, reason: "2" }), "permission-denied");
    await accounts.call("cancelEInvoice", { saleId: r.saleId, reason: "2", remark: "Wrong quantity" });
    const c = (await get("sales", r.saleId)).einvoice;
    assert.equal(c.status, "CANCELLED");
    assert.equal(c.ewb.status, "CANCELLED");
    await rejectsWith(ein(accounts, r.saleId, "irn"), "failed-precondition", /can't get another one/);
    await accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "Wrong quantity" });
  });

  test("an e-way bill can be made later from the IRN; a lost answer is recovered (Duplicate IRN → fetch)", async () => {
    const r = await sell(accounts, haryana, withHsn);
    await ein(accounts, r.saleId, "irn");
    assert.equal((await get("sales", r.saleId)).einvoice.ewb, undefined);
    await rejectsWith(ein(accounts, r.saleId, "ewb", { ewb: {} }), "failed-precondition", /vehicle number, or the transporter/);
    const w = await ein(accounts, r.saleId, "ewb", { ewb: { transporterId: "05AAACG2115R1ZN", transporterName: "Sample Cargo" } });
    assert.ok(w.ewbNo);
    // Pretend the first answer was lost: the sale shows UNKNOWN; sending again hits "2150" and fetches it.
    const r2 = await sell(accounts, haryana, withHsn);
    await ein(accounts, r2.saleId, "irn");
    const first = (await get("sales", r2.saleId)).einvoice.irn;
    await adminDb.doc(`sales/${r2.saleId}`).update({ einvoice: { status: "UNKNOWN" } });
    const again = await ein(accounts, r2.saleId, "irn");
    assert.equal(again.irn, first);
    assert.equal((await get("sales", r2.saleId)).einvoice.status, "GENERATED");
  });

  test("a PIN added to the customer after billing reaches the invoice (gaps only)", async () => {
    await adminDb.doc(`entities/${haryana}`).update({ address: { line1: "GT Road, Sector 12", line2: "", city: "Karnal", district: "Karnal", pincode: "", stateCode: "06" } });
    const r = await sell(accounts, haryana, withHsn);
    assert.ok((await ein(accounts, r.saleId, "check")).problems.some((p) => /PIN code/.test(p)));
    await adminDb.doc(`entities/${haryana}`).update({ "address.pincode": "132001", "address.city": "Somewhere else" });
    assert.deepEqual((await ein(accounts, r.saleId, "check")).problems, []);
    const a = (await get("sales", r.saleId)).customer.address;
    assert.equal(a.pincode, "132001");
    assert.equal(a.city, "Karnal"); // already on the invoice: kept
  });

  test("a number already e-invoiced for a DIFFERENT invoice (other billing software) is refused, never adopted", async () => {
    const mine = await sell(accounts, haryana, withHsn);
    await ein(accounts, mine.saleId, "irn");
    const taken = (await get("sales", mine.saleId)).invoiceNo;
    // Another invoice (different total) that somehow carries the same number.
    const other = await sell(accounts, haryana, [{ sku: PRODUCTS[1].sku, packs: 2, discountBp: 0 }]);
    await adminDb.doc(`sales/${other.saleId}`).update({ invoiceNo: taken });
    await rejectsWith(ein(accounts, other.saleId, "irn"), "failed-precondition", /already e-invoiced for a different invoice/);
    const e = (await get("sales", other.saleId)).einvoice;
    assert.equal(e.status, "FAILED");
    assert.equal(e.irn, undefined);
    // Check status says the same — it doesn't pick up the other invoice's IRN either.
    await adminDb.doc(`sales/${other.saleId}`).update({ einvoice: { status: "UNKNOWN" } });
    await rejectsWith(ein(accounts, other.saleId, "refresh"), "failed-precondition", /different invoice/);
    assert.equal((await get("sales", other.saleId)).einvoice.status, "FAILED");
  });

  test("while billing, a missing HSN + GST can be filled in by Accounts — never changed once set", async () => {
    const sku = PRODUCTS[0].sku;
    await rejectsWith(accounts.call("setProductsTax", { skus: [sku], hsnCode: "271019", gstPct: 18 }), "permission-denied");
    await rejectsWith(accounts.call("setProductsTax", { skus: [sku], hsnCode: "2710", gstPct: 18, fillMissing: true }), "invalid-argument", /6- or 8-digit/);
    const r = await accounts.call("setProductsTax", { skus: [sku], hsnCode: "27101980", gstPct: 18, fillMissing: true });
    assert.equal(r.changed, 1);
    assert.equal((await get("products", sku)).hsnCode, "27101980");
    const again = await accounts.call("setProductsTax", { skus: [sku], hsnCode: "34039900", gstPct: 5, fillMissing: true });
    assert.equal(again.unchanged, 1);
    assert.equal((await get("products", sku)).hsnCode, "27101980");
    await rejectsWith(stock.call("setProductsTax", { skus: [sku], hsnCode: "27101980", gstPct: 18, fillMissing: true }), "permission-denied");
    await adminDb.doc(`products/${sku}`).update({ hsnCode: null });
  });

  test("settings: Admin only; the password and key never come back to the app", async () => {
    await rejectsWith(accounts.call("saveEInvoiceSettings", { enabled: true, provider: "fake" }), "permission-denied");
    await admin.call("saveEInvoiceSettings", { enabled: true, provider: "fake", gspUsername: "tf_api", gspPassword: "pw-for-test", apiKey: "test_abcdefghij", freightHsn: "996511" });
    const pub = (await adminDb.doc("officeSettings/einvoice").get()).data();
    assert.equal(pub.hasPassword, true);
    assert.equal(pub.apiKeyMode, "test");
    assert.equal(pub.gspPassword, undefined);
    assert.equal(pub.apiKey, undefined);
    await denied(getDoc(doc(admin.db, "einvoiceSecrets", "default")));
    await adminDb.doc("officeSettings/einvoice").delete();
    await adminDb.doc("einvoiceSecrets/default").delete();
  });
});

describe("books not connected, reconcile, rules", () => {
  test("off: a sale is left PENDING with nothing posted; the reconcile posts it once the books are back", async () => {
    const { saleId } = await (async () => {
      await control({ down: true });
      const r = await sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }]);
      await status("sales", r.saleId, "FAILED");
      return r;
    })();
    await control({});
    assert.equal(await syncSale(libDb, new NotConnectedHlClient(), saleId), "skipped");
    assert.equal((await get("sales", saleId)).syncStatus, "FAILED");
    // Reconcile skips docs touched in the last 3 minutes — pretend it's later.
    await reconcileLedgerOnce(libDb, new FakeHlClient(libDb), Date.now() + 10 * 60_000);
    assert.equal((await get("sales", saleId)).syncStatus, "SYNCED");
  });

  test("Admin and Accounts read sales; Stock & Production and distributors don't; nobody writes; series are read-only", async () => {
    const one = (await adminDb.collection("sales").limit(1).get()).docs[0].id;
    assert.ok((await getDoc(doc(accounts.db, "sales", one))).exists());
    assert.ok((await getDoc(doc(admin.db, "sales", one))).exists());
    await denied(getDoc(doc(stock.db, "sales", one)));
    await denied(getDoc(doc(distributor.db, "sales", one)));
    await denied(getDoc(doc(stock.db, "officeSettings", "company")));
    await denied(setDoc(doc(admin.db, "sales", "x"), { status: "ACTIVE" }));
    await denied(setDoc(doc(admin.db, "officeSettings", "company"), COMPANY));
    // The number series and its skip log: readable by those who bill, written by nobody.
    assert.ok((await getDoc(doc(accounts.db, "invoiceSeries", fy))).exists());
    await denied(getDoc(doc(stock.db, "invoiceSeries", fy)));
    await denied(setDoc(doc(admin.db, "invoiceSeries", fy), { lastSeq: 1 }));
    await denied(setDoc(doc(admin.db, "invoiceSeries", fy, "events", "x"), { kind: "SKIP" }));
    await denied(getDoc(doc(admin.db, "saleSync", one)));
  });
});

describe("services on invoices", () => {
  test("saveService checks input and rights; a sale bills a service with no stock; its price may be typed without the price right", async () => {
    const svc = (who, data) => who.call("saveService", { requestId: rid(), ...data });
    await rejectsWith(svc(stock, { name: "TEST SAL Labour", sacCode: "998729", gstPct: 18 }), "permission-denied");
    await rejectsWith(svc(accounts, { name: "TEST SAL Labour", sacCode: "123456", gstPct: 18 }), "invalid-argument", /SAC code/);
    await rejectsWith(svc(accounts, { name: "TEST SAL Labour", sacCode: "998729", gstPct: 7 }), "invalid-argument", /GST rate/);
    const { serviceId } = await svc(accounts, { name: "TEST SAL Labour", sacCode: "998729", gstPct: 18, pricePaise: 50_000, unit: "Job" });
    await rejectsWith(svc(accounts, { name: "test sal labour", sacCode: "998729", gstPct: 18 }), "invalid-argument", /already a service/);
    const { serviceId: testing } = await svc(accounts, { name: "TEST SAL Oil testing", sacCode: "998346", gstPct: 18, unit: "Sample" });

    // 2 jobs at ₹500 + one test typed at ₹250, by a role WITHOUT "Change prices on an invoice".
    let r;
    await withoutRight("invoicePrices", async () => {
      r = await sell(accounts, haryana, [
        { sku: `svc:${serviceId}`, packs: 2, discountBp: 0 },
        { sku: `svc:${testing}`, packs: 1, discountBp: 0, manualPackPricePaise: 25_000 },
      ]);
    });
    // 1000 + 250 = 1250 taxable; GST 18% = 225; 1475.00.
    assert.equal(r.grandTotalPaise, 147_500);
    const s = await get("sales", r.saleId);
    assert.deepEqual(s.lines.map((l) => [l.isService, l.hsnCode, l.packLabel, l.packPricePaise]), [[true, "998729", "Job", 50_000], [true, "998346", "Sample", 25_000]]);
    const moves = await adminDb.collection("stockMovements").where("saleId", "==", r.saleId).get();
    assert.equal(moves.size, 0);
    // Archived: no longer sold.
    await svc(accounts, { serviceId, name: "TEST SAL Labour", sacCode: "998729", gstPct: 18, active: false });
    await assert.rejects(sell(accounts, haryana, [{ sku: `svc:${serviceId}`, packs: 1, discountBp: 0 }]), (e) => e.details?.code === "PRODUCT_INACTIVE" || /inactive|archived|not sold/i.test(e.message));
  });
});

describe("an Admin's one-off price; the walk-in buyer", () => {
  test("a typed pack price needs Change prices on an invoice; for that sale only; also over a list price", async () => {
    const line = { sku: PRODUCTS[2].sku, packs: 2, discountBp: 1000, manualPackPricePaise: 400_000 };
    await withoutRight("invoicePrices", () => rejectsWith(sell(accounts, haryana, [line]), "permission-denied", /change prices/));
    // Accounts has it by default: a priced product re-priced for this sale only.
    const listed = await sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0, manualPackPricePaise: 100 }]);
    const ls = await get("sales", listed.saleId);
    assert.equal(ls.lines[0].manualPrice, true);
    assert.equal(ls.lines[0].packPricePaise, 100);
    assert.equal((await get("product_prices", PRODUCTS[0].sku)).dealerPrice, PRODUCTS[0].prices.dealerPrice);
    // The same figures as the one-off price case in sale.cases.json.
    const r = await sell(admin, haryana, [line]);
    assert.equal(r.grandTotalPaise, 849_600);
    const s = await get("sales", r.saleId);
    assert.equal(s.lines[0].manualPrice, true);
    assert.equal(s.lines[0].packPricePaise, 400_000);
    // The product itself still has no price.
    assert.equal((await get("product_prices", PRODUCTS[2].sku)).dealerPrice, null);
  });

  test("a walk-in bill of ₹50,000 or more needs the buyer's name and address; they're printed on the sale", async () => {
    // 8 cases × 6,400 = 51,200 taxable + 18% = 60,416.00
    const lines = [{ sku: PRODUCTS[1].sku, packs: 8, discountBp: 0 }];
    const payments = [{ registerId: "default-cash", amountPaise: 6_041_600 }];
    await assert.rejects(sell(accounts, "walk-in-customer", lines, { payments }), (e) => e.details?.code === "BUYER_NEEDED");
    await assert.rejects(sell(accounts, "walk-in-customer", lines, { payments, walkInBuyer: { name: "Ravi Kumar", phone: "", address: "" } }), (e) => e.details?.code === "BUYER_NEEDED");
    const r = await sell(accounts, "walk-in-customer", lines, { payments, walkInBuyer: { name: "  Ravi   Kumar ", phone: "98765 43210", address: "Sector 12, Panipat" } });
    const s = await get("sales", r.saleId);
    assert.deepEqual(s.customer.buyer, { name: "Ravi Kumar", phone: "98765 43210", address: "Sector 12, Panipat" });
    assert.equal(s.customer.name, "Walk-in / cash customer");
    // Buyer details belong to a walk-in only.
    await assert.rejects(sell(accounts, haryana, [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }], { walkInBuyer: { name: "Ravi" } }), (e) => e.details?.code === "BUYER_NOT_WALK_IN");
  });
});

describe("dispatch details and ship-to", () => {
  test("stored on the sale as typed (tidied); bad ones refused; GST unchanged", async () => {
    const lines = [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }];
    await assert.rejects(sell(accounts, haryana, lines, { dispatch: { ewayBillNo: "123" } }), (e) => e.details?.code === "BAD_EWAY_BILL");
    await assert.rejects(sell(accounts, haryana, lines, { shipTo: { address: "Godown road" } }), (e) => e.details?.code === "SHIP_TO_NO_NAME");
    const r = await sell(accounts, haryana, lines, {
      dispatch: { transport: " Sample Transport ", vehicleNo: "hr 99 x 0001", station: "Jagadhri", ewayBillNo: "3000 0000 0001" },
      shipTo: { name: "TEST SAL Godown", address: "Plot 7", city: "Ludhiana", pincode: "141001", stateCode: "03" },
    });
    const s = await get("sales", r.saleId);
    assert.deepEqual(s.dispatch, { transport: "Sample Transport", vehicleNo: "HR99X0001", station: "Jagadhri", ewayBillNo: "300000000001" });
    assert.deepEqual(s.shipTo, { name: "TEST SAL Godown", address: "Plot 7", city: "Ludhiana", pincode: "141001", stateCode: "03", gstin: null });
    // Shipped to Punjab, billed to Haryana: still CGST + SGST (the billed-to state).
    assert.equal(s.placeOfSupply, "06");
    assert.equal(s.totals.supplyType, "INTRA_STATE");
    const plain = await get("sales", (await sell(accounts, haryana, lines)).saleId);
    assert.equal(plain.dispatch, null);
    assert.equal(plain.shipTo, null);
  });

  test("a walk-in can't ship elsewhere; a ship-to GSTIN must match the ship-to state", async () => {
    const lines = [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }];
    await assert.rejects(
      sell(accounts, "walk-in-customer", lines, { shipTo: { name: "Godown", stateCode: "03" }, payments: [{ registerId: "default-cash", amountPaise: 1 }] }),
      (e) => e.details?.code === "SHIP_TO_WALK_IN",
    );
    await assert.rejects(sell(accounts, haryana, lines, { shipTo: { name: "Godown", stateCode: "03", gstin: "22AAACL1234M1ZU" } }), (e) => e.details?.code === "SHIP_TO_GSTIN_STATE");
  });
});

describe("bank details and terms are frozen on the sale", () => {
  test("a later Settings change doesn't change an earlier invoice", async () => {
    const lines = [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }];
    const bank = { name: "Sample Bank", branch: "Karnal", accountType: "CA", accountNo: "000000001234", ifsc: "SBIN0001234" };
    await admin.call("saveCompanyProfile", { ...COMPANY, bank: { ...bank, ifsc: " sbin0001234 " }, invoiceTerms: ["E.& O.E.", "1. Sample term."] });
    const firstId = (await sell(accounts, haryana, lines)).saleId;
    const first = await get("sales", firstId);
    assert.deepEqual(first.seller.bank, bank);
    assert.deepEqual(first.seller.invoiceTerms, ["E.& O.E.", "1. Sample term."]);
    await rejectsWith(admin.call("saveCompanyProfile", { ...COMPANY, bank: { ...bank, ifsc: "SBIN00012345" } }), "invalid-argument", /IFSC/);
    await admin.call("saveCompanyProfile", COMPANY);
    assert.deepEqual((await get("sales", firstId)).seller.bank, bank);
    const later = await get("sales", (await sell(accounts, haryana, lines)).saleId);
    assert.equal(later.seller.bank, null);
    assert.deepEqual(later.seller.invoiceTerms, []);
  });
});

describe("named charges", () => {
  test("named charges before GST: stored by name, taxed together as the freight; a nameless one is refused", async () => {
    const lines = [{ sku: PRODUCTS[0].sku, packs: 2, discountBp: 0 }, { sku: PRODUCTS[1].sku, packs: 1, discountBp: 500 }];
    await rejectsWith(sell(accounts, haryana, lines, { freightPaise: undefined, charges: [{ label: "", amountPaise: 100 }] }), "invalid-argument", /needs a name/);
    const r = await sell(accounts, haryana, lines, { freightPaise: undefined, charges: [{ label: "Freight", amountPaise: 30_000 }, { label: "Loading", amountPaise: 20_000 }] });
    assert.equal(r.grandTotalPaise, 1_669_200); // the same as ₹500 of plain freight
    const s = await get("sales", r.saleId);
    assert.deepEqual(s.charges, [{ label: "Freight", amountPaise: 30_000 }, { label: "Loading", amountPaise: 20_000 }]);
    assert.equal(s.freight.taxablePaise, 50_000);
    await accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "test" });
  });
});

describe("choosing invoice numbers (forward only, every skip logged)", () => {
  const numbers = fnRequire("./lib/sales/invoiceNumbers.js");
  const NUM_CASES = JSON.parse(readFileSync(path.resolve(here, "../../core/src/invoiceNumbers.cases.json"), "utf8"));
  const lines = [{ sku: PRODUCTS[0].sku, packs: 1, discountBp: 0 }];
  const series = async () => (await adminDb.doc(`invoiceSeries/${fy}`).get()).data();
  const events = async () => (await adminDb.collection(`invoiceSeries/${fy}/events`).orderBy("at").get()).docs.map((d) => d.data());
  const no = (seq) => model.invoiceNumber("TF", fy, seq);
  const marks = {};

  test("the shared rules table against the server's copy", () => {
    for (const c of NUM_CASES.choice) assert.deepEqual(numbers.checkNumberChoice(c.input), c.expect, c.case);
  });

  test("on an invoice: needs Choose invoice numbers; a jump needs a reason and logs the skipped numbers; never back", async () => {
    const last = (await series()).lastSeq;
    await withoutRight("invoiceNumbers", () => rejectsWith(sell(accounts, haryana, lines, { invoiceSeq: last + 3, numberReason: "Old software" }), "permission-denied", /right to choose/));
    // Accounts has the right by default: gets past the gate to the reason check.
    await rejectsWith(sell(accounts, haryana, lines, { invoiceSeq: last + 3 }), "invalid-argument", /Say why/);
    await rejectsWith(sell(admin, haryana, lines, { invoiceSeq: last + 3 }), "invalid-argument", /Say why/);
    await rejectsWith(sell(admin, haryana, lines, { invoiceSeq: last, numberReason: "Old software" }), "failed-precondition", /already used or skipped/);
    await rejectsWith(sell(admin, haryana, lines, { invoiceSeq: last + 3, numberReason: "Hand-written bills while offline" }), "invalid-argument", /used outside this app/);
    const r = await sell(admin, haryana, lines, { invoiceSeq: last + 3, numberReason: "Hand-written bills while offline", skipKind: "OUTSIDE" });
    marks.outside = [last + 1, last + 2];
    assert.equal(r.invoiceNo, no(last + 3));
    assert.deepEqual(r.skipped, { fromSeq: last + 1, toSeq: last + 2, fromNo: no(last + 1), toNo: no(last + 2), count: 2 });
    const s = await get("sales", r.saleId);
    assert.equal(s.seq, last + 3);
    assert.equal(s.numbering.reason, "Hand-written bills while offline");
    assert.equal(s.numbering.skipKind, "OUTSIDE");
    assert.equal(s.numbering.skipped.count, 2);
    const e = (await events()).at(-1);
    assert.equal(e.via, "INVOICE");
    assert.equal(e.skipKind, "OUTSIDE");
    assert.equal(e.saleId, r.saleId);
    assert.equal(e.invoiceNo, r.invoiceNo);
    assert.equal(e.lastSeqBefore, last);
    assert.ok(e.by.uid && e.at);
    // The next number on an invoice is simply fine (no reason, nothing logged).
    const before = (await events()).length;
    const n = await sell(admin, haryana, lines, { invoiceSeq: last + 4 });
    assert.equal(n.invoiceNo, no(last + 4));
    assert.equal((await events()).length, before);
    assert.equal((await get("sales", n.saleId)).numbering, null);
  });

  test("Settings: Admin (or Choose invoice numbers) moves the next number forward; the skip is logged; the next invoice takes it", async () => {
    const last = (await series()).lastSeq;
    const set = (who, data) => who.call("setNextInvoiceNumber", { fy, ...data });
    await withoutRight("invoiceNumbers", () => rejectsWith(set(accounts, { nextSeq: last + 10, reason: "Continue from old software" }), "permission-denied"));
    await rejectsWith(set(accounts, { nextSeq: last + 1, reason: "Continue from old software" }), "invalid-argument", /already the next number/);
    await rejectsWith(set(admin, { nextSeq: last + 1, reason: "Continue from old software" }), "invalid-argument", /already the next number/);
    await rejectsWith(set(admin, { nextSeq: last - 1, reason: "Continue from old software" }), "failed-precondition", /already used or skipped/);
    await rejectsWith(set(admin, { fy: "2020-21", nextSeq: 5, reason: "Continue from old software" }), "invalid-argument", /Only this financial year/);
    await rejectsWith(set(admin, { nextSeq: last + 10, reason: "Continue from old software" }), "invalid-argument", /used outside this app/);
    const r = await set(admin, { nextSeq: last + 10, reason: "Numbers kept free by mistake", skipKind: "UNUSED" });
    marks.unused = last + 1;
    assert.equal(r.nextNo, no(last + 10));
    assert.equal(r.skipped.count, 9);
    assert.equal((await series()).lastSeq, last + 9);
    const e = (await events()).at(-1);
    assert.equal(e.via, "SETTINGS");
    assert.equal(e.reason, "Numbers kept free by mistake");
    assert.equal(e.skipKind, "UNUSED");
    assert.equal(e.saleId, null);
    const s = await sell(accounts, haryana, lines);
    assert.equal(s.invoiceNo, no(last + 10));
  });
  test("a bill issued outside the app is entered under its skipped number, once; the counter doesn't move back", async () => {
    const [first] = marks.outside;
    const counter = (await series()).lastSeq;
    await withoutRight("invoiceNumbers", () => rejectsWith(sell(accounts, haryana, lines, { outsideSeq: first }), "permission-denied", /right to record/));
    await rejectsWith(sell(accounts, haryana, lines, { outsideSeq: marks.unused }), "failed-precondition", /issued outside this app/);
    await rejectsWith(sell(admin, haryana, lines, { outsideSeq: marks.unused }), "failed-precondition", /issued outside this app/);
    const r = await sell(admin, haryana, lines, { outsideSeq: first });
    assert.equal(r.invoiceNo, no(first));
    const s = await get("sales", r.saleId);
    assert.equal(s.seq, first);
    assert.equal(s.outsideBill.recordedBy.uid !== undefined, true);
    assert.equal((await series()).lastSeq, counter);
    const e = (await events()).at(-1);
    assert.equal(e.kind, "RECORDED");
    assert.equal(e.saleId, r.saleId);
    await rejectsWith(sell(admin, haryana, lines, { outsideSeq: first }), "already-exists", /already recorded/);
    // The next normal invoice still takes the counter's next number.
    assert.equal((await sell(accounts, haryana, lines)).invoiceNo, no(counter + 1));
  });
  test("a number skipped as not used can be used after all: Admin, same month, reason and tick; logged; never twice", async () => {
    const n = marks.unused;
    const counter = (await series()).lastSeq;
    const ok = { reuseSeq: n, numberReason: "Skipped by mistake while moving the next number", reuseConfirmed: true };
    for (const c of NUM_CASES.reuse) assert.equal(numbers.reuseError(c.input), c.expect, c.case);
    await withoutRight("invoiceNumbers", () => rejectsWith(sell(accounts, haryana, lines, ok), "permission-denied", /right to use a skipped/));
    await rejectsWith(sell(accounts, haryana, lines, { ...ok, reuseConfirmed: false }), "failed-precondition", /Tick the box/);
    await rejectsWith(sell(admin, haryana, lines, { ...ok, reuseConfirmed: false }), "failed-precondition", /Tick the box/);
    await rejectsWith(sell(admin, haryana, lines, { ...ok, numberReason: "oops" }), "failed-precondition", /Say why/);
    await rejectsWith(sell(admin, haryana, lines, { ...ok, reuseSeq: marks.outside[1] }), "failed-precondition", /not used/);
    const r = await sell(admin, haryana, lines, ok);
    assert.equal(r.invoiceNo, no(n));
    const s = await get("sales", r.saleId);
    assert.equal(s.seq, n);
    assert.equal(s.reusedNumber.reason, ok.numberReason);
    assert.equal((await series()).lastSeq, counter);
    const e = (await events()).at(-1);
    assert.equal(e.kind, "REUSED");
    assert.equal(e.saleId, r.saleId);
    assert.ok(e.skipEventId && e.skippedOn);
    await rejectsWith(sell(admin, haryana, lines, ok), "already-exists", /already on an invoice/);
    // Skipped in an earlier month: that month's GSTR-1 may show it cancelled, so no.
    const skipDoc = (await adminDb.collection(`invoiceSeries/${fy}/events`).where("skipKind", "==", "UNUSED").get()).docs[0];
    await skipDoc.ref.update({ at: new Date("2020-01-15T10:00:00Z") });
    await rejectsWith(sell(admin, haryana, lines, { ...ok, reuseSeq: n + 1 }), "failed-precondition", /earlier month/);
  });
  test("number format: only before the year's first invoice; whole year; kept when company details are saved; logged", async () => {
    const fmt = (who, data) => who.call("setNextInvoiceNumber", { action: "format", ...data });
    const nextFy = model.financialYear(`${Number(fy.slice(0, 4)) + 1}-04-01`);
    const TL = { before: "TL-", year: "SHORT", between: "-", digits: 5, after: "" };
    await rejectsWith(fmt(accounts, { fy: nextFy, format: TL, reason: "Same as old software" }), "permission-denied", /Only an Admin/);
    await rejectsWith(fmt(admin, { fy, format: TL, reason: "Same as old software" }), "failed-precondition", /before the first invoice/);
    await rejectsWith(fmt(admin, { fy: nextFy, format: { ...TL, digits: 2 }, reason: "Same as old software" }), "invalid-argument", /3 to 6 digits/);
    await rejectsWith(fmt(admin, { fy: nextFy, format: TL, reason: "x" }), "invalid-argument", /Say why/);
    const r = await fmt(admin, { fy: nextFy, format: TL, reason: "Same as old software" });
    assert.equal(r.nextNo, `TL-${nextFy.slice(2)}-00001`);
    const ns = (await adminDb.doc(`invoiceSeries/${nextFy}`).get()).data();
    assert.deepEqual(ns.formats, [{ fromSeq: 1, format: TL }]);
    const ev = (await adminDb.collection(`invoiceSeries/${nextFy}/events`).get()).docs.map((d) => d.data());
    assert.equal(ev[0].kind, "FORMAT");
    assert.equal(ev[0].example, r.nextNo);
    await rejectsWith(fmt(admin, { fy: nextFy, format: TL, reason: "Same as old software" }), "invalid-argument", /already the format/);
    // The company remembers it, and saving the company details keeps it.
    assert.deepEqual((await get("officeSettings", "company")).invoiceFormat, TL);
    await admin.call("saveCompanyProfile", COMPANY);
    assert.deepEqual((await get("officeSettings", "company")).invoiceFormat, TL);
    // This year's invoices keep this year's format, even for a series from before formats were stored.
    await libDb.doc(`invoiceSeries/${fy}`).update({ formats: fnRequire("firebase-admin/firestore").FieldValue.delete() });
    const sale = await sell(accounts, haryana, lines);
    assert.match(sale.invoiceNo, /^TF\//);
    await libDb.doc("officeSettings/company").update({ invoiceFormat: fnRequire("firebase-admin/firestore").FieldValue.delete() });
  });
});

describe("an invoice from a website order's dispatch (29 Dec 2026)", () => {
  test("exactly the dispatch's packs, the distributor's customer, the order's price; linked both ways; cancelling frees the dispatch", async () => {
    const ORDER = "t-sal-order-1";
    await adminDb.doc(`entities/${punjab}`).update({ distributorId: "t-dist" });
    await adminDb.doc(`orders/${ORDER}`).set({
      distributorId: "t-dist", distributorName: "Karnal Auto Spares", status: "part_dispatched", deleted: false, createdAt: new Date(),
      // Ordered when one case was ₹5,000 (today's list price is ₹6,000).
      lines: [{ sku: "TEST-SAL-4T-CASE", productName: "TEST SAL 4T 20W-40", packLabel: "20x1 liter case", packs: 5, pricePer: "per piece", listPricePaise: 25000, packPricePaise: 500000, urgency: "regular" }],
      readyBySku: { "TEST-SAL-4T-CASE": 2 }, dispatchedBySku: { "TEST-SAL-4T-CASE": 2 },
      dispatches: [{ id: "dsp_test1", no: 1, lines: [{ sku: "TEST-SAL-4T-CASE", productName: "TEST SAL 4T 20W-40", packLabel: "20x1 liter case", packs: 2 }], by: { uid: "t-admin", name: "Gaurav" }, at: new Date(), note: null, invoice: null }],
    });
    const from = { orderId: ORDER, dispatchId: "dsp_test1" };
    const lines = [{ sku: "TEST-SAL-4T-CASE", packs: 2, discountBp: 0 }];
    await rejectsWith(sell(accounts, punjab, [{ ...lines[0], packs: 3 }], { fromOrder: from }), "invalid-argument", /exactly Dispatch 1/);
    await rejectsWith(sell(accounts, haryana, lines, { fromOrder: from }), "invalid-argument", /Bill their customer/);
    await rejectsWith(sell(stock, punjab, lines, { fromOrder: from }), "permission-denied");

    const r = await sell(accounts, punjab, lines, { fromOrder: from });
    const sale = await get("sales", r.saleId);
    assert.equal(sale.lines[0].packPricePaise, 500000, "the order's price, not today's");
    assert.deepEqual(sale.fromOrder, { orderId: ORDER, dispatchId: "dsp_test1", dispatchNo: 1, stockOut: false });
    assert.deepEqual((await get("orders", ORDER)).dispatches[0].invoice, { saleId: r.saleId, invoiceNo: r.invoiceNo });
    await rejectsWith(sell(accounts, punjab, lines, { fromOrder: from }), "failed-precondition", /already has invoice/);

    await accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "Wrong date" });
    assert.equal((await get("orders", ORDER)).dispatches[0].invoice, null, "the dispatch can be invoiced again");
    const again = await sell(accounts, punjab, lines, { fromOrder: from });
    assert.equal((await get("orders", ORDER)).dispatches[0].invoice.saleId, again.saleId);
    await adminDb.doc(`orders/${ORDER}`).delete();
    await adminDb.doc(`entities/${punjab}`).update({ distributorId: null });
  });
});

describe("one dispatch of several orders; stock leaves at dispatch (30 Dec 2026)", () => {
  test("two orders on one truck: stock out once at dispatch; one invoice at each order's price takes no stock; cancelling gives none back", async () => {
    const POOL = "pool_test-sal-4t";
    const line = (price) => ({ sku: "TEST-SAL-4T-CASE", productName: "TEST SAL 4T 20W-40", packLabel: "20x1 liter case", packs: 3, productKey: "test-sal-4t", packQtyMilli: 20000, baseUnit: "L", pricePer: "per piece", listPricePaise: price / 20, packPricePaise: price, urgency: "regular" });
    const order = (price) => ({ distributorId: "t-dist", distributorName: "Karnal Auto Spares", status: "accepted", deleted: false, createdAt: new Date(), lines: [line(price)] });
    await adminDb.doc(`entities/${punjab}`).update({ distributorId: "t-dist" });
    await adminDb.doc(`stockItems/${POOL}`).set({ kind: "product_pool", productKey: "test-sal-4t", name: "TEST SAL 4T", baseUnit: "L", onHandMilli: 500000, deleted: false }, { merge: true });
    await adminDb.doc("orders/t-ship-a").set(order(500000));
    await adminDb.doc("orders/t-ship-b").set(order(480000));
    await adminDb.doc("orders/t-ship-other").set({ ...order(500000), distributorId: "t-other-dist", distributorName: "Other" });
    const onHand = async () => (await adminDb.doc(`stockItems/${POOL}`).get()).data().onHandMilli;

    // Set aside 2 + 1 cases together (one call, both checked against free stock).
    await admin.call("markOrderReady", { orders: [{ orderId: "t-ship-a", ready: { "TEST-SAL-4T-CASE": 2 } }, { orderId: "t-ship-b", ready: { "TEST-SAL-4T-CASE": 1 } }, { orderId: "t-ship-other", ready: { "TEST-SAL-4T-CASE": 1 } }] });
    assert.equal(await onHand(), 500000, "setting aside doesn't move stock");

    await rejectsWith(admin.call("createDispatch", { requestId: rid(), orders: [{ orderId: "t-ship-a", send: { "TEST-SAL-4T-CASE": 1 } }, { orderId: "t-ship-other", send: { "TEST-SAL-4T-CASE": 1 } }] }), "invalid-argument", /different distributors/);
    const shipId = rid();
    const d = await admin.call("createDispatch", { requestId: shipId, note: "Truck HR55", orders: [{ orderId: "t-ship-a", send: { "TEST-SAL-4T-CASE": 2 } }, { orderId: "t-ship-b", send: { "TEST-SAL-4T-CASE": 1 } }] });
    assert.equal(d.shipmentId, shipId);
    assert.equal(await onHand(), 500000 - 3 * 20000, "3 cases left at dispatch");
    const ship = await get("shipments", shipId);
    assert.deepEqual(ship.lines.map((l) => [l.orderId, l.packs]), [["t-ship-a", 2], ["t-ship-b", 1]]);
    assert.equal((await get("orders", "t-ship-a")).status, "part_dispatched");
    const mv = await get("stockMovements", `ship_${shipId}-0`);
    assert.equal(mv.type, "DISPATCH");
    assert.equal(mv.qtyMilli, -60000);

    // One invoice for the whole dispatch: line by line, each at its order's price; no stock again.
    const lines = [{ sku: "TEST-SAL-4T-CASE", packs: 2, discountBp: 0 }, { sku: "TEST-SAL-4T-CASE", packs: 1, discountBp: 0 }];
    await rejectsWith(sell(accounts, punjab, [lines[1], lines[0]], { fromOrder: { shipmentId: shipId } }), "invalid-argument", /exactly Dispatch #/);
    const r = await sell(accounts, punjab, lines, { fromOrder: { shipmentId: shipId } });
    const sale = await get("sales", r.saleId);
    assert.deepEqual(sale.lines.map((l) => l.packPricePaise), [500000, 480000]);
    assert.deepEqual(sale.stockMovementIds, []);
    assert.equal(await onHand(), 440000, "the invoice took no stock");
    assert.equal((await get("shipments", shipId)).invoice.saleId, r.saleId);
    assert.equal((await get("orders", "t-ship-b")).dispatches[0].invoice.saleId, r.saleId);

    await accounts.call("cancelSale", { requestId: rid(), saleId: r.saleId, reason: "Wrong date" });
    assert.equal(await onHand(), 440000, "cancelling the invoice gives no stock back: the goods have gone");
    assert.equal((await get("shipments", shipId)).invoice, null);
    for (const id of ["t-ship-a", "t-ship-b", "t-ship-other"]) await adminDb.doc(`orders/${id}`).delete();
    await adminDb.doc(`entities/${punjab}`).update({ distributorId: null });
  });
});


describe("received, points, sent to dealer, notifications (30 Dec 2026)", () => {
  test("the distributor marks a dispatch received: points by urgency once; order Received; sent on to the dealer; office on behalf notifies", async () => {
    const POOL = "pool_test-sal-4t";
    const order = (urgency, packs) => ({
      distributorId: "t-dist", distributorName: "Karnal Auto Spares", status: "accepted", deleted: false, createdAt: new Date(),
      lines: [{ sku: "TEST-SAL-4T-CASE", productName: "TEST SAL 4T 20W-40", packLabel: "20x1 liter case", packs, productKey: "test-sal-4t", packQtyMilli: 20000, baseUnit: "L", pricePer: "per piece", listPricePaise: 25000, packPricePaise: 500000, urgency }],
    });
    await adminDb.doc(`stockItems/${POOL}`).set({ kind: "product_pool", productKey: "test-sal-4t", name: "TEST SAL 4T", baseUnit: "L", onHandMilli: 1000000, deleted: false }, { merge: true });
    await adminDb.doc("pointBalances/t-dist").delete();
    await adminDb.doc("orders/t-rcv-a").set(order("regular", 3));
    await adminDb.doc("orders/t-rcv-b").set(order("urgent", 2));
    await adminDb.doc("orders/t-rcv-c").set(order("very_urgent", 4));
    await admin.call("markOrderReady", { orders: [{ orderId: "t-rcv-a", ready: { "TEST-SAL-4T-CASE": 3 } }, { orderId: "t-rcv-b", ready: { "TEST-SAL-4T-CASE": 2 } }, { orderId: "t-rcv-c", ready: { "TEST-SAL-4T-CASE": 4 } }] });
    const ship1 = rid();
    await admin.call("createDispatch", { requestId: ship1, orders: [{ orderId: "t-rcv-a", send: { "TEST-SAL-4T-CASE": 3 } }, { orderId: "t-rcv-b", send: { "TEST-SAL-4T-CASE": 2 } }] });

    // Not anyone: the factory can't; the distributor can.
    await rejectsWith(stock.call("orderDeliveryStep", { action: "received", shipmentId: ship1 }), "permission-denied");
    const r = await distributor.call("orderDeliveryStep", { action: "received", shipmentId: ship1 });
    assert.equal(r.points, 3 * 2 + 2 * 1, "Regular 2 a pack, Urgent 1");
    assert.equal((await distributor.call("orderDeliveryStep", { action: "received", shipmentId: ship1 })).alreadyDone, true);
    assert.equal((await get("pointBalances", "t-dist")).points, 8, "counted once");
    assert.equal((await get("orders", "t-rcv-a")).status, "delivered");
    assert.equal((await get("shipments", ship1)).received.onBehalf, false);

    // A dealer's list from order A: sent on to the dealer, who is told.
    await adminDb.doc("dealerOrders/t-rcv-list").set({ dealerId: "t-rcv-dealer", dealerName: "Dealer R", distributorId: "t-dist", distributorName: "Karnal Auto Spares", salespersonId: "", lines: [], status: "accepted", orderId: "t-rcv-a", deleted: false });
    await adminDb.doc("dealerOrders/t-rcv-list-c").set({ dealerId: "t-rcv-dealer", dealerName: "Dealer R", distributorId: "t-dist", distributorName: "Karnal Auto Spares", salespersonId: "", lines: [], status: "accepted", orderId: "t-rcv-c", deleted: false });
    await rejectsWith(distributor.call("orderDeliveryStep", { action: "sent_to_dealer", dealerListId: "t-rcv-list-c" }), "failed-precondition", /received first/);
    await distributor.call("orderDeliveryStep", { action: "sent_to_dealer", dealerListId: "t-rcv-list" });
    assert.equal((await get("dealerOrders", "t-rcv-list")).sentToDealer.onBehalf, false);
    const dealerNote = await adminDb.collection("notifications").where("userId", "==", "t-rcv-dealer").get();
    assert.equal(dealerNote.size, 1);

    // The office marks the very urgent dispatch for them: 0 points, and the distributor is told.
    const ship2 = rid();
    await admin.call("createDispatch", { requestId: ship2, orders: [{ orderId: "t-rcv-c", send: { "TEST-SAL-4T-CASE": 4 } }] });
    assert.equal((await admin.call("orderDeliveryStep", { action: "received", shipmentId: ship2 })).points, 0);
    assert.equal((await get("shipments", ship2)).received.onBehalf, true);
    const distNotes = await adminDb.collection("notifications").where("userId", "==", "t-dist").get();
    assert.ok(distNotes.docs.some((d) => /marked received/.test(d.data().title)));
    // The distributor reads and marks their own notifications read, nothing else.
    const mine = distNotes.docs[0];
    const { doc: d, getDoc: g, updateDoc: u } = await import("firebase/firestore");
    assert.equal((await g(d(distributor.db, "notifications", mine.id))).exists(), true);
    await u(d(distributor.db, "notifications", mine.id), { read: true, readAt: new Date() });
    await assert.rejects(u(d(distributor.db, "notifications", mine.id), { title: "x" }), /permission|PERMISSION_DENIED/i);
    await assert.rejects(g(d(distributor.db, "notifications", dealerNote.docs[0].id)), /permission|PERMISSION_DENIED/i);

    // The office marks dealer R's second order sent on for the distributor: both are told.
    await admin.call("orderDeliveryStep", { action: "sent_to_dealer", dealerListId: "t-rcv-list-c" });
    assert.equal((await get("dealerOrders", "t-rcv-list-c")).sentToDealer.onBehalf, true);
    const distNotes2 = await adminDb.collection("notifications").where("userId", "==", "t-dist").get();
    assert.ok(distNotes2.docs.some((x) => /marked sent/.test(x.data().title)));
    assert.equal((await adminDb.collection("notifications").where("userId", "==", "t-rcv-dealer").get()).size, 2);
    await rejectsWith(stock.call("orderDeliveryStep", { action: "sent_to_dealer", dealerListId: "t-rcv-list-c" }), "permission-denied");

    for (const id of ["t-rcv-a", "t-rcv-b", "t-rcv-c"]) await adminDb.doc(`orders/${id}`).delete();
    for (const id of ["t-rcv-list", "t-rcv-list-c"]) await adminDb.doc(`dealerOrders/${id}`).delete();
  });
});
