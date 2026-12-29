import { useEffect, useState } from "react";
import { watchOrder, watchOrders, type WebsiteOrder } from "@/services/orderService";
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

/** One order, live. Pass null to skip. */
export function useOrder(orderId: string | null): LoadState<WebsiteOrder | null> {
  const [state, setState] = useState<LoadState<WebsiteOrder | null>>({ status: "loading" });
  useEffect(() => {
    if (!orderId) return;
    return watchOrder(
      orderId,
      (data) => setState({ status: "ready", data }),
      (err) => setState({ status: "error", message: err.message }),
    );
  }, [orderId]);
  return state;
}
