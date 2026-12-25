import { describe, expect, it } from "vitest";
import cases from "./invoiceNumbers.cases.json";
import { checkNumberChoice, numberRegister, reuseError, skippedText, type ReuseCheck, type NumberChoice, type SkipKind } from "./invoiceNumbers";

// The same table runs against the Cloud Functions copy (office/emulator/tests/sales.test.mjs).
describe("invoice numbers (invoiceNumbers.cases.json)", () => {
  for (const c of cases.choice) it(`choice: ${c.case}`, () => expect(checkNumberChoice(c.input as NumberChoice)).toEqual(c.expect));
  for (const c of cases.register) it(`register: ${c.case}`, () => expect(numberRegister(c.invoices, c.skips as { fromSeq: number; toSeq: number; kind?: SkipKind }[], c.lastSeq)).toEqual(c.expect));
  for (const c of cases.reuse) it(`reuse: ${c.case}`, () => expect(reuseError(c.input as ReuseCheck)).toBe(c.expect));
  it("says a skip in plain words", () => {
    expect(skippedText({ fromNo: "TF/2026-27/0008", toNo: "TF/2026-27/0011", count: 4 })).toBe("TF/2026-27/0008 to 0011 (4 numbers)");
    expect(skippedText({ fromNo: "TF/2026-27/0008", toNo: "TF/2026-27/0008", count: 1 })).toBe("TF/2026-27/0008 (1 number)");
  });
});
