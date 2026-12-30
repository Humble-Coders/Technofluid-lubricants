import { Factory, PackageCheck, ShoppingBag, Truck } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ORDER_STATUSES, ORDER_STATUS_INFO, URGENCY_INFO, compareOrders, formatINR, isClosedOrder, type OrderStatus } from "@technofluid/core";
import { Badge, Button, EmptyState, ErrorState, FilterSelect, LoadingState, Page, PageHeader, SearchInput, Segmented, Table, TableFooter, Td, Th, Tr } from "@/components/ui";
import { ListButtons } from "@/components/ListButtons";
import { useMakeRequests, useOrders, useShipments } from "@/hooks/useOrders";
import { useStaff } from "@/features/auth/session";
import { DispatchTab } from "./DispatchTab";
import { readyToSend, waitingLines } from "./flowData";
import { ProductionTab } from "./ProductionTab";
import { SetAsideTab } from "./SetAsideTab";
import { ORDERS_SHOWN, type WebsiteOrder } from "@/services/orderService";
import { OrderPanel } from "./OrderPanel";
import { StepBar } from "./OrderSteps";
import { orderDate, orderItemsText, orderNo, placedByText } from "./orderText";
import { shownStatus, useOrderAccess } from "./orderAccess";
import { READINESS_INFO, useReadiness } from "./useReadiness";

type Tab = "orders" | "make" | "aside" | "dispatch";
type View = "open" | "very_urgent" | "ready" | "all";

const VIEWS: Record<View, (o: WebsiteOrder) => boolean> = {
  open: (o) => !isClosedOrder(o.status),
  // Urgency matters until everything has gone.
  very_urgent: (o) => !isClosedOrder(o.status) && o.status !== "dispatched" && o.urgency === "very_urgent",
  // Packs ready and not sent yet (a whole order or part of one).
  ready: (o) => !isClosedOrder(o.status) && (o.status === "ready_to_dispatch" || o.lines.some((l) => l.readyPacks > l.sentPacks)),
  all: () => true,
};

/**
 * Orders & production (Sharnya, 29 Dec 2026): the website orders and the factory's work in one
 * place. "Orders" — every order, open ones first, most urgent first, then oldest. "To make" —
 * products the accepted orders need against live stock, short ones first. Stock & Production
 * sees products only (no distributors, no money) and moves orders through the factory steps.
 */
export function OrdersScreen() {
  const orders = useOrders();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { office, showMoney, canEditStock: canLog } = useOrderAccess();
  const { access } = useStaff();
  const canChange = access.isAdmin || access.rights.has("ordersChange");
  // The factory sees only Production (product totals), never orders (30 Dec 2026).
  const asked = params.get("tab");
  const tab: Tab = !office ? "make" : asked === "make" || asked === "aside" || asked === "dispatch" ? asked : "orders";
  const requests = useMakeRequests();
  const shipments = useShipments(office);
  const [view, setView] = useState<View>("open");
  const [status, setStatus] = useState<"all" | OrderStatus>("all");
  const [search, setSearch] = useState("");
  const selectedId = params.get("order");

  const rows = useMemo(() => (orders.status === "ready" ? orders.data : []), [orders]);
  const readiness = useReadiness(rows);
  const sorted = useMemo(
    () => [...rows].sort((a, b) => compareOrders({ ...a, placedAtMs: a.placedAt?.getTime() ?? 0 }, { ...b, placedAtMs: b.placedAt?.getTime() ?? 0 })),
    [rows],
  );
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return sorted.filter((o) => {
      if (!VIEWS[view](o)) return false;
      if (status !== "all" && shownStatus(o, readiness) !== status) return false;
      const who = office ? `${o.distributorName} ${o.placedBy?.name ?? ""} ${o.fromDealerLists.map((d) => d.dealerName).join(" ")}` : "";
      const text = `${o.id} ${who} ${orderItemsText(o)}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [sorted, view, status, search, readiness, office]);

  const setParam = (key: string, value: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const count = (v: View) => rows.filter(VIEWS[v]).length;
  const selected = selectedId ? rows.find((o) => o.id === selectedId) ?? null : null;
  const toMakeCount = new Set((requests.status === "ready" ? requests.data : []).map((r) => r.productKey)).size;
  const asideCount = new Set(waitingLines(rows).filter((l) => (readiness.free.get(l.productKey) ?? 0) >= l.packQtyMilli).map((l) => l.productKey)).size;
  const sendCount = new Set(readyToSend(rows).map((r) => r.order.distributorId)).size;

  return (
    <Page>
      <PageHeader
        title="Orders & production"
        subtitle={office ? "Website orders, production, setting stock aside and dispatch" : "What to make, most urgent first"}
        actions={
          tab === "make" && canLog ? (
            <Button icon={<Factory />} onClick={() => navigate("/stock?tab=journal")}>
              Log production
            </Button>
          ) : null
        }
      />

      <ListButtons<Tab>
        label="Orders and production"
        value={tab}
        onChange={(t) => setParam("tab", t === "orders" ? null : t)}
        options={[
          ...(office ? [{ key: "orders" as Tab, label: "Orders", icon: <ShoppingBag />, detail: `${count("open")} open, ${count("all")} in all`, alert: { count: count("very_urgent"), label: "very urgent" } }] : []),
          { key: "make" as Tab, label: "Production", icon: <Factory />, detail: `${toMakeCount} product${toMakeCount === 1 ? "" : "s"} sent` },
          ...(office && canChange
            ? [
                { key: "aside" as Tab, label: "Set aside", icon: <PackageCheck />, detail: asideCount ? `${asideCount} product${asideCount === 1 ? "" : "s"} in stock for orders` : "Nothing in stock for orders" },
                { key: "dispatch" as Tab, label: "Dispatch", icon: <Truck />, detail: sendCount ? `${sendCount} distributor${sendCount === 1 ? "" : "s"} to send to` : "Nothing to send" },
              ]
            : []),
        ]}
      />

      {orders.status === "loading" ? (
        <LoadingState />
      ) : orders.status === "error" ? (
        <ErrorState>{orders.message}</ErrorState>
      ) : tab === "make" ? (
        <ProductionTab orders={rows} readiness={readiness} requests={requests} canSend={office && canChange} />
      ) : tab === "aside" ? (
        <SetAsideTab orders={rows} readiness={readiness} />
      ) : tab === "dispatch" ? (
        <DispatchTab orders={rows} shipments={shipments} canInvoice={canChange && (access.isAdmin || access.rights.has("sales"))} />
      ) : (
        <>
          <div className="mt-6 mb-4 flex flex-wrap items-center gap-3">
            <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder={office ? "Distributor, product or order no." : "Product or order no."} aria-label="Search orders" />
            <Segmented<View>
              value={view}
              onChange={setView}
              options={[
                ["open", `Open (${count("open")})`],
                ["very_urgent", `Very urgent (${count("very_urgent")})`],
                ["ready", `Ready to send (${count("ready")})`],
                ["all", `All (${count("all")})`],
              ]}
            />
            <FilterSelect
              label="Status"
              value={status}
              onChange={(v) => setStatus(v as "all" | OrderStatus)}
              options={[["all", "Any"], ...ORDER_STATUSES.map((x): [string, string] => [x, ORDER_STATUS_INFO[x].label])]}
            />
          </div>

          {shown.length === 0 ? (
            <EmptyState icon={<ShoppingBag />} title={rows.length ? "No order matches" : "No website orders yet"}>
              {rows.length ? "Try other words, another status, or All orders." : "Orders placed on the website show up here as soon as they're placed."}
            </EmptyState>
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Order</Th>
                    <Th>Placed</Th>
                    {office ? <Th>Distributor</Th> : null}
                    <Th>Products</Th>
                    <Th>Needed</Th>
                    <Th>Stock</Th>
                    {showMoney ? <Th align="right">Amount</Th> : null}
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((o) => {
                    const closed = isClosedOrder(o.status);
                    const ready = readiness.byOrder.get(o.id);
                    const st = shownStatus(o, readiness);
                    return (
                      <Tr key={o.id} onOpen={() => setParam("order", o.id)} selected={o.id === selectedId}>
                        <Td muted={closed} className="num font-medium whitespace-nowrap">
                          {orderNo(o)}
                        </Td>
                        <Td muted={closed} className="num whitespace-nowrap">
                          {orderDate(o.placedAt)}
                        </Td>
                        {office ? (
                          <Td muted={closed}>
                            <span className="block font-medium">{o.distributorName}</span>
                            <span className="block text-caption text-ink-subtle">{placedByText(o)}</span>
                          </Td>
                        ) : null}
                        <Td muted={closed} className="max-w-72">
                          <span className="line-clamp-2">{orderItemsText(o)}</span>
                        </Td>
                        <Td>{closed || o.status === "dispatched" ? null : <Badge tone={URGENCY_INFO[o.urgency].tone}>{URGENCY_INFO[o.urgency].label}</Badge>}</Td>
                        <Td>{ready && readiness.known ? <Badge tone={READINESS_INFO[ready].tone}>{READINESS_INFO[ready].label}</Badge> : null}</Td>
                        {showMoney ? (
                          <Td muted={closed} num>
                            {formatINR(o.totalPaise)}
                          </Td>
                        ) : null}
                        <Td>
                          {o.deletedBy ? (
                            <Badge tone="neutral" title={`Deleted by ${o.deletedBy} before it was accepted`}>
                              Deleted
                            </Badge>
                          ) : (
                            <>
                              <Badge tone={ORDER_STATUS_INFO[st].tone}>{ORDER_STATUS_INFO[st].label}</Badge>
                              <StepBar order={o} />
                            </>
                          )}
                        </Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
              <TableFooter shown={shown.length} total={rows.length} noun={rows.length === 1 ? "order" : "orders"}>
                {rows.length >= ORDERS_SHOWN ? `Showing the newest ${ORDERS_SHOWN}.` : null}
              </TableFooter>
            </>
          )}
        </>
      )}

      {selected ? <OrderPanel key={selected.id} order={selected} readiness={readiness} onClose={() => setParam("order", null)} /> : null}
    </Page>
  );
}
