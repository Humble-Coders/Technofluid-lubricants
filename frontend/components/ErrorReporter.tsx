"use client";

import { useEffect } from "react";

import { logError } from "@/lib/log";

/** Reports errors nothing else caught (a crashed script, a failed promise). Renders nothing. */
export function ErrorReporter() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => logError("Uncaught error", e.error ?? e.message);
    const onRejection = (e: PromiseRejectionEvent) => logError("Unhandled promise rejection", e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
