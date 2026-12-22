import { useEffect, useState } from "react";
import { watchOfficeAccounts, watchOfficeRoles, type OfficeAccount, type OfficeRoleRow } from "@/services/teamService";
import type { LoadState } from "./useProducts";
import { useLoadingSignal } from "@/lib/screenLoading";

/** Every role (Admin first), live. */
export function useOfficeRoles(): LoadState<OfficeRoleRow[]> {
  const [state, setState] = useState<LoadState<OfficeRoleRow[]>>({ status: "loading" });
  useEffect(
    () =>
      watchOfficeRoles(
        (data) => setState({ status: "ready", data }),
        (err) => setState({ status: "error", message: err.message }),
      ),
    [],
  );
  useLoadingSignal(state.status === "loading");
  return state;
}

/** Every office login, live (Admin only). */
export function useOfficeAccounts(): LoadState<OfficeAccount[]> {
  const [state, setState] = useState<LoadState<OfficeAccount[]>>({ status: "loading" });
  useEffect(
    () =>
      watchOfficeAccounts(
        (data) => setState({ status: "ready", data }),
        (err) => setState({ status: "error", message: err.message }),
      ),
    [],
  );
  useLoadingSignal(state.status === "loading");
  return state;
}
