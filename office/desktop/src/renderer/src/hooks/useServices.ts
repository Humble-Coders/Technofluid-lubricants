import { useEffect, useState } from "react";
import { watchServices, type ServiceRow } from "@/services/serviceService";
import type { LoadState } from "./useProducts";

/** Live list of services (for invoices). */
export function useServices(): LoadState<ServiceRow[]> {
  const [state, setState] = useState<LoadState<ServiceRow[]>>({ status: "loading" });
  useEffect(
    () =>
      watchServices(
        (data) => setState({ status: "ready", data }),
        (err) => setState({ status: "error", message: err.message }),
      ),
    [],
  );
  return state;
}
