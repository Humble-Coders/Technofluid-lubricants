import { useEffect, useState } from "react";
import { watchPendingOrders, type WebsiteOrder } from "@/services/orderService";
import { watchPendingAccounts, type WebsiteDealer, type WebsiteDistributor } from "@/services/websiteAccountService";
import type { LoadState } from "./useProducts";

/** Distributors and dealers waiting for an Admin's approval, live. Pass false to skip. */
export function usePendingAccounts(enabled: boolean): LoadState<{ distributors: WebsiteDistributor[]; dealers: WebsiteDealer[] }> {
  const [state, setState] = useState<LoadState<{ distributors: WebsiteDistributor[]; dealers: WebsiteDealer[] }>>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    return watchPendingAccounts(
      (data) => setState({ status: "ready", data }),
      (e) => setState({ status: "error", message: e.message }),
    );
  }, [enabled]);
  return state;
}

/** Website orders waiting to be accepted, oldest first, live. Pass false to skip. */
export function usePendingOrders(enabled: boolean): LoadState<WebsiteOrder[]> {
  const [state, setState] = useState<LoadState<WebsiteOrder[]>>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    return watchPendingOrders(
      (data) => setState({ status: "ready", data }),
      (e) => setState({ status: "error", message: e.message }),
    );
  }, [enabled]);
  return state;
}
