import { describe, expect, it } from "vitest";
import { billToPurchaseDraft, billUnit, matchBillItem, matchBillSupplier, type BillItem, type ReadBill } from "./bill-reading";

const items: BillItem[] = [
  { id: "rm-n150", name: "N 150", code: "n150", aliases: ["Base Oil N150", "N-150"], baseUnit: "L", densityKgPerL: 0.86 },
  { id: "rm-ep", name: "EP Additive", code: "ep additive", aliases: [], baseUnit: "kg", densityKgPerL: 1.05 },
  { id: "cons-can", name: "26 L Can", code: null, aliases: [], baseUnit: "piece", densityKgPerL: null },
];
const parties = [
  { id: "e1", name: "Haryana Base Oils Pvt Ltd", gstin: "06AACCF5678G1ZH" },
  { id: "e2", name: "Delhi Cans", gstin: null },
];

describe("reading a supplier's bill into the purchase form", () => {
  it("knows the usual ways units are printed", () => {
    expect(billUnit("LTR")).toBe("L");
    expect(billUnit("Litres")).toBe("L");
    expect(billUnit("KGS")).toBe("kg");
    expect(billUnit("NOS")).toBe("piece");
    expect(billUnit("box")).toBeNull();
  });

  it("finds the supplier by GSTIN, else by name", () => {
    expect(matchBillSupplier({ supplierName: "Someone else", supplierGstin: "06AACCF5678G1ZH" }, parties)?.id).toBe("e1");
    expect(matchBillSupplier({ supplierName: "DELHI CANS", supplierGstin: null }, parties)?.id).toBe("e2");
    expect(matchBillSupplier({ supplierName: "Unknown Traders", supplierGstin: null }, parties)).toBeNull();
  });

  it("finds items by name, code or alias", () => {
    expect(matchBillItem("Base Oil N150", items)?.id).toBe("rm-n150");
    expect(matchBillItem("EP ADDITIVE (drum)", items)?.id).toBe("rm-ep");
    expect(matchBillItem("Grease", items)).toBeNull();
  });

  it("builds the draft, converting kg ↔ litres by density and flagging what needs a look", () => {
    const read: ReadBill = {
      supplierName: "Haryana Base Oils", supplierGstin: "06AACCF5678G1ZH", billNumber: "HBO/1187", billDate: "2026-11-30",
      lines: [
        { description: "Base Oil N150", hsn: null, quantity: 1720, unit: "KG", rate: null, taxableAmount: 185000, gstRatePercent: 18 },
        { description: "EP Additive", hsn: null, quantity: 100, unit: "LTR", rate: 310, taxableAmount: null, gstRatePercent: 18 },
        { description: "Mystery item", hsn: null, quantity: 5, unit: "NOS", rate: null, taxableAmount: 500, gstRatePercent: 12 },
      ],
      freight: 2500, roundOff: -0.4, totalAmount: 287094.6,
    };
    const d = billToPurchaseDraft(read, parties, items);
    expect(d.supplierId).toBe("e1");
    expect(d.billNo).toBe("HBO/1187");
    expect(d.lines[0]).toMatchObject({ itemId: "rm-n150", qty: "2000", taxable: "185000", gst: "18" });
    expect(d.lines[0]!.note).toMatch(/converted to litres/i);
    expect(d.lines[1]).toMatchObject({ itemId: "rm-ep", qty: "105", taxable: "31000" });
    expect(d.lines[2]!.itemId).toBeNull();
    expect(d.lines[2]!.note).toMatch(/Pick the item/);
    expect(d).toMatchObject({ freight: "2500", roundOff: "-0.4", supplierTotal: "287094.6" });
  });

  it("asks for the supplier when it isn't known", () => {
    const d = billToPurchaseDraft({ supplierName: "New Supplier Co", supplierGstin: "07ABCDE1234F1Z5", billNumber: null, billDate: null, lines: [], freight: null, roundOff: null, totalAmount: null }, parties, items);
    expect(d.supplierId).toBeNull();
    expect(d.supplierNote).toMatch(/New Supplier Co/);
  });

  it("brings the new supplier's details and the transport details off the bill", () => {
    const d = billToPurchaseDraft(
      {
        supplierName: "Sample Oils Pvt Ltd", supplierGstin: "06AAACS1234A1Z5", supplierAddress: "Plot 9, Sample Industrial Area", supplierCity: "Samplepur", supplierPincode: "131000",
        supplierPhone: "+919800000000", supplierEmail: null, supplierBankName: "Sample Bank", supplierBankAccount: "123", supplierBankIfsc: "SMPL0000001", supplierBankBranch: "Main Branch",
        vehicleNumber: "HR00AB0000", ewayBillNumber: "340000000000", transporter: null,
        billNumber: "SOP/0001", billDate: "2026-11-27", lines: [], freight: null, roundOff: null, totalAmount: null,
      },
      parties,
      items,
    );
    expect(d.newSupplier).toMatchObject({ name: "Sample Oils Pvt Ltd", gstin: "06AAACS1234A1Z5", line1: "Plot 9, Sample Industrial Area", city: "Samplepur", pincode: "131000", phone: "+919800000000" });
    expect(d.newSupplier!.notes).toBe("Bank: Sample Bank · Branch: Main Branch · A/c: 123 · IFSC: SMPL0000001");
    expect(d.note).toBe("Vehicle HR00AB0000 · E-way bill 340000000000");
    // A known supplier needs no details.
    expect(billToPurchaseDraft({ supplierName: "x", supplierGstin: "06AACCF5678G1ZH", billNumber: null, billDate: null, lines: [], freight: null, roundOff: null, totalAmount: null }, parties, items).newSupplier).toBeNull();
  });

  it("uses the item picked last time for the same printed description (this supplier first)", () => {
    const read: ReadBill = {
      supplierName: "Haryana Base Oils", supplierGstin: "06AACCF5678G1ZH", billNumber: null, billDate: null, freight: null, roundOff: null, totalAmount: null,
      lines: [{ description: "GEL GREASE (RED)", hsn: null, quantity: 10, unit: "KGS", rate: null, taxableAmount: 100, gstRatePercent: 18 }],
    };
    expect(billToPurchaseDraft(read, parties, items).lines[0]!.itemId).toBeNull();
    const learned = [
      { supplierEntityId: "e2", key: "gelgreasered", itemId: "cons-can" },
      { supplierEntityId: "e1", key: "gelgreasered", itemId: "rm-ep" },
    ];
    const d = billToPurchaseDraft(read, parties, items, learned);
    expect(d.lines[0]).toMatchObject({ itemId: "rm-ep", qty: "10" });
    expect(d.lines[0]!.note).toMatch(/picked last time/);
    // Another supplier's pick is used when this one has none.
    expect(billToPurchaseDraft(read, parties, items, [learned[0]!]).lines[0]!.itemId).toBe("cons-can");
  });
});
