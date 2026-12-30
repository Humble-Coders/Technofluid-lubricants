"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";

import { logError } from "@/lib/log";

/** A page crashed: tell the user plainly, offer a retry, and report it for developers. */
export default function Error({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  useEffect(() => {
    logError("Page crashed", error, { digest: error.digest });
  }, [error]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">
      <h2 className="text-lg font-semibold text-textPrimary">Something went wrong</h2>
      <p className="max-w-md text-sm text-textSecondary">This page couldn&apos;t load. Please try again; if it keeps happening, tell us what you were doing.</p>
      <button type="button" onClick={() => unstable_retry()} className="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white">
        Try again
      </button>
    </div>
  );
}
