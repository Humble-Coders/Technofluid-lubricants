import { app } from "electron";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";

/**
 * The desktop app's own log file (26 Dec 2026), for problems in the app's background
 * process that the screens never see: crashes, a window that died, start-up details.
 * Kept on the computer at the app's logs folder (Windows: %APPDATA%\<app>\logs\main.log),
 * up to about 2 MB, with one older file kept. Not shown in the app.
 */
const MAX_BYTES = 2 * 1024 * 1024;

function file(): string {
  const dir = app.getPath("logs");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return join(dir, "main.log");
}

/**
 * Crashes waiting to be sent (31 Dec 2026): the screens collect them after the next sign-in
 * (takePendingCrashes) and send them to clientLogs with the other app errors. At most 20.
 */
const pendingFile = () => join(app.getPath("logs"), "pending-crashes.json");
type PendingCrash = { at: string; message: string; detail: string };

function rememberCrash(message: string, detail: string): void {
  try {
    const f = pendingFile();
    const list: PendingCrash[] = existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as PendingCrash[]) : [];
    list.push({ at: new Date().toISOString(), message: message.slice(0, 500), detail: detail.slice(0, 3000) });
    writeFileSync(f, JSON.stringify(list.slice(-20)));
  } catch {
    /* never stop the app */
  }
}

/** The crashes not sent yet; the list is emptied once read. */
export function takePendingCrashes(): PendingCrash[] {
  try {
    const f = pendingFile();
    if (!existsSync(f)) return [];
    const list = JSON.parse(readFileSync(f, "utf8")) as PendingCrash[];
    writeFileSync(f, "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function logMain(level: "info" | "warn" | "error", message: string, detail?: unknown): void {
  if (level === "error") rememberCrash(message, detail instanceof Error ? (detail.stack ?? detail.message) : detail !== undefined ? JSON.stringify(detail) : "");
  try {
    const f = file();
    if (existsSync(f) && statSync(f).size > MAX_BYTES) renameSync(f, `${f}.old`);
    const extra = detail instanceof Error ? ` ${detail.stack ?? detail.message}` : detail !== undefined ? ` ${JSON.stringify(detail)}` : "";
    appendFileSync(f, `${new Date().toISOString()} ${level.toUpperCase()} ${message}${extra}\n`);
  } catch {
    /* a log that can't be written must never stop the app */
  }
}

/** Start-up line plus reporting of crashes in the background process and its windows. */
export function installMainLogging(): void {
  logMain("info", `start v${app.getVersion()} on ${os.platform()} ${os.release()} (${os.arch()}), electron ${process.versions.electron}`);
  process.on("uncaughtException", (e) => logMain("error", "uncaught exception", e));
  process.on("unhandledRejection", (e) => logMain("error", "unhandled rejection", e));
  app.on("render-process-gone", (_e, _wc, details) => logMain("error", "window process gone", details));
  app.on("child-process-gone", (_e, details) => logMain("error", "helper process gone", details));
}
