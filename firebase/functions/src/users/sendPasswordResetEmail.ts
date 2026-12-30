import * as admin from "firebase-admin";
import {createHash} from "node:crypto";
import {logger} from "firebase-functions";
import {defineSecret} from "firebase-functions/params";
import {HttpsError} from "firebase-functions/v2/https";
import {onCall} from "../logging/log";

/**
 * "Forgot password?" on the website login (Sharnya, 30 Dec 2026). Input {email, continueUrl?}.
 * Anyone may call it (they are signed out). It makes a Firebase password-reset link and emails
 * it through Resend from Humble Solutions' address.
 *
 *  - Always answers {ok: true}, whether or not an account uses the email, so nobody can find
 *    out which emails have accounts.
 *  - Limits (Resend's free plan is 100 emails a day): 3 emails per address per day, 90 a day
 *    in all. Over a limit, nothing is sent and the answer is still {ok: true}.
 *  - The Resend key is a secret, set with: firebase functions:secrets:set RESEND_API_KEY
 *    On the local test server with no key, the link is written to the log instead of sent.
 */

const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const FROM = "Technofluid Lubricants <support@humblesolutions.in>";
const PER_EMAIL_PER_DAY = 3;
const ALL_PER_DAY = 90;
const LIMITS = "password_reset_limits";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
// Where to go after the new password is saved: the website's login page. Firebase itself only
// accepts addresses on the project's allowed list (else the plain link is sent; see resetLink).
const CONTINUE_RE = /^https?:\/\/[a-z0-9.-]{1,190}(:\d{2,5})?\/login$/;

const today = () => new Date().toISOString().slice(0, 10);
const hash = (email: string) => createHash("sha256").update(email).digest("hex").slice(0, 40);

/** Counts this request against the limits. False when a limit is reached (send nothing). */
async function withinLimits(email: string): Promise<boolean> {
  const db = admin.firestore();
  const day = today();
  const mine = db.doc(`${LIMITS}/${hash(email)}`);
  const all = db.doc(`${LIMITS}/_all`);
  return db.runTransaction(async (tx) => {
    const [m, a] = await Promise.all([tx.get(mine), tx.get(all)]);
    const mCount = m.get("day") === day ? Number(m.get("count") ?? 0) : 0;
    const aCount = a.get("day") === day ? Number(a.get("count") ?? 0) : 0;
    if (mCount >= PER_EMAIL_PER_DAY || aCount >= ALL_PER_DAY) return false;
    tx.set(mine, {day, count: mCount + 1, lastAt: new Date()});
    tx.set(all, {day, count: aCount + 1, lastAt: new Date()});
    return true;
  });
}

async function resetLink(email: string, continueUrl: string | null): Promise<string> {
  if (continueUrl) {
    try {
      return await admin.auth().generatePasswordResetLink(email, {url: continueUrl});
    } catch (e) {
      // The website's address isn't on Firebase's allowed list: send the plain link instead.
      if ((e as {code?: string}).code !== "auth/unauthorized-continue-uri" && (e as {code?: string}).code !== "auth/invalid-continue-uri") throw e;
    }
  }
  return admin.auth().generatePasswordResetLink(email);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"})[c] as string);

/**
 * support@humblesolutions.in only sends these emails (Sharnya, 30 Dec 2026): nobody reads it,
 * so replies go to Technofluid's own address and the email says so.
 */
const REPLY_TO = "info@technofluidlubricants.in";
const NO_REPLY = `Please don't reply to this email. For help, write to ${REPLY_TO} or WhatsApp +91 88148 85245.`;

function emailBody(name: string, link: string) {
  const hello = name ? `Hello ${name},` : "Hello,";
  const text = `${hello}\n\nWe got a request to reset your Technofluid Lubricants password. Open this link to choose a new one:\n\n${link}\n\nThe link works for 1 hour. If you didn't ask for this, you can ignore this email; your password stays the same.\n\nTechnofluid Lubricants\n\n${NO_REPLY}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1f2b;max-width:520px">
<p>${esc(hello)}</p>
<p>We got a request to reset your Technofluid Lubricants password. Press the button to choose a new one.</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#b8460f;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block;font-weight:bold">Choose a new password</a></p>
<p style="color:#5a6172;font-size:13px">The link works for 1 hour. If you didn't ask for this, you can ignore this email; your password stays the same.</p>
<p style="color:#5a6172;font-size:13px">Technofluid Lubricants</p>
<p style="color:#8a90a0;font-size:12px;border-top:1px solid #e5e7eb;padding-top:12px;margin-top:24px">${esc(NO_REPLY)}</p>
</div>`;
  return {text, html};
}

export const sendPasswordResetEmail = onCall({region: "us-central1", secrets: [RESEND_API_KEY]}, async (request) => {
  const data = (request.data ?? {}) as Record<string, unknown>;
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email) || email.length > 254) {
    throw new HttpsError("invalid-argument", "Enter a valid email address.", {code: "BAD_EMAIL"});
  }
  const continueUrl = typeof data.continueUrl === "string" && CONTINUE_RE.test(data.continueUrl) ? data.continueUrl : null;

  // Only real, switched-on logins get an email; the answer is the same either way.
  let user: admin.auth.UserRecord;
  try {
    user = await admin.auth().getUserByEmail(email);
  } catch {
    return {ok: true};
  }
  if (user.disabled) return {ok: true};
  if (!(await withinLimits(email))) {
    logger.warn("sendPasswordResetEmail: limit reached", {kind: "activity"});
    return {ok: true};
  }

  const link = await resetLink(email, continueUrl);
  const profile = await admin.firestore().doc(`users/${user.uid}`).get();
  const name = typeof profile.get("name") === "string" ? String(profile.get("name")).trim() : user.displayName ?? "";
  const {text, html} = emailBody(name, link);

  let key = "";
  try {
    key = RESEND_API_KEY.value();
  } catch {
    key = "";
  }
  if (!key) {
    if (process.env.FUNCTIONS_EMULATOR === "true") {
      logger.info(`sendPasswordResetEmail (test server, not sent) ${email}: ${link}`);
      return {ok: true};
    }
    logger.error("sendPasswordResetEmail: RESEND_API_KEY is not set");
    throw new HttpsError("failed-precondition", "Password reset emails aren't set up yet. Ask Technofluid to reset it for you.", {code: "NOT_SET_UP"});
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {"Authorization": `Bearer ${key}`, "Content-Type": "application/json"},
    body: JSON.stringify({from: FROM, to: [email], reply_to: REPLY_TO, subject: "Reset your Technofluid password", text, html}),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    logger.error("sendPasswordResetEmail: Resend refused", {status: res.status, detail});
    throw new HttpsError("unavailable", "The email couldn't be sent just now. Try again in a few minutes.", {code: "SEND_FAILED"});
  }
  return {ok: true};
});
