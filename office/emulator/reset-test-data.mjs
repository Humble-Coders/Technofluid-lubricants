/**
 * Starts the LOCAL test data again from a small, clean set (Sharnya, 29 Dec 2026):
 *  - 5 real products from the product master, with their real dealer / distributor prices and
 *    recipes, and only the raw materials, premixes and blends those recipes use;
 *  - opening stock for each (products, raw materials, premixes, blends);
 *  - office logins only: Admin, Accounts, Stock & Production. No salespeople, distributors or
 *    dealers (Sharnya, 29 Dec 2026: add them from the office app when testing);
 *  - the company details, cash and bank accounts, one customer company and one supplier company.
 * Everything else in the test emulators is deleted first.
 *
 * Safe by construction: it only talks to 127.0.0.1 and the `demo-technofluid` project, which
 * Firebase refuses to connect to the real cloud, and refuses to run when the emulators post to
 * the real books. Needs the emulators running WITH Cloud Functions (`npm run emulators`).
 *
 *   npm run reset:test-data
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { initializeApp as initAdmin } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import { refuseOnRealBooks } from "./realBooks.mjs";

const PROJECT = "demo-technofluid";
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";
const adminApp = initAdmin({ projectId: PROJECT });
const db = getFirestore(adminApp);
const adminAuth = getAdminAuth(adminApp);
const PASSWORD = "technofluid123"; // emulator-only test logins (the same as seed.mjs)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** The 5 products kept, and the opening stock of each (in its base unit). */
const KEEP = [
  { sku: "500ML2T-35X500ML", openingQty: 350 }, // 2T Engine Oil · 500 ml (35×500 ml case)
  { sku: "CHAOIL-26LCANE", openingQty: 520 }, // Chain Oil · 26 L cane
  { sku: "10LITBUC-10LITERB-10", openingQty: 400 }, // Diesel 15W-40 CF4 · 10 L bucket
  { sku: "900ML4T-20X900ML-3", openingQty: 360 }, // Four-stroke 20W-40 SN · 900 ml (20×900 ml case)
  { sku: "HYDAW-68-10L", openingQty: 300 }, // Hydraulic AW 68 · 10 L bucket
];
/** Opening stock of what the recipes use. */
const OPENING = { raw_material: 2000, premix: 500, blend: 1000 };

await refuseOnRealBooks(db, "reset:test-data");

// ── 1. Delete everything in the test emulators. ──────────────────────────────────────────
console.log("Deleting all test data…");
const wipe = async (url) => {
  const r = await fetch(url, { method: "DELETE" });
  if (!r.ok) throw new Error(`Couldn't clear ${url}: ${r.status}. Are the emulators running?`);
};
await wipe(`http://127.0.0.1:8080/emulator/v1/projects/${PROJECT}/databases/(default)/documents`);
await wipe(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`);

// ── 2. Logins for every role + the product master + stock items (the usual seeds). ─────────
execFileSync("node", ["emulator/seed.mjs"], { stdio: "inherit" });
execFileSync("node", ["emulator/seed-stock.mjs"], { stdio: "inherit" });

// ── 3. Keep only the 5 products, and only the stock items their recipes use. ──────────────
const keepSkus = new Set(KEEP.map((k) => k.sku));
const products = JSON.parse(readFileSync(new URL("./seed/products.json", import.meta.url), "utf8"));
const kept = products.filter((p) => keepSkus.has(p.sku));
if (kept.length !== KEEP.length) throw new Error("Some kept products aren't in the product master any more.");
const master = (f) => JSON.parse(readFileSync(new URL(`../data/master/${f}`, import.meta.url), "utf8"));
const recipes = new Map(master("product-recipes.json").map((r) => [r.productKey, r]));
const mixes = new Map([...master("premixes.json"), ...master("blends.json")].map((m) => [m.code, m]));
const used = new Set();
const walk = (lines) => {
  for (const l of lines ?? []) {
    const to = l.resolvesTo;
    if (!to || used.has(to.code)) continue;
    used.add(to.code);
    if (to.kind !== "raw_material") walk(mixes.get(to.code)?.lines);
  }
};
for (const p of kept) walk(recipes.get(p.productKey)?.lines);

let batch = db.batch();
let n = 0;
const flush = async () => {
  if (++n % 400 === 0) {
    await batch.commit();
    batch = db.batch();
  }
};
for (const d of (await db.collection("products").get()).docs) {
  if (keepSkus.has(d.id)) continue;
  batch.delete(d.ref);
  batch.delete(db.doc(`product_prices/${d.id}`));
  await flush();
}
for (const d of (await db.collection("stockItems").get()).docs) {
  const code = d.data().code;
  if (d.data().kind === "product_pool" || (code && used.has(code))) continue;
  batch.delete(d.ref);
  await flush();
}
await batch.commit();
console.log(`Kept ${kept.length} products and ${used.size} raw materials / premixes / blends.`);

// ── 4. No website people: remove the salesperson and distributor the usual seed makes. ──────
for (const uid of ["staff-sales", "dist-demo"]) {
  await adminAuth.deleteUser(uid).catch(() => undefined);
  await db.doc(`users/${uid}`).delete();
}
await db.doc("distributors/dist-demo").delete();
for (const c of ["distributors", "dealers", "firms", "visits"]) {
  for (const d of (await db.collection(c).get()).docs) await d.ref.delete();
}

// ── 5. Company, cash / bank, 1 customer + 1 supplier, stock pools and opening stock. ──────
const app = initializeApp({ apiKey: "demo-api-key", projectId: PROJECT, appId: "demo-app" }, "reset");
const auth = getAuth(app);
connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
const functions = getFunctions(app, "us-central1");
connectFunctionsEmulator(functions, "127.0.0.1", 5001);
const call = (name, data) => httpsCallable(functions, name)(data).then((r) => r.data);
await signInWithEmailAndPassword(auth, "admin@technofluid.test", PASSWORD);
const rid = (s) => `reset-${s}-${Date.now()}`;

await call("saveCompanyProfile", {
  legalName: "Lube Chem Industries",
  tradeName: "Technofluid Lubricants",
  gstin: "06AAACL1234M1ZO", // a made-up test GSTIN (valid check digit)
  address: { line1: "Adjoining Central Warehouse, Near Gaushala Road", line2: "Matak Majri", city: "Karnal", pincode: "132001" },
  phone: "+91 88148 85245",
  email: "info@technofluidlubricants.in",
  invoicePrefix: "TF",
});
await call("ensureDefaultRegisters", {});
const { entityId } = await call("saveEntity", {
  requestId: rid("customer"),
  input: {
    name: "Karnal Auto Spares", kinds: ["customer"], phones: ["+919876500011"], email: null, gstin: null,
    address: { line1: "Shop 12, GT Road", line2: "", city: "Karnal", district: "Karnal", pincode: "132001", stateCode: "06" },
    priceTier: "Distributor", creditLimitPaise: null, notes: null,
  },
});
const { entityId: supplierId } = await call("saveEntity", {
  requestId: rid("supplier"),
  input: {
    name: "Panipat Base Oils", kinds: ["supplier"], phones: ["+919876500031"], email: null, gstin: null,
    address: { line1: "Plot 7, Industrial Area", line2: "", city: "Panipat", district: "Panipat", pincode: "132103", stateCode: "06" },
    priceTier: null, creditLimitPaise: null, notes: null,
  },
});

await call("ensureProductPools", {});
const items = (await db.collection("stockItems").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const openingFor = (i) => {
  if (i.kind === "product_pool") return KEEP.find((k) => kept.find((p) => p.sku === k.sku)?.productKey === i.productKey)?.openingQty ?? 0;
  return OPENING[i.kind] ?? 0;
};
const lines = items
  .filter((i) => ["L", "kg", "piece"].includes(i.baseUnit) && openingFor(i) > 0)
  .map((i) => ({ itemId: i.id, kind: "OPENING", qtyMilli: openingFor(i) * 1000, note: "Opening stock (test data)" }));
await call("recordStockMovements", { requestId: rid("opening"), journalDate: today, lines });

// The cash / bank accounts and the customer reach the fake books in the background.
for (const path of ["registers/default-cash", `entities/${entityId}`, `entities/${supplierId}`]) {
  for (let i = 0; i < 60; i++) {
    if ((await db.doc(path).get()).data()?.syncStatus === "SYNCED") break;
    await sleep(300);
  }
}

console.log(`
Done. Test data is now:
  - ${kept.length} products: ${kept.map((p) => `${p.product.trim()} ${p.grade} (${p.orderableUnit})`.replace(/\s+/g, " ")).join("; ")}
  - opening stock for ${lines.length} stock items
  - logins (shared password in emulator/seed.mjs): Admin, Accounts, Stock & Production
  - no salespeople, distributors or dealers
  - 1 customer (Karnal Auto Spares) and 1 supplier (Panipat Base Oils)
`);
process.exit(0);
