import { describe, expect, it } from "vitest";
import { chargesError, chargesName, chargesTotal, MAX_CHARGES, storedCharges } from "./charges";

describe("charges", () => {
  it("adds up and names them", () => {
    const cs = [{ label: "Freight", amountPaise: 20000 }, { label: "Loading", amountPaise: 10000 }];
    expect(chargesTotal(cs)).toBe(30000);
    expect(chargesName(cs)).toBe("Freight + Loading");
    expect(chargesName([])).toBe("Freight");
    expect(chargesError(cs)).toBeNull();
  });
  it("refuses a charge with no name, a bad amount, or too many", () => {
    expect(chargesError([{ label: " ", amountPaise: 100 }])).toBe("BAD_CHARGE");
    expect(chargesError([{ label: "x".repeat(31), amountPaise: 100 }])).toBe("BAD_CHARGE");
    expect(chargesError([{ label: "Freight", amountPaise: 0 }])).toBe("BAD_CHARGE");
    expect(chargesError([{ label: "Freight", amountPaise: 1.5 }])).toBe("BAD_CHARGE");
    expect(chargesError(Array.from({ length: MAX_CHARGES + 1 }, () => ({ label: "Labour", amountPaise: 100 })))).toBe("TOO_MANY_CHARGES");
  });
  it("reads an older bill's freight as one Freight charge", () => {
    expect(storedCharges(undefined, 12000)).toEqual([{ label: "Freight", amountPaise: 12000 }]);
    expect(storedCharges(undefined, 0)).toEqual([]);
    expect(storedCharges([{ label: "Loading", amountPaise: 300 }], 300)).toEqual([{ label: "Loading", amountPaise: 300 }]);
  });
});
