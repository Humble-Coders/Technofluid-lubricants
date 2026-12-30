import { useEffect, useState } from "react";
import type { Unsubscribe } from "firebase/firestore";
import { watchDealers, watchDistributors, watchSalespeople, type Salesperson, type WebsiteDealer, type WebsiteDistributor } from "@/services/websiteAccountService";
import { useLoadingSignal } from "@/lib/screenLoading";
import type { LoadState } from "./useProducts";

function useWatch<T>(watch: (onChange: (rows: T[]) => void, onError: (e: Error) => void) => Unsubscribe): LoadState<T[]> {
  const [state, setState] = useState<LoadState<T[]>>({ status: "loading" });
  useEffect(
    () =>
      watch(
        (data) => setState({ status: "ready", data }),
        (err) => setState({ status: "error", message: err.message }),
      ),
    [watch],
  );
  useLoadingSignal(state.status === "loading");
  return state;
}

/** Every website distributor, live (Admin). */
export const useDistributors = (): LoadState<WebsiteDistributor[]> => useWatch(watchDistributors);
/** Every dealer, live (Admin). */
export const useDealers = (): LoadState<WebsiteDealer[]> => useWatch(watchDealers);
/** Every salesperson, live (Admin). */
export const useSalespeople = (): LoadState<Salesperson[]> => useWatch(watchSalespeople);
