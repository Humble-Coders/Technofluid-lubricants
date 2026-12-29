import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ORDER_STATUSES, URGENCIES, compareOrders, mostUrgent, orderStatusOf, readinessLineKey, stockReadiness } from "./orders";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
/** The quoted words in the first [...] after `marker`. */
const listIn = (text: string, marker: string) => {
  const from = text.indexOf(marker);
  const open = text.indexOf("[", from);
  const close = text.indexOf("]", open);
  return [...text.slice(open, close).matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
};

describe("website orders", () => {
  it("the server and the website use the same statuses and urgencies", () => {
    const fn = readFileSync(repo("firebase/functions/src/orders/setOrderStatus.ts"), "utf8");
    expect(listIn(fn, "export const ORDER_STATUSES")).toEqual([...ORDER_STATUSES]);
    const place = readFileSync(repo("firebase/functions/src/orders/placeOrder.ts"), "utf8");
    expect(listIn(place, "export const URGENCIES")).toEqual([...URGENCIES]);
    const web = readFileSync(repo("frontend/lib/orderStatus.ts"), "utf8");
    expect([...web.matchAll(/value: "([a-z_]+)"/g)].map((m) => m[1])).toEqual([...ORDER_STATUSES]);
  });

  it("reads older words in the new terms", () => {
    expect(orderStatusOf("approved")).toBe("accepted");
    expect(orderStatusOf("processing")).toBe("in_production");
    expect(orderStatusOf("rejected")).toBe("cancelled");
    expect(orderStatusOf(undefined)).toBe("pending");
    expect(orderStatusOf("nonsense")).toBe("pending");
  });

  it("picks the most urgent", () => {
    expect(mostUrgent(["regular", "urgent", "regular"])).toBe("urgent");
    expect(mostUrgent(["urgent", "very_urgent"])).toBe("very_urgent");
    expect(mostUrgent([])).toBe("regular");
  });

  it("works open orders first, most urgent first, then oldest first; closed ones newest first", () => {
    const o = (id: string, status: (typeof ORDER_STATUSES)[number], urgency: (typeof URGENCIES)[number], placedAtMs: number) => ({ id, status, urgency, placedAtMs });
    const list = [
      o("old-regular", "pending", "regular", 1),
      o("new-very", "accepted", "very_urgent", 5),
      o("old-urgent", "pending", "urgent", 2),
      o("new-urgent", "pending", "urgent", 4),
      o("done-old", "delivered", "very_urgent", 0),
      o("done-new", "cancelled", "regular", 9),
    ];
    expect([...list].sort(compareOrders).map((x) => x.id)).toEqual(["new-very", "old-urgent", "new-urgent", "old-regular", "done-new", "done-old"]);
  });
});

describe("stock readiness", () => {
  const line = (sku: string, productKey: string, packs: number, packQtyMilli: number, urgency: "very_urgent" | "urgent" | "regular" = "regular") => ({ sku, productKey, productName: productKey.toUpperCase(), packLabel: `${packQtyMilli / 1000} L`, packs, packQtyMilli, baseUnit: "L", urgency });

  it("gives stock to orders further along first, then the most urgent, then the oldest", () => {
    const orders = [
      { id: "old-regular", status: "accepted" as const, urgency: "regular" as const, placedAtMs: 1, lines: [line("A20", "a", 3, 20_000)] },
      { id: "new-urgent", status: "accepted" as const, urgency: "urgent" as const, placedAtMs: 5, lines: [line("A20", "a", 2, 20_000, "urgent")] },
      { id: "ready", status: "ready_to_dispatch" as const, urgency: "regular" as const, placedAtMs: 9, lines: [line("A20", "a", 1, 20_000)] },
      { id: "not-accepted", status: "pending" as const, urgency: "very_urgent" as const, placedAtMs: 0, lines: [line("A20", "a", 50, 20_000)] },
    ];
    // 70 L: ready (20) → new-urgent (40) → old-regular needs 60, only 10 left.
    const r = stockReadiness(orders, new Map([["a", 70_000]]));
    expect(r.byOrder.get("ready")).toBe("ready");
    expect(r.byOrder.get("new-urgent")).toBe("ready");
    expect(r.byOrder.get("old-regular")).toBe("waiting");
    expect(r.byOrder.has("not-accepted")).toBe(false);
    expect(r.demand).toEqual([{ productKey: "a", productName: "A", baseUnit: "L", needMilli: 120_000, onHandMilli: 70_000, shortMilli: 50_000, urgency: "urgent", orderIds: ["ready", "new-urgent", "old-regular"], packs: [{ packLabel: "20 L", packs: 6 }] }]);
  });

  it("an order with some products in stock and some not is partly ready", () => {
    const orders = [{ id: "o", status: "in_production" as const, urgency: "regular" as const, placedAtMs: 1, lines: [line("A", "a", 1, 5_000), line("B", "b", 1, 5_000)] }];
    const r = stockReadiness(orders, new Map([["a", 5_000]]));
    expect(r.byOrder.get("o")).toBe("partly");
    expect(r.byLine.get(readinessLineKey("o", "A"))).toBe(true);
    expect(r.byLine.get(readinessLineKey("o", "B"))).toBe(false);
    expect(r.demand.map((d) => [d.productKey, d.shortMilli])).toEqual([["b", 5_000], ["a", 0]]);
  });

  it("stock below zero adds to what to make", () => {
    const r = stockReadiness([{ id: "o", status: "accepted" as const, urgency: "regular" as const, placedAtMs: 1, lines: [line("A", "a", 1, 5_000)] }], new Map([["a", -2_000]]));
    expect(r.demand[0].shortMilli).toBe(7_000);
  });

  it("a line without its product's stock details is unknown, not ready", () => {
    const r = stockReadiness([{ id: "o", status: "accepted" as const, urgency: "regular" as const, placedAtMs: 1, lines: [{ ...line("X", "x", 1, 0) }] }], new Map());
    expect(r.byOrder.get("o")).toBe("unknown");
  });
});
