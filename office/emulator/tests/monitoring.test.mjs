/**
 * Error emails (31 Dec 2026): errorDigest learns existing errors silently, emails new server
 * crashes at once, sends one daily summary of new errors only, and never repeats known ones.
 * logClientError saves signed-out website errors, with limits.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { adminDb, closeClients, PROJECT, signedOut } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const fnRequire = createRequire(path.join(path.resolve(here, "../../../firebase/functions"), "package.json"));
const { runErrorDigest } = fnRequire("./lib/monitoring/errorDigest.js");
const fnApp = fnRequire("firebase-admin/app").initializeApp({ projectId: PROJECT }, `fn-mon-${process.pid}`);
const libDb = fnRequire("firebase-admin/firestore").getFirestore(fnApp);

const wipe = async () => {
  for (const c of ["clientLogs", "serverErrors", "errorSignatures", "client_log_limits"]) {
    const s = await adminDb.collection(c).get();
    await Promise.all(s.docs.map((d) => d.ref.delete()));
  }
  await adminDb.doc("monitoring/errorDigest").delete();
};
const appError = (message, at) => adminDb.collection("clientLogs").add({ uid: "u1", app: "office", level: "error", message, context: "Sales", page: "/sales", at, expireAt: new Date(Date.now() + 86_400_000) });
const serverError = (fn, message, at) => adminDb.collection("serverErrors").add({ fn, kind: "call", message, stack: null, at, expireAt: new Date(Date.now() + 86_400_000) });
// 31 Dec 2026, 10:00 India time = 04:30 UTC.
const T = (minutes) => new Date(Date.UTC(2026, 11, 31, 4, 30) + minutes * 60_000);

before(wipe);
after(async () => {
  await wipe();
  await closeClients();
});

describe("errorDigest (31 Dec 2026)", () => {
  const sent = [];
  const send = async (m) => void sent.push(m);

  test("first run learns what exists and emails nothing", async () => {
    await appError("Old problem 12", T(-120));
    const r = await runErrorDigest(libDb, T(0), send);
    assert.equal(r.seen, 1);
    assert.equal(sent.length, 0);
  });

  test("a new server crash emails at once; a known app error doesn't", async () => {
    await appError("Old problem 99", T(10)); // same as before once numbers are ignored
    await serverError("createSale", "Cannot read properties of undefined", T(11));
    const r = await runErrorDigest(libDb, T(20), send);
    assert.equal(r.alerted, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /critical/i);
    assert.deepEqual(sent[0].to, ["sharnya@humblesolutions.in"]);
  });

  test("the daily email lists only new app errors, once", async () => {
    sent.length = 0;
    await appError("Brand new problem", T(30));
    await runErrorDigest(libDb, T(40), send);
    assert.equal(sent.length, 1, "one daily summary");
    assert.match(sent[0].subject, /1 new/);
    assert.match(sent[0].text, /Brand new problem/);
    assert.doesNotMatch(sent[0].text, /Old problem/);
    await appError("Brand new problem", T(50));
    await runErrorDigest(libDb, T(60), send);
    assert.equal(sent.length, 1, "nothing new: no second email the same day");
  });
});

describe("logClientError (31 Dec 2026)", () => {
  test("a signed-out visitor's error is saved with no user; empty reports are ignored", async () => {
    const anon = signedOut();
    assert.deepEqual(await anon.call("logClientError", { message: "Contact form broke", context: "contact", page: "/contact" }), { ok: true });
    assert.deepEqual(await anon.call("logClientError", { message: "" }), { ok: true });
    const logs = (await adminDb.collection("clientLogs").where("context", "==", "contact").get()).docs.map((d) => d.data());
    assert.equal(logs.length, 1);
    assert.equal(logs[0].uid, null);
    assert.equal(logs[0].app, "website");
    assert.equal(logs[0].level, "error");
  });
});
