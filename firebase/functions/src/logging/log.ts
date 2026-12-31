import * as admin from "firebase-admin";
import {logger} from "firebase-functions/v2";
import {onDocumentWritten as baseOnDocumentWritten} from "firebase-functions/v2/firestore";
import {HttpsError, onCall as baseOnCall} from "firebase-functions/v2/https";
import {onSchedule as baseOnSchedule} from "firebase-functions/v2/scheduler";

/**
 * Backend logging for every Cloud Function (26 Dec 2026). Developers read it in Google
 * Cloud Logging (Logs Explorer, project techno-fluid); nothing here is shown in the apps.
 *
 * Every callable logs one line when it finishes: which function, who called (uid and
 * email), what was sent (passwords, keys and tokens hidden; long lists shortened), how
 * long it took and the result — or, when it fails, the error. Refusals (bad input, no
 * permission) are warnings; anything else is an error with its stack. Firestore triggers
 * and scheduled jobs log failures the same way.
 *
 * Search in Logs Explorer:  jsonPayload.fn="placeOrder"   jsonPayload.uid="…"
 *                           severity>=WARNING             jsonPayload.kind="activity"
 */

const HIDDEN = /pass(word)?|secret|token|api[-_]?key|^key$|authorization|otp|private/i;
const MAX_STRING = 300;
const MAX_ITEMS = 10;
const MAX_DEPTH = 4;

/** A safe, short copy of a value for a log line: secrets hidden, big things shortened. */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (${value.length} chars)` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && value !== null && "toDate" in value && typeof (value as {toDate: unknown}).toDate === "function") {
    try {
      return (value as {toDate: () => Date}).toDate().toISOString();
    } catch {
      return "[time]";
    }
  }
  if (depth >= MAX_DEPTH) return Array.isArray(value) ? `[${value.length} items]` : "[…]";
  if (Array.isArray(value)) {
    const head = value.slice(0, MAX_ITEMS).map((v) => redact(v, depth + 1));
    return value.length > MAX_ITEMS ? [...head, `… ${value.length - MAX_ITEMS} more (${value.length} in all)`] : head;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = HIDDEN.test(k) ? "[hidden]" : redact(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/** The function's own name, as Cloud Functions (and the emulator) report it. */
const fnName = () => process.env.FUNCTION_TARGET || process.env.K_SERVICE || "unknown";

/** Error codes that mean "the request was refused" rather than "something broke". */
const REFUSALS = new Set(["invalid-argument", "failed-precondition", "permission-denied", "unauthenticated", "not-found", "already-exists", "out-of-range", "resource-exhausted", "aborted"]);

function errorInfo(e: unknown): Record<string, unknown> {
  if (e instanceof HttpsError) return {code: e.code, message: e.message, details: redact(e.details)};
  if (e instanceof Error) return {code: "internal", message: e.message, name: e.name, stack: e.stack};
  return {code: "internal", message: String(e)};
}

type AnyOnCall = (...args: unknown[]) => unknown;

/**
 * A server crash (not a refusal) is also kept in Firestore `serverErrors` for 30 days, so the
 * hourly errorDigest can email it (31 Dec 2026). Never throws: logging must not break a call.
 */
export async function recordServerError(fn: string, kind: string, e: unknown): Promise<void> {
  try {
    const info = errorInfo(e);
    await admin.firestore().collection("serverErrors").add({
      fn,
      kind,
      message: String(info.message ?? "").slice(0, 1000),
      stack: typeof info.stack === "string" ? info.stack.slice(0, 4000) : null,
      at: new Date(),
      expireAt: new Date(Date.now() + 30 * 86_400_000),
    });
  } catch (err) {
    logger.warn("Couldn't keep the server error for the digest", {error: String(err)});
  }
}

/**
 * `onCall` with logging: a drop-in for firebase-functions' own (same options, same
 * handler). Every function file imports it from here instead.
 */
export const onCall: typeof baseOnCall = ((optsOrHandler: unknown, maybeHandler?: unknown) => {
  const handler = (typeof optsOrHandler === "function" ? optsOrHandler : maybeHandler) as AnyOnCall;
  const wrapped = async (request: {auth?: {uid: string; token?: Record<string, unknown>}; data?: unknown}, response?: unknown) => {
    const started = Date.now();
    const who = {fn: fnName(), uid: request.auth?.uid ?? null, email: (request.auth?.token?.email as string | undefined) ?? null};
    try {
      const result = await handler(request, response);
      logger.info(`${who.fn} ok`, {kind: "activity", ...who, ms: Date.now() - started, input: redact(request.data), result: redact(result)});
      return result;
    } catch (e) {
      const info = errorInfo(e);
      const entry = {kind: "activity", ...who, ms: Date.now() - started, input: redact(request.data), error: info};
      if (REFUSALS.has(String(info.code))) logger.warn(`${who.fn} refused: ${String(info.message)}`, entry);
      else {
        logger.error(`${who.fn} failed: ${String(info.message)}`, entry);
        await recordServerError(who.fn, "call", e);
      }
      throw e;
    }
  };
  return (typeof optsOrHandler === "function" ? (baseOnCall as AnyOnCall)(wrapped) : (baseOnCall as AnyOnCall)(optsOrHandler, wrapped)) as ReturnType<typeof baseOnCall>;
}) as typeof baseOnCall;

/** `onDocumentWritten` with logging: what changed, how long it took, and any failure. */
export const onDocumentWritten: typeof baseOnDocumentWritten = ((opts: unknown, handler: AnyOnCall) => {
  const wrapped = async (event: {params?: unknown; data?: {before?: {exists?: boolean}; after?: {exists?: boolean}}; id?: string}) => {
    const started = Date.now();
    const change = event.data?.before?.exists ? (event.data?.after?.exists ? "update" : "delete") : "create";
    const base = {kind: "trigger", fn: fnName(), eventId: event.id ?? null, params: redact(event.params), change};
    try {
      const result = await handler(event);
      logger.info(`${base.fn} ${change}`, {...base, ms: Date.now() - started});
      return result;
    } catch (e) {
      logger.error(`${base.fn} failed: ${e instanceof Error ? e.message : String(e)}`, {...base, ms: Date.now() - started, error: errorInfo(e)});
      await recordServerError(base.fn, "trigger", e);
      throw e;
    }
  };
  return (baseOnDocumentWritten as AnyOnCall)(opts, wrapped) as ReturnType<typeof baseOnDocumentWritten>;
}) as typeof baseOnDocumentWritten;

/** `onSchedule` with logging: each run, how long it took, and any failure. */
export const onSchedule: typeof baseOnSchedule = ((opts: unknown, handler: AnyOnCall) => {
  const wrapped = async (event: unknown) => {
    const started = Date.now();
    const base = {kind: "schedule", fn: fnName()};
    try {
      await handler(event);
      logger.info(`${base.fn} ran`, {...base, ms: Date.now() - started});
    } catch (e) {
      logger.error(`${base.fn} failed: ${e instanceof Error ? e.message : String(e)}`, {...base, ms: Date.now() - started, error: errorInfo(e)});
      await recordServerError(base.fn, "schedule", e);
      throw e;
    }
  };
  return (baseOnSchedule as AnyOnCall)(opts, wrapped) as ReturnType<typeof baseOnSchedule>;
}) as typeof baseOnSchedule;

export {logger};
