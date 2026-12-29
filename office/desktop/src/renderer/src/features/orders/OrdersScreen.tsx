import { Factory, ShoppingBag } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ORDER_STATUSES, ORDER_STATUS_INFO, URGENCY_INFO, compareOrders, formatINR, formatQuantity, isClosedOrder, type BaseUnit, type OrderStatus } from "@technofluid/core";
import { Badge, Button, EmptyState, ErrorState, FilterSelect, LoadingState, Page, PageHeader, SearchInput, Segmented, Table, TableFooter, Td, Th, Tr } from "@/components/ui";
import { ListButtons } from "@/components/ListButtons";
import { useOrders } from "@/hooks/useOrders";
import { ORDERS_SHOWN, type WebsiteOrder } from "@/services/orderService";
import { OrderPanel } from "./OrderPanel";
import { StepBar } from "./OrderSteps";
import { orderDate, orderItemsText, orderNo, placedByText } from "./orderText";
import { shownStatus, useOrderAccess } from "./orderAccess";
import { READINESS_INFO, useReadiness, type OrderReadiness } from "./useReadiness";

type Tab = "orders" | "make";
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
      />

      <ListButtons<Tab>
        label="Orders and production"
        value={tab}
        onChange={(t) => setParam("tab", t === "make" ? "make" : null)}
        options={[
          { key: "orders", label: "Orders", icon: <ShoppingBag />, detail: `${count("open")} open, ${count("all")} in all`, alert: { count: count("very_urgent"), label: "very urgent" } },
          { key: "make", label: "To make", icon: <Factory />, detail: readiness.known ? `${waitingCount} product${waitingCount === 1 ? "" : "s"} short of stock` : "Checking stock…" },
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

/** Products the accepted, undispatched orders need, against live stock: short ones first. */
function ToMake({ readiness, orders }: { readiness: OrderReadiness; orders: WebsiteOrder[] }) {
  const [only, setOnly] = useState<"short" | "all">("short");
  if (!readiness.known) return <LoadingState label="Checking stock…" />;
  const working = orders.filter((o) => readiness.byOrder.has(o.id));
  const waiting = working.filter((o) => readiness.byOrder.get(o.id) !== "ready").length;
  const short = readiness.demand.filter((d) => d.shortMilli > 0);
  const notAccepted = orders.filter((o) => o.status === "pending").length;

  const rows = only === "short" ? short : readiness.demand;

  return (
    <>
      <div className="mt-6 mb-4 flex flex-wrap items-center gap-3">
        <Segmented<"short" | "all">
          value={only}
          onChange={setOnly}
          options={[
            ["short", `To make (${short.length})`],
            ["all", `All products for orders (${readiness.demand.length})`],
          ]}
        />
        {working.length ? (
          <p className="text-label text-ink-muted">
            {waiting === 0 ? `All ${working.length} accepted order${working.length === 1 ? " is" : "s are"} in stock.` : `${waiting} of ${working.length} accepted order${working.length === 1 ? " is" : "s are"} waiting for stock.`}
          </p>
        ) : null}
      </div>
      {rows.length === 0 && readiness.demand.length > 0 ? (
        <EmptyState icon={<Factory />} title="Nothing short of stock">
          Every product the accepted orders need is in stock. See All products for orders.
        </EmptyState>
      ) : readiness.demand.length === 0 ? (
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
              {rows.map((d) => {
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
            Needed counts only packs not marked ready yet; In stock leaves out packs already ready for an order and packs sent but not invoiced yet. Stock goes first to orders already ready to dispatch, then the most urgent, then the oldest. After you make and log a batch, these figures update by themselves.
            {notAccepted ? ` ${notAccepted} order${notAccepted === 1 ? " is" : "s are"} not accepted yet and not counted.` : ""}
          </p>
        </>
      )}
    </>
  );
}
