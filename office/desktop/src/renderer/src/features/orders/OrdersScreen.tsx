import { Factory, ShoppingBag } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ORDER_STATUSES, ORDER_STATUS_INFO, URGENCY_INFO, compareOrders, formatINR, formatQuantity, isClosedOrder, type BaseUnit, type OrderStatus } from "@technofluid/core";
import { Badge, Button, EmptyState, ErrorState, FilterSelect, LoadingState, Page, PageHeader, SearchInput, StatTile, StatTiles, Table, TableFooter, Tabs, Td, Th, Tr } from "@/components/ui";
import { useOrders } from "@/hooks/useOrders";
import { ORDERS_SHOWN, type WebsiteOrder } from "@/services/orderService";
import { OrderPanel } from "./OrderPanel";
import { orderDate, orderItemsText, orderNo, placedByText } from "./orderText";
import { shownStatus, useOrderAccess } from "./orderAccess";
import { READINESS_INFO, useReadiness, type OrderReadiness } from "./useReadiness";

type Tab = "orders" | "make";
type View = "open" | "very_urgent" | "ready" | "all";

const VIEWS: Record<View, (o: WebsiteOrder) => boolean> = {
  open: (o) => !isClosedOrder(o.status),
  very_urgent: (o) => !isClosedOrder(o.status) && o.urgency === "very_urgent",
  ready: (o) => o.status === "ready_to_dispatch",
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
  const tab: Tab = params.get("tab") === "make" ? "make" : "orders";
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
  const loading = orders.status === "loading";
  const selected = selectedId ? rows.find((o) => o.id === selectedId) ?? null : null;
  const waitingCount = readiness.demand.filter((d) => d.shortMilli > 0).length;

  return (
    <Page>
      <PageHeader
        title="Orders & production"
        subtitle={office ? "Website orders from distributors and salespeople, and what the factory needs to make" : "What the orders need, and what to make first"}
        actions={
          tab === "make" && canLog ? (
            <Button icon={<Factory />} onClick={() => navigate("/stock?tab=journal")}>
              Log production
            </Button>
          ) : null
        }
        toolbar={
          tab === "orders" ? (
            <>
              <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder={office ? "Distributor, product or order no." : "Product or order no."} aria-label="Search orders" />
              <FilterSelect
                label="Status"
                value={status}
                onChange={(v) => setStatus(v as "all" | OrderStatus)}
                options={[["all", "Any status"], ...ORDER_STATUSES.map((s): [string, string] => [s, ORDER_STATUS_INFO[s].label])]}
              />
            </>
          ) : null
        }
      />

      <Tabs
        className="mb-6"
        value={tab}
        onChange={(t) => setParam("tab", t === "make" ? "make" : null)}
        options={[
          ["orders", "Orders", count("open") || undefined],
          ["make", "To make", waitingCount || undefined],
        ]}
      />

      {orders.status === "loading" ? (
        <LoadingState />
      ) : orders.status === "error" ? (
        <ErrorState>{orders.message}</ErrorState>
      ) : tab === "make" ? (
        <ToMake readiness={readiness} orders={rows} />
      ) : (
        <>
          <StatTiles>
            <StatTile label="Open orders" value={count("open").toLocaleString("en-IN")} loading={loading} active={view === "open"} onClick={() => setView("open")} />
            <StatTile label="Very urgent" value={count("very_urgent").toLocaleString("en-IN")} loading={loading} tone={count("very_urgent") > 0 ? "danger" : undefined} active={view === "very_urgent"} onClick={() => setView("very_urgent")} />
            <StatTile label="Ready to dispatch" value={count("ready").toLocaleString("en-IN")} loading={loading} active={view === "ready"} onClick={() => setView("ready")} />
            <StatTile label="All orders" value={count("all").toLocaleString("en-IN")} loading={loading} active={view === "all"} onClick={() => setView("all")} />
          </StatTiles>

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
                        <Td>{closed ? null : <Badge tone={URGENCY_INFO[o.urgency].tone}>{URGENCY_INFO[o.urgency].label}</Badge>}</Td>
                        <Td>{ready && readiness.known ? <Badge tone={READINESS_INFO[ready].tone}>{READINESS_INFO[ready].label}</Badge> : null}</Td>
                        {showMoney ? (
                          <Td muted={closed} num>
                            {formatINR(o.totalPaise)}
                          </Td>
                        ) : null}
                        <Td>
                          <Badge tone={ORDER_STATUS_INFO[st].tone}>{ORDER_STATUS_INFO[st].label}</Badge>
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

/** Products the accepted, undispatched orders need, against live stock: short ones first. */
function ToMake({ readiness, orders }: { readiness: OrderReadiness; orders: WebsiteOrder[] }) {
  if (!readiness.known) return <LoadingState label="Checking stock…" />;
  const working = orders.filter((o) => readiness.byOrder.has(o.id));
  const waiting = working.filter((o) => readiness.byOrder.get(o.id) !== "ready").length;
  const short = readiness.demand.filter((d) => d.shortMilli > 0);
  const notAccepted = orders.filter((o) => o.status === "pending").length;

  return (
    <>
      <StatTiles>
        <StatTile label="Products to make" value={short.length} tone={short.length ? "warning" : undefined} hint="Not enough stock for the orders" />
        <StatTile label="Orders waiting for stock" value={waiting} hint={`of ${working.length} accepted, not yet dispatched`} />
        <StatTile label="Orders all in stock" value={working.length - waiting} tone={working.length - waiting > 0 ? "success" : undefined} />
      </StatTiles>
      {readiness.demand.length === 0 ? (
        <EmptyState icon={<Factory />} title="Nothing to make for orders">
          {notAccepted ? `${notAccepted} order${notAccepted === 1 ? " is" : "s are"} waiting to be accepted by the office. Products show here once accepted.` : "Accepted orders show their products here."}
        </EmptyState>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Product</Th>
                <Th>Packs ordered</Th>
                <Th align="right">Needed</Th>
                <Th align="right">In stock</Th>
                <Th align="right">To make</Th>
                <Th>Most urgent</Th>
                <Th align="right">Orders</Th>
              </tr>
            </thead>
            <tbody>
              {readiness.demand.map((d) => {
                const unit = (d.baseUnit === "kg" || d.baseUnit === "piece" ? d.baseUnit : "L") as BaseUnit;
                return (
                  <Tr key={d.productKey}>
                    <Td className="font-medium">{readiness.poolName.get(d.productKey) ?? d.productName}</Td>
                    <Td className="text-label text-ink-muted">{d.packs.map((p) => `${p.packLabel} × ${p.packs}`).join(", ")}</Td>
                    <Td num>{formatQuantity(d.needMilli, unit)}</Td>
                    <Td num>{formatQuantity(d.onHandMilli, unit)}</Td>
                    <Td num className={d.shortMilli > 0 ? "font-semibold text-danger" : "text-success"}>
                      {d.shortMilli > 0 ? formatQuantity(d.shortMilli, unit) : "Ready"}
                    </Td>
                    <Td>
                      <Badge tone={URGENCY_INFO[d.urgency].tone}>{URGENCY_INFO[d.urgency].label}</Badge>
                    </Td>
                    <Td num>{d.orderIds.length}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
          <p className="mt-3 text-caption text-ink-subtle">
            Stock goes first to orders already ready to dispatch, then the most urgent, then the oldest. After you make and log a batch, these figures update by themselves.
            {notAccepted ? ` ${notAccepted} order${notAccepted === 1 ? " is" : "s are"} not accepted yet and not counted.` : ""}
          </p>
        </>
      )}
    </>
  );
}
