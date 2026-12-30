import { useEffect, useState } from "react";
import { watchFirms, watchVisits, type FieldFirm, type FieldVisit } from "@/services/fieldService";
import { useLoadingSignal } from "@/lib/screenLoading";
import type { LoadState } from "./useProducts";

/** Salespeople's field visits, live, newest first. */
export function useVisits(): LoadState<FieldVisit[]> {
  const [state, setState] = useState<LoadState<FieldVisit[]>>({ status: "loading" });
  useEffect(
    () =>
      watchVisits(
        (data) => setState({ status: "ready", data }),
        (e) => setState({ status: "error", message: e.message }),
      ),
    [],
  );
  useLoadingSignal(state.status === "loading");
  return state;
}

/** Firms found on visits, live. */
export function useFirms(): LoadState<FieldFirm[]> {
  const [state, setState] = useState<LoadState<FieldFirm[]>>({ status: "loading" });
  useEffect(
    () =>
      watchFirms(
        (data) => setState({ status: "ready", data }),
        (e) => setState({ status: "error", message: e.message }),
      ),
    [],
  );
  useLoadingSignal(state.status === "loading");
  return state;
}
