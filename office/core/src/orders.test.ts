import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ORDER_STATUSES, URGENCIES, compareOrders, mostUrgent, orderStatusOf } from "./orders";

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
