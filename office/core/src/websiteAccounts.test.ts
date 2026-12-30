import { describe, expect, it } from "vitest";
import { checkAccountDetails, loginMessage, mobileOf, parsePincodes, pincodeOverlaps, whatsAppChatUrl } from "./websiteAccounts";

const ok = { name: "  Sharma   Lubes ", phone: "+91 98765 43210", email: " Sharma@Example.COM ", gstNumber: "", address: "", pincode: "" };

describe("website accounts", () => {
  it("reads mobile numbers typed any way, only real Indian mobiles", () => {
    expect(mobileOf("+91 98765 43210")).toBe("9876543210");
    expect(mobileOf("098765 43210")).toBe("9876543210");
    expect(mobileOf("9876543210")).toBe("9876543210");
    expect(mobileOf("5876543210")).toBeNull();
    expect(mobileOf("98765")).toBeNull();
  });

  it("checks details and tidies them", () => {
    const r = checkAccountDetails(ok);
    expect(r).toEqual({ ok: true, value: { name: "Sharma Lubes", phone: "9876543210", email: "sharma@example.com", gstNumber: "", address: "", pincode: "" } });
    const bad = checkAccountDetails({ ...ok, name: "", phone: "123", email: "x", gstNumber: "06ABCDE1234F1Z1", pincode: "1234" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(["email", "gstNumber", "name", "phone", "pincode"]);
  });

  it("keeps an old GSTIN that doesn't pass the check, but checks a changed one", () => {
    expect(checkAccountDetails({ ...ok, gstNumber: "OLD123" }, "OLD123").ok).toBe(true);
    expect(checkAccountDetails({ ...ok, gstNumber: "OLD124" }, "OLD123").ok).toBe(false);
  });

  it("reads PIN codes typed any way, each once", () => {
    expect(parsePincodes("132001, 132002 132001;\n132003 abc 12345")).toEqual({ pincodes: ["132001", "132002", "132003"], bad: ["abc", "12345"] });
    expect(parsePincodes("   ")).toEqual({ pincodes: [], bad: [] });
  });

  it("warns about other distributors covering the same PIN codes", () => {
    const others = [
      { id: "a", name: "Alpha", servicePincodes: ["132001"] },
      { id: "b", name: "Beta", servicePincodes: ["132001", "132002", "999999"] },
      { id: "me", name: "Me", servicePincodes: ["132001"] },
      { id: "c", name: "Gamma", servicePincodes: ["400001"] },
    ];
    expect(pincodeOverlaps("me", ["132001", "132002"], others)).toEqual([
      { id: "b", name: "Beta", shared: ["132001", "132002"] },
      { id: "a", name: "Alpha", shared: ["132001"] },
    ]);
  });

  it("makes a WhatsApp chat link and the login message", () => {
    expect(whatsAppChatUrl("98765 43210")).toBe("https://wa.me/919876543210");
    expect(whatsAppChatUrl("12")).toBeNull();
    const m = loginMessage({ name: "Sharma Lubes", loginUrl: "https://example.test/login", loginId: "s@x.in", password: "abc12345" });
    expect(m).toContain("Login ID: s@x.in");
    expect(m).toContain("Password: abc12345");
    expect(loginMessage({ name: "A", loginUrl: "u", loginId: "a@b.c", password: null })).toContain("the one you chose");
  });
});
