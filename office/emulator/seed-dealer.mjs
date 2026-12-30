/**
 * Adds a test dealer login under the demo distributor (Karnal Auto Spares), approved, so
 * the website's dealer screens can be tried. Same password as the staff logins in
 * seed.mjs. Only touches the dealer's own records; safe to run again.
 *
 *   npm run emulators      (in one terminal)
 *   npm run seed:dealer    (in another)
 */
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099";

const app = initializeApp({ projectId: "demo-technofluid" });
const auth = getAuth(app);
const db = getFirestore(app);

const PASSWORD = "technofluid123";
const DEALER = { uid: "dealer-demo", email: "dealer@technofluid.test", name: "Sharma Lubes Panipat", phone: "9876500021" };
const DIST = { id: "dist-demo", name: "Karnal Auto Spares", salesperson: "staff-sales" };

await auth.deleteUser(DEALER.uid).catch(() => {});
await auth.createUser({ uid: DEALER.uid, email: DEALER.email, password: PASSWORD, displayName: DEALER.name });
await db.doc(`dealers/${DEALER.uid}`).set({
  name: DEALER.name,
  nameLower: DEALER.name.toLowerCase(),
  phone: DEALER.phone,
  email: DEALER.email,
  distributorId: DIST.id,
  distributorName: DIST.name,
  salespersonId: DIST.salesperson,
  status: "approved",
  isActive: true,
  deleted: false,
  authCreated: true,
  createdBy: "staff-admin",
  approvedBy: "staff-admin",
  approvedAt: FieldValue.serverTimestamp(),
  createdAt: FieldValue.serverTimestamp(),
  updatedAt: FieldValue.serverTimestamp(),
});
await db.doc(`users/${DEALER.uid}`).set({
  email: DEALER.email,
  name: DEALER.name,
  phone: DEALER.phone,
  role: "dealer",
  status: "approved",
  isActive: true,
  deleted: false,
  dealerId: DEALER.uid,
  distributorId: DIST.id,
  distributorName: DIST.name,
  createdAt: FieldValue.serverTimestamp(),
  updatedAt: FieldValue.serverTimestamp(),
});
console.log(`Dealer login ${DEALER.email} (password as in seed.mjs) under ${DIST.name}.`);
