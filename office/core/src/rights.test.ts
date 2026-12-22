import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILT_IN_ROLES, DAY_MS, RIGHTS, RIGHT_GROUPS, RIGHT_INFO, accessOf, changeWindow, daysLabel, roleFromDoc } from "./rights";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const listIn = (text: string, after: string): string[] => {
  const at = text.indexOf(after);
  expect(at, `"${after}" not found`).toBeGreaterThanOrEqual(0);
  const open = text.indexOf("[", at);
  const close = text.indexOf("]", open);
  return [...text.slice(open, close).matchAll(/"([A-Za-z]+)"/g)].map((m) => m[1] ?? "");
};

describe("rights", () => {
  it("every right has a label and sits in exactly one group", () => {
    const grouped = RIGHT_GROUPS.flatMap((g) => g.rights);
    expect([...grouped].sort()).toEqual([...RIGHTS].sort());
    for (const r of RIGHTS) expect(RIGHT_INFO[r].label).toBeTruthy();
  });

  it("the server's copy and the security rules agree with this one", () => {
    const fn = readFileSync(repo("firebase/functions/src/auth/rights.ts"), "utf8");
    expect(listIn(fn, "export const RIGHTS")).toEqual([...RIGHTS]);
    expect(listIn(fn, "accounts: {\n    name")).toEqual([...BUILT_IN_ROLES.accounts.rights]);
    expect(listIn(fn, "supervisor: {\n    name")).toEqual([...BUILT_IN_ROLES.supervisor.rights]);
    expect(fn).toContain("saleChangeDays: 3,\n    purchaseChangeDays: 2,");

    const rules = readFileSync(repo("firebase/firestore.rules"), "utf8");
    expect(listIn(rules, "function allRights()")).toEqual([...RIGHTS]);
    expect(listIn(rules, 'role == "accounts" ?')).toEqual([...BUILT_IN_ROLES.accounts.rights]);
    expect(listIn(rules, 'role == "supervisor" ?')).toEqual([...BUILT_IN_ROLES.supervisor.rights]);
  });
});

describe("accessOf", () => {
  it("Admin holds every right and has no limits", () => {
    const a = accessOf("admin", null, [])!;
    expect(a.isAdmin).toBe(true);
    expect(a.rights.size).toBe(RIGHTS.length);
    expect(a.saleChangeDays).toBeNull();
  });

  it("built-in roles work before anyone saves them", () => {
    const a = accessOf("accounts", null, [])!;
    expect(a.roleName).toBe("Accounts");
    expect(a.rights.has("sales")).toBe(true);
    expect(a.rights.has("costs")).toBe(false);
    expect([a.saleChangeDays, a.purchaseChangeDays]).toEqual([3, 2]);
    expect(accessOf("supervisor", null, [])!.rights.has("prices")).toBe(false);
  });

  it("a saved role replaces the defaults, and extra rights add to it", () => {
    const a = accessOf("accounts", { name: "Accountant", rights: ["sales"], saleChangeDays: 5, purchaseChangeDays: null }, ["costs", "bogus"])!;
    expect([...a.rights].sort()).toEqual(["costs", "sales"]);
    expect(a.roleName).toBe("Accountant");
    expect([a.saleChangeDays, a.purchaseChangeDays]).toEqual([5, null]);
  });

  it("an unknown or removed role gives no access", () => {
    expect(accessOf("role_x", null, ["sales"])).toBeNull();
    expect(accessOf("role_x", { name: "Old", rights: ["sales"], deleted: true }, [])).toBeNull();
  });

  it("bad day limits are read as no limit", () => {
    expect(roleFromDoc("r", { name: "R", rights: [], saleChangeDays: -1, purchaseChangeDays: 2.5 })).toMatchObject({ saleChangeDays: null, purchaseChangeDays: null });
  });
});

describe("changeWindow", () => {
  const saved = Date.UTC(2026, 11, 22, 6, 0);
  it("open until exactly the days × 24 hours", () => {
    expect(changeWindow(saved, 3, saved + 3 * DAY_MS - 1).open).toBe(true);
    expect(changeWindow(saved, 3, saved + 3 * DAY_MS)).toEqual({ open: false, untilMs: saved + 3 * DAY_MS });
  });
  it("no limit is always open; 0 days is never open; unknown save time is closed", () => {
    expect(changeWindow(saved, null, saved + 1000 * DAY_MS).open).toBe(true);
    expect(changeWindow(saved, 0, saved).open).toBe(false);
    expect(changeWindow(null, 3, saved).open).toBe(false);
  });
  it("labels", () => {
    expect([daysLabel(null), daysLabel(1), daysLabel(3), daysLabel(0)]).toEqual(["No limit", "1 day", "3 days", "Not after saving"]);
  });
});
