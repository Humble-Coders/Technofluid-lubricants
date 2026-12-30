"use client";

import { useEffect, useState } from "react";

import { subscribeDealerOrders, type DealerOrderScope } from "@/lib/services/dealerOrderService";
import type { DealerOrder } from "@/types/dealerOrder";

type State = { key: string; rows: DealerOrder[]; error: string | null };

/** Dealer order lists for a dealer or a distributor, live. */
export function useDealerOrders(scope: DealerOrderScope | null) {
  const key = scope ? JSON.stringify(scope) : "";
  const [state, setState] = useState<State>({ key: "", rows: [], error: null });

  useEffect(() => {
    if (!key) return;
    return subscribeDealerOrders(
      JSON.parse(key) as DealerOrderScope,
      (rows) => setState({ key, rows, error: null }),
      (e) => setState({ key, rows: [], error: e.message }),
    );
  }, [key]);

  const current = key !== "" && state.key === key;
  return { dealerOrders: current ? state.rows : [], error: current ? state.error : null, isLoading: key !== "" && !current };
}
