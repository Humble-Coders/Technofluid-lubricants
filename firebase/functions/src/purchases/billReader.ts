import Anthropic from "@anthropic-ai/sdk";

/**
 * Reads a supplier's bill (photo or PDF) with Claude and returns what's printed on it,
 * for the New purchase form to fill in — a person always checks it before saving.
 *
 *  - Claude Sonnet 5.5 for every bill (Sharnya, 30 Nov 2026 — reliable on messy scans;
 *    roughly ₹1–2 a bill).
 *  - Strict JSON (output_config.format) — nothing is guessed: a value that isn't printed
 *    comes back as null.
 *  - The cost of every call is worked out from the usage Anthropic reports, in micro-dollars
 *    (the client pays for these calls on their own Anthropic account — see aiWallet).
 */

export type BillMediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf";
export const BILL_MEDIA_TYPES: readonly BillMediaType[] = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];

export interface BillLine {
  description: string;
  hsn: string | null;
  quantity: number | null;
  unit: string | null;
  /** Rate per unit, before GST, in rupees. */
  rate: number | null;
  /** The line's value before GST, in rupees. */
  taxableAmount: number | null;
  gstRatePercent: number | null;
}

export interface BillReading {
  supplierName: string | null;
  supplierGstin: string | null;
  /** The seller's details as printed — to add them as a supplier in one go. */
  supplierAddress: string | null;
  supplierCity: string | null;
  supplierPincode: string | null;
  supplierPhone: string | null;
  supplierEmail: string | null;
  supplierBankName: string | null;
  supplierBankAccount: string | null;
  supplierBankIfsc: string | null;
  supplierBankBranch: string | null;
  /** Transport details printed on the bill (go into the purchase's note). */
  vehicleNumber: string | null;
  ewayBillNumber: string | null;
  transporter: string | null;
  billNumber: string | null;
  /** YYYY-MM-DD */
  billDate: string | null;
  lines: BillLine[];
  freight: number | null;
  roundOff: number | null;
  totalAmount: number | null;
}

export interface ModelCall {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}

/** USD per million tokens (input, output) — the models' list prices (prompts under 100K tokens). */
const PRICES: Record<string, {input: number; output: number}> = {
  "claude-haiku-5-5": {input: 0.1, output: 0.5},
  "claude-sonnet-5-5": {input: 2, output: 10},
};
export const BILL_MODEL = "claude-sonnet-5-5";

/** Micro-dollars for a call: tokens × $/M tokens = µ$ exactly. */
export function costMicroUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[model];
  if (!p) throw new Error(`No price for ${model}`);
  return Math.ceil(inputTokens * p.input + outputTokens * p.output);
}

// Only numbers are "number or null": a schema may have just a few fields with two types
// (Anthropic refuses the request otherwise), so text that isn't printed comes back as "".
const nullable = (type: string) => ({type: [type, "null"]});
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["supplierName", "supplierGstin", "supplierAddress", "supplierCity", "supplierPincode", "supplierPhone", "supplierEmail", "supplierBankName", "supplierBankAccount", "supplierBankIfsc", "supplierBankBranch", "vehicleNumber", "ewayBillNumber", "transporter", "billNumber", "billDate", "lines", "freight", "roundOff", "totalAmount"],
  properties: {
    supplierName: {type: "string"},
    supplierGstin: {type: "string"},
    supplierAddress: {type: "string"},
    supplierCity: {type: "string"},
    supplierPincode: {type: "string"},
    supplierPhone: {type: "string"},
    supplierEmail: {type: "string"},
    supplierBankName: {type: "string"},
    supplierBankAccount: {type: "string"},
    supplierBankIfsc: {type: "string"},
    supplierBankBranch: {type: "string"},
    vehicleNumber: {type: "string"},
    ewayBillNumber: {type: "string"},
    transporter: {type: "string"},
    billNumber: {type: "string"},
    billDate: {type: "string", description: "YYYY-MM-DD, or empty"},
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["description", "hsn", "quantity", "unit", "rate", "taxableAmount", "gstRatePercent"],
        properties: {
          description: {type: "string"},
          hsn: {type: "string"},
          quantity: nullable("number"),
          unit: {type: "string"},
          rate: nullable("number"),
          taxableAmount: nullable("number"),
          gstRatePercent: nullable("number"),
        },
      },
    },
    freight: nullable("number"),
    roundOff: nullable("number"),
    totalAmount: nullable("number"),
  },
};

const INSTRUCTIONS = `This is a supplier's tax invoice / bill to Technofluid Lubricants (an Indian lubricant maker in Haryana). Read what is PRINTED on it and fill in the JSON.

Rules:
- supplierName and supplierGstin: the SELLER (who issued the bill), not Technofluid / Lube Chem Industries (the buyer).
- The seller's details, all from the SELLER's part of the bill (never the buyer's / "billed to"): supplierAddress = street, plot, area (without city and PIN); supplierCity; supplierPincode (6 digits); supplierPhone (one number, digits as printed); supplierEmail; and their bank details if printed: supplierBankName, supplierBankAccount (account number), supplierBankIfsc, supplierBankBranch.
- Transport, if printed: vehicleNumber (e.g. HR00AB0000), ewayBillNumber, transporter (name of the transport company).
- billNumber exactly as printed; billDate as YYYY-MM-DD.
- One entry in "lines" per goods line. quantity and unit as printed (e.g. 2000 and "LTR", 180 and "KG", 50 and "NOS"). rate = price per unit BEFORE GST, in rupees. taxableAmount = that line's value BEFORE GST, in rupees. gstRatePercent = the GST % for the line (CGST+SGST added together, or IGST), e.g. 18.
- freight: freight / transport / cartage charged on the bill (before GST), in rupees; roundOff: the round-off line (negative if it reduces the total); totalAmount: the bill's grand total in rupees.
- Use plain numbers (no commas or ₹). If a number isn't printed or can't be read, use null; if a text isn't printed, use an empty string "" — never guess.`;

/** Does what was read hang together? (The reason when not, for the retry.) */
export function readingProblem(r: BillReading): string | null {
  if (!r.lines.length) return "no lines";
  if (!r.billNumber) return "no bill number";
  if (r.totalAmount === null) return null; // nothing to check against
  let sum = (r.freight ?? 0) + (r.roundOff ?? 0);
  for (const l of r.lines) {
    if (l.taxableAmount === null) return null;
    sum += l.taxableAmount * (1 + (l.gstRatePercent ?? 0) / 100);
  }
  // Freight usually carries GST too; allow for that and for rounding.
  const slack = Math.max(5, r.totalAmount * 0.03);
  return Math.abs(sum - r.totalAmount) > slack ? `lines add up to ${sum.toFixed(2)}, total says ${r.totalAmount}` : null;
}

function clean(raw: unknown): BillReading {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const day = str(o.billDate, 10);
  return {
    supplierName: str(o.supplierName),
    supplierGstin: str(o.supplierGstin, 20)?.replace(/\s+/g, "").toUpperCase() ?? null,
    supplierAddress: str(o.supplierAddress, 200),
    supplierCity: str(o.supplierCity, 60),
    supplierPincode: str(o.supplierPincode, 10)?.replace(/\D/g, "") || null,
    supplierPhone: str(o.supplierPhone, 30),
    supplierEmail: str(o.supplierEmail, 120),
    supplierBankName: str(o.supplierBankName, 80),
    supplierBankAccount: str(o.supplierBankAccount, 30)?.replace(/\s+/g, "") ?? null,
    supplierBankIfsc: str(o.supplierBankIfsc, 15)?.replace(/\s+/g, "").toUpperCase() ?? null,
    supplierBankBranch: str(o.supplierBankBranch, 80),
    vehicleNumber: str(o.vehicleNumber, 20)?.replace(/\s+/g, "").toUpperCase() ?? null,
    ewayBillNumber: str(o.ewayBillNumber, 20)?.replace(/\s+/g, "") ?? null,
    transporter: str(o.transporter, 80),
    billNumber: str(o.billNumber, 60),
    billDate: day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null,
    lines: (Array.isArray(o.lines) ? o.lines : []).slice(0, 60).map((x) => {
      const l = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
      return {
        description: str(l.description) ?? "",
        hsn: str(l.hsn, 12),
        quantity: num(l.quantity),
        unit: str(l.unit, 12),
        rate: num(l.rate),
        taxableAmount: num(l.taxableAmount),
        gstRatePercent: num(l.gstRatePercent),
      };
    }).filter((l) => l.description || l.taxableAmount !== null),
    freight: num(o.freight),
    roundOff: num(o.roundOff),
    totalAmount: num(o.totalAmount),
  };
}

async function readOnce(client: Anthropic, model: string, mediaType: BillMediaType, data: string): Promise<{reading: BillReading; call: ModelCall}> {
  const file: Anthropic.ContentBlockParam =
    mediaType === "application/pdf" ?
      {type: "document", source: {type: "base64", media_type: "application/pdf", data}} :
      {type: "image", source: {type: "base64", media_type: mediaType, data}};
  const res = await client.messages.create({
    model,
    max_tokens: 8000,
    output_config: {effort: "low", format: {type: "json_schema", schema: SCHEMA}},
    messages: [{role: "user", content: [file, {type: "text", text: INSTRUCTIONS}]}],
  });
  const call: ModelCall = {
    model,
    inputTokens: res.usage.input_tokens + (res.usage.cache_creation_input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0),
    outputTokens: res.usage.output_tokens,
    costMicroUsd: 0,
  };
  call.costMicroUsd = costMicroUsd(model, call.inputTokens, call.outputTokens);
  if (res.stop_reason === "refusal") return {reading: clean({}), call};
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = {};
  }
  return {reading: clean(parsed), call};
}

/** Reads the bill with Claude Sonnet 5.5 (one call). */
export async function readBill(apiKey: string, mediaType: BillMediaType, data: string): Promise<{reading: BillReading; calls: ModelCall[]; retried: boolean}> {
  const client = new Anthropic({apiKey, maxRetries: 1, timeout: 120_000});
  const one = await readOnce(client, BILL_MODEL, mediaType, data);
  return {reading: one.reading, calls: [one.call], retried: false};
}

/** Checks a key with Anthropic (listing models costs nothing); false when Anthropic refuses it. */
export async function keyWorks(apiKey: string): Promise<boolean> {
  try {
    await new Anthropic({apiKey, maxRetries: 1, timeout: 20_000}).models.list({limit: 1});
    return true;
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return false;
    throw e;
  }
}

/** The emulators' stand-in (no key, no cost to anyone): a fixed sample bill. */
export function practiceReading(): {reading: BillReading; calls: ModelCall[]; retried: boolean} {
  return {
    reading: {
      supplierName: "Haryana Base Oils Pvt Ltd",
      supplierGstin: "06AACCF5678G1ZH",
      supplierAddress: "Plot 12, Industrial Area Phase 2",
      supplierCity: "Panipat",
      supplierPincode: "132103",
      supplierPhone: "9812345678",
      supplierEmail: null,
      supplierBankName: "Sample Bank",
      supplierBankAccount: "000111222333",
      supplierBankIfsc: "SMPL0000123",
      supplierBankBranch: "Panipat",
      vehicleNumber: "HR06AB1234",
      ewayBillNumber: "341000000001",
      transporter: null,
      billNumber: "HBO/2026/1187",
      billDate: new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata"}).format(new Date()),
      lines: [
        {description: "Base Oil N150", hsn: "27101980", quantity: 2000, unit: "LTR", rate: 92.5, taxableAmount: 185000, gstRatePercent: 18},
        {description: "EP Additive", hsn: "38112900", quantity: 180, unit: "KG", rate: 310, taxableAmount: 55800, gstRatePercent: 18},
      ],
      freight: 2500,
      roundOff: 0.6,
      totalAmount: 287094.6,
    },
    calls: [{model: "practice", inputTokens: 3000, outputTokens: 800, costMicroUsd: costMicroUsd(BILL_MODEL, 3000, 800)}],
    retried: false,
  };
}
