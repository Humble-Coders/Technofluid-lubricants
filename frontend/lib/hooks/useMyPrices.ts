"use client";

import { useCallback, useEffect, useState } from "react";

import { getMyPrices, type MyPrices } from "@/lib/api/prices";

/**
 * The logged-in person's price list, loaded once (with a way to reload it). `distributorId`:
 * a salesperson's, for the distributor they're ordering for (marks what can be ordered).
 * `enabled: false` waits (nothing is loaded).
 */
export function useMyPrices(distributorId?: string, enabled = true) {
  const [data, setData] = useState<MyPrices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    getMyPrices(distributorId)
      .then((d) => live && (setData(d), setError(null)))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : "Couldn't load prices."));
    return () => {
      live = false;
    };
  }, [attempt, distributorId, enabled]);

  const reload = useCallback(() => {
    setData(null);
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  return { data, error, isLoading: !data && !error, reload };
}
