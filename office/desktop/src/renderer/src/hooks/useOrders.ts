import { useEffect, useState } from "react";
import { watchOrder, watchOrders, type WebsiteOrder } from "@/services/orderService";
import { watchShipment, watchShipments, type Shipment } from "@/services/shipmentService";
import { watchMakeRequests, watchPointBalances, type MakeRequest, type PointBalance } from "@/services/makeRequestService";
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

/** One dispatch record (30 Dec 2026), live; null id = none. */
export function useShipment(id: string | null): LoadState<Shipment | null> {
  const [state, setState] = useState<LoadState<Shipment | null>>({ status: "loading" });
  useEffect(() => {
    if (!id) return;
    return watchShipment(
      id,
      (data) => setState({ status: "ready", data }),
      (err) => setState({ status: "error", message: err.message }),
    );
  }, [id]);
  return state;
}

/** The latest dispatch records, live (optionally one distributor's). */
export function useShipments(enabled = true, distributorId?: string): LoadState<Shipment[]> {
  const [state, setState] = useState<LoadState<Shipment[]>>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    return watchShipments(
      (data) => setState({ status: "ready", data }),
      (err) => setState({ status: "error", message: err.message }),
      distributorId,
    );
  }, [enabled, distributorId]);
  return state;
}

/** Open production requests (what the factory has to make), live. */
export function useMakeRequests(enabled = true): LoadState<MakeRequest[]> {
  const [state, setState] = useState<LoadState<MakeRequest[]>>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    return watchMakeRequests(
      (data) => setState({ status: "ready", data }),
      (err) => setState({ status: "error", message: err.message }),
    );
  }, [enabled]);
  return state;
}

/** Every distributor's points, live (empty when they can't be read). */
export function usePointBalances(): Map<string, PointBalance> {
  const [rows, setRows] = useState<Map<string, PointBalance>>(new Map());
  useEffect(() => watchPointBalances(setRows, () => setRows(new Map())), []);
  return rows;
}
