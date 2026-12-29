import { ShoppingBag } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ORDER_STATUSES, ORDER_STATUS_INFO, URGENCY_INFO, compareOrders, formatINR, isClosedOrder, type OrderStatus } from "@technofluid/core";
import { Badge, EmptyState, ErrorState, FilterSelect, LoadingState, Page, PageHeader, SearchInput, StatTile, StatTiles, Table, TableFooter, Td, Th, Tr } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { useOrders } from "@/hooks/useOrders";
import { canSeePrices } from "@/lib/access";
import { ORDERS_SHOWN, type WebsiteOrder } from "@/services/orderService";
import { OrderPanel } from "./OrderPanel";
import { orderDate, orderItemsText, orderNo, placedByText } from "./orderText";

type View = "open" | "very_urgent" | "ready" | "all";

const VIEWS: Record<View, (o: WebsiteOrder) => boolean> = {
  open: (o) => !isClosedOrder(o.status),
  very_urgent: (o) => !isClosedOrder(o.status) && o.urgency === "very_urgent",
  ready: (o) => o.status === "ready_to_dispatch",
  all: () => true,
};

/**
 * Website orders (Sharnya, 29 Dec 2026: the website's Admin side moves into the office app).
 * Every order distributors and salespeople place on the website, in the order to work them:
 * open ones first, most urgent first, then oldest first. A row opens the order, where it is
 * moved along (Accepted → In production → … → Delivered) or cancelled.
 */
export function OrdersScreen() {
  const { access } = useStaff();
  const orders = useOrders();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<View>("open");
  const [status, setStatus] = useState<"all" | OrderStatus>("all");
  const [search, setSearch] = useState("");
  const selectedId = params.get("order");
  const showMoney = canSeePrices(access);

  const rows = useMemo(() => (orders.status === "ready" ? orders.data : []), [orders]);
  const sorted = useMemo(
    () => [...rows].sort((a, b) => compareOrders({ ...a, placedAtMs: a.placedAt?.getTime() ?? 0 }, { ...b, placedAtMs: b.placedAt?.getTime() ?? 0 })),
    [rows],
  );
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return sorted.filter((o) => {
      if (!VIEWS[view](o)) return false;
      if (status !== "all" && o.status !== status) return false;
      const text = `${o.id} ${o.distributorName} ${o.placedBy?.name ?? ""} ${o.fromDealerLists.map((d) => d.dealerName).join(" ")} ${orderItemsText(o)}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [sorted, view, status, search]);

  const count = (v: View) => rows.filter(VIEWS[v]).length;
  const loading = orders.status === "loading";
  const selected = selectedId ? rows.find((o) => o.id === selectedId) ?? null : null;
  const open = (id: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (id) next.set("order", id);
        else next.delete("order");
        return next;
      },
      { replace: true },
    );

  return (
    <Page>
      <PageHeader
        title="Website orders"
        subtitle="Orders placed on the website by distributors and salespeople"
        toolbar={
          <>
            <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder="Distributor, product or order no." aria-label="Search orders" />
            <FilterSelect
              label="Status"
              value={status}
              onChange={(v) => setStatus(v as "all" | OrderStatus)}
              options={[["all", "Any status"], ...ORDER_STATUSES.map((s): [string, string] => [s, ORDER_STATUS_INFO[s].label])]}
            />
          </>
        }
      />

      <StatTiles>
        <StatTile label="Open orders" value={count("open").toLocaleString("en-IN")} loading={loading} active={view === "open"} onClick={() => setView("open")} />
        <StatTile
          label="Very urgent"
          value={count("very_urgent").toLocaleString("en-IN")}
          loading={loading}
          tone={count("very_urgent") > 0 ? "danger" : undefined}
          active={view === "very_urgent"}
          onClick={() => setView("very_urgent")}
        />
        <StatTile label="Ready to dispatch" value={count("ready").toLocaleString("en-IN")} loading={loading} active={view === "ready"} onClick={() => setView("ready")} />
        <StatTile label="All orders" value={count("all").toLocaleString("en-IN")} loading={loading} active={view === "all"} onClick={() => setView("all")} />
      </StatTiles>

      {orders.status === "loading" ? (
        <LoadingState />
      ) : orders.status === "error" ? (
        <ErrorState>{orders.message}</ErrorState>
      ) : shown.length === 0 ? (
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
                <Th>Distributor</Th>
                <Th>Products</Th>
                <Th>Needed</Th>
                {showMoney ? <Th align="right">Amount</Th> : null}
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((o) => {
                const closed = isClosedOrder(o.status);
                return (
                  <Tr key={o.id} onOpen={() => open(o.id)} selected={o.id === selectedId}>
                    <Td muted={closed} className="num font-medium whitespace-nowrap">
                      {orderNo(o)}
                    </Td>
                    <Td muted={closed} className="num whitespace-nowrap">
                      {orderDate(o.placedAt)}
                    </Td>
                    <Td muted={closed}>
                      <span className="block font-medium">{o.distributorName}</span>
                      <span className="block text-caption text-ink-subtle">{placedByText(o)}</span>
                    </Td>
                    <Td muted={closed} className="max-w-72">
                      <span className="line-clamp-2">{orderItemsText(o)}</span>
                    </Td>
                    <Td>{closed ? null : <Badge tone={URGENCY_INFO[o.urgency].tone}>{URGENCY_INFO[o.urgency].label}</Badge>}</Td>
                    {showMoney ? (
                      <Td muted={closed} num>
                        {formatINR(o.totalPaise)}
                      </Td>
                    ) : null}
                    <Td>
                      <Badge tone={ORDER_STATUS_INFO[o.status].tone}>{ORDER_STATUS_INFO[o.status].label}</Badge>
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

      {selected ? <OrderPanel key={selected.id} order={selected} onClose={() => open(null)} /> : null}
    </Page>
  );
}
