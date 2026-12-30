import { useSearchParams } from "react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Page, PageHeader, Tabs } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { canEditStock, canOpen } from "@/lib/access";
import { useOrders } from "@/hooks/useOrders";
import { useReadiness } from "@/features/orders/useReadiness";
import { useProducts } from "@/hooks/useProducts";
import { useStockItems } from "@/hooks/useStock";
import { ensureProductPools } from "@/services/stockService";
import { DailyJournal } from "./DailyJournal";
import { LiveStock } from "./LiveStock";
import { StockHistory } from "./StockHistory";

type Tab = "live" | "journal" | "history";

/**
 * Stock (step 3): Live stock · Daily journal · History. Admin and Stock & Production
 * record; Accounts looks. Quantities only — no money on any of these screens.
 */
export function StockScreen() {
  const { role, access } = useStaff();
  const canEdit = canEditStock(access);
  // ?tab=journal opens the daily journal straight away ("Log production" on Orders & production).
  const [params] = useSearchParams();
  // ?make=key:milli,key:milli&note=… — products made for an order, filled into the journal.
  const prefill = useMemo(() => {
    const make = params.get("make");
    if (!make) return undefined;
    const note = params.get("note") ?? "";
    return make
      .split(",")
      .map((x) => {
        const [productKey, milli] = x.split(":");
        return { productKey: decodeURIComponent(productKey ?? ""), qtyMilli: Number(milli), note };
      })
      .filter((x) => x.productKey && Number.isFinite(x.qtyMilli) && x.qtyMilli > 0);
  }, [params]);
  const [tab, setTab] = useState<Tab>(() => (params.get("tab") === "journal" ? "journal" : params.get("tab") === "history" ? "history" : "live"));
  const items = useStockItems();
  const products = useProducts({ withPrices: false });
  const productList = useMemo(() => (products.status === "ready" ? products.data : []), [products]);
  const itemList = useMemo(() => (items.status === "ready" ? items.data : []), [items]);
  // Total = free + set aside for orders (30 Dec 2026). Shown to those who can see orders.
  const seesOrders = canOpen(access, "/orders");
  const orders = useOrders(seesOrders);
  const orderList = useMemo(() => (orders.status === "ready" ? orders.data : []), [orders]);
  const readiness = useReadiness(orderList);
  const allocated = seesOrders && orders.status === "ready" ? readiness.allocated : null;

  // Every product + grade needs a stock pool. Create missing ones (once per visit).
  const synced = useRef(false);
  useEffect(() => {
    if (!canEdit || synced.current || items.status !== "ready" || products.status !== "ready") return;
    const pools = new Set(items.data.filter((i) => i.productKey).map((i) => i.productKey));
    if (products.data.some((p) => p.productKey && !pools.has(p.productKey))) {
      synced.current = true;
      ensureProductPools().catch(() => {
        synced.current = false;
      });
    }
  }, [canEdit, items, products]);

  return (
    <Page fill>
      <PageHeader
        title="Stock"
        toolbar={
          <Tabs
            className="w-full"
            value={tab}
            onChange={setTab}
            options={[
              ["live", "Live stock"],
              ["journal", "Daily journal"],
              ["history", "History"],
            ]}
          />
        }
      />
      {tab === "live" ? (
        <LiveStock items={items} products={productList} canEdit={canEdit} allocated={allocated} />
      ) : tab === "journal" ? (
        <DailyJournal items={itemList} products={productList} canEdit={canEdit} prefill={prefill} />
      ) : (
        <StockHistory canEdit={canEdit} />
      )}
    </Page>
  );
}
