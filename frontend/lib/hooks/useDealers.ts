"use client";

import { useEffect, useState } from "react";

import { subscribeDealers, type DealerScope } from "@/lib/services/dealerService";
import type { Dealer } from "@/types/dealer";

/** Dealers in a scope (live); null scope = not known yet (e.g. still signing in). */
export function useDealers(scope: DealerScope | null) {
  const [dealers, setDealers] = useState<Dealer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const key = scope ? JSON.stringify(scope) : null;

  useEffect(() => {
    if (!key) return;
    return subscribeDealers(
      JSON.parse(key) as DealerScope,
      (list) => {
        setDealers(list);
        setError(null);
        setLoadedKey(key);
      },
      (e) => {
        setError(e.message);
        setLoadedKey(key);
      },
    );
  }, [key]);

  return { dealers: loadedKey === key ? dealers : [], error: loadedKey === key ? error : null, isLoading: key !== null && loadedKey !== key };
}
