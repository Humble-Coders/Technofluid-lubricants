import { useEffect, useState } from "react";
import { watchOrders, type WebsiteOrder } from "@/services/orderService";
import type { LoadState } from "./useProducts";
import { useLoadingSignal } from "@/lib/screenLoading";

/** The newest website orders, live. Pass false to skip (no right to see them). */
export function useOrders(enabled = true): LoadState<WebsiteOrder[]> {
  const [state, setState] = useState<LoadState<WebsiteOrder[]>>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    return watchOrders(
      (data) => setState({ status: "ready", data }),
      (err) => setState({ status: "error", message: err.message }),
    );
  }, [enabled]);
  useLoadingSignal(state.status === "loading" && enabled);
  return state;
}
