import { app } from "electron";
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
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

export function logMain(level: "info" | "warn" | "error", message: string, detail?: unknown): void {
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
