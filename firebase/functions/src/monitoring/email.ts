import {defineSecret} from "firebase-functions/params";

/** Resend (emails from humblesolutions.in). The key is a secret: firebase functions:secrets:set RESEND_API_KEY */
export const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
export const FROM = "Technofluid Lubricants <support@humblesolutions.in>";

/** Sends one email; throws with Resend's answer if it refuses. */
export async function sendEmail(p: {to: string[]; subject: string; text: string; html: string; replyTo?: string}): Promise<void> {
  const key = RESEND_API_KEY.value();
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {"Authorization": `Bearer ${key}`, "Content-Type": "application/json"},
    body: JSON.stringify({from: FROM, to: p.to, subject: p.subject, text: p.text, html: p.html, ...(p.replyTo ? {reply_to: p.replyTo} : {})}),
  });
  if (!res.ok) throw new Error(`Resend refused (${res.status}): ${(await res.text()).slice(0, 300)}`);
}
