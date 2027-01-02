/**
 * GST e-invoice (IRN) and e-way bill — the government's formats (NIC e-invoice API v1.03,
 * invoice schema INV-01 v1.1), built from a saved sale. Sharnya, 22 Dec 2026: live from 1 Jan
 * 2027 through a GSP (API Sathi first, gstinapi.in later); the provider only relays these.
 *
 * Choices (to confirm with the CA — see the e-invoice report):
 *  - Each line goes as PACKS (Qty = packs, UnitPrice = the pack price), so Qty × UnitPrice is
 *    exactly the line value; the unit (UQC) comes from the pack (CAN, DRM, BTL, CTN…, else NOS).
 *  - Freight, taxed at the goods' rate on our invoice, goes as its own service line with the
 *    freight code from Settings (default 996511). Named charges (freight, loading…; 25 Dec
 *    2026) share that one line, described by their names ("Freight + Loading").
 * Pure: no Firebase. Money in paise in, rupees (2 decimals) out.
 */

export const EINVOICE_SETTINGS_DOC = "einvoice"; // in officeSettings
export const EINVOICE_SECRETS = "einvoiceSecrets"; // server only
export const DEFAULT_FREIGHT_HSN = "996511";

export interface EInvoiceSettings {
  enabled: boolean;
  provider: "apisathi" | "fake";
  /** The taxpayer's GSP API user (made on einvoice1 / ewaybillgst "Through GSP"). */
  gspUsername: string;
  freightHsn: string;
}

type Addr = {line1?: string; line2?: string; city?: string; district?: string; pincode?: string; stateCode?: string | null};
export interface SaleForEInvoice {
  invoiceNo: string;
  invoiceDate: string; // yyyy-mm-dd
  status: string;
  placeOfSupply: string;
  seller: {legalName: string; tradeName?: string | null; gstin: string; stateCode: string; address: Addr; phone?: string | null; email?: string | null};
  customer: {name: string; gstin?: string | null; address?: Addr | null; isWalkIn?: boolean};
  shipTo?: {name: string; address?: string | null; city?: string | null; pincode?: string | null; stateCode?: string | null; gstin?: string | null} | null;
  lines: {sku: string; productName: string; packLabel: string; hsnCode: string | null; isService?: boolean; packs: number; packPricePaise: number; grossPaise: number; discountPaise: number; taxablePaise: number; gstRateBp: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number}[];
  freight?: {taxablePaise: number; gstRateBp: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number} | null;
  /** The named charges that make up `freight` (newer sales); missing = plain freight. */
  charges?: {label: string; amountPaise: number}[] | null;
  totals: {taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; roundOffPaise: number; grandTotalPaise: number; supplyType: string};
}

export interface EwbInput {
  /** Transporter's GSTIN or TRANSIN (15 characters); optional when we carry it ourselves. */
  transporterId?: string | null;
  transporterName?: string | null;
  vehicleNo?: string | null;
  /** Km; 0 = let the portal work it out from the PIN codes. */
  distanceKm?: number | null;
  /** The transporter's LR (lorry receipt) / GR number and its date (YYYY-MM-DD); optional, both or neither. */
  lrNo?: string | null;
  lrDate?: string | null;
}

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const TRANSIN = /^[0-9]{2}[0-9A-Z]{13}$/;
/** NIC: 1–16 characters, first not 0 or "/", only A–Z 0–9 / -. */
const DOC_NO = /^[A-Z1-9][A-Z0-9/-]{0,15}$/i;
const PIN = /^[1-9][0-9]{5}$/;
const VEHICLE = /^[A-Z]{2}[0-9A-Z]{1,3}[A-Z]{0,3}[0-9]{1,4}$/;
/** NIC TransDocNo: 1–15 characters, A–Z 0–9 / -. */
const LR_NO = /^[A-Z0-9/-]{1,15}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const rs = (paise: number) => Math.round(paise) / 100;
const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const clean = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const pinOf = (p: unknown) => String(p ?? "").replace(/\s/g, "");

/** GST unit (UQC) for a pack label: "26 Ltr Can" → CAN, "210 L drum" → DRM … else NOS. */
export function uqcForPack(packLabel: string): string {
  const p = packLabel.toLowerCase();
  if (/drum|barrel/.test(p)) return "DRM";
  if (/\bcane?s?\b|\bcan\b|jerry/.test(p)) return "CAN";
  if (/bottle/.test(p)) return "BTL";
  if (/case|carton|ctn|\d+\s*x\s*\d/.test(p)) return "CTN";
  if (/pouch|pack\b|packet/.test(p)) return "PAC";
  if (/tube/.test(p)) return "TUB";
  if (/\bbag\b/.test(p)) return "BAG";
  if (/\bbox\b/.test(p)) return "BOX";
  return "NOS";
}

/** Is this sale an e-invoice at all? Only B2B: a buyer with a GSTIN (walk-in / unregistered = B2C). */
export function needsEInvoice(s: SaleForEInvoice): boolean {
  return !s.customer.isWalkIn && Boolean(s.customer.gstin && GSTIN.test(String(s.customer.gstin)));
}

/**
 * Everything the government would refuse, in plain words, before anything is sent
 * (empty = good to send). `ewb` = also checking the e-way bill details.
 */
export function eInvoiceProblems(s: SaleForEInvoice, settings: Pick<EInvoiceSettings, "freightHsn">, ewb?: EwbInput | null): string[] {
  const out: string[] = [];
  if (s.status === "CANCELLED") out.push("This invoice is cancelled.");
  if (!needsEInvoice(s)) out.push("No e-invoice for this sale: the buyer has no GSTIN (walk-in or unregistered. A B2C sale).");
  if (!DOC_NO.test(s.invoiceNo)) out.push(`The invoice number ${s.invoiceNo} can't be used for an e-invoice (max 16 characters, letters, numbers, / and - only).`);
  if (!GSTIN.test(s.seller.gstin)) out.push("Technofluid's GSTIN in Settings isn't valid.");
  if (!PIN.test(pinOf(s.seller.address?.pincode))) out.push("Technofluid's PIN code in Settings is missing or not 6 digits.");
  if (clean(s.seller.address?.line1, 100).length < 3) out.push("Technofluid's address in Settings is too short.");
  if (needsEInvoice(s)) {
    if (!PIN.test(pinOf(s.customer.address?.pincode))) out.push(`${s.customer.name}'s PIN code is missing or not 6 digits. Fix it in Customers & suppliers.`);
    if (clean(s.customer.address?.line1, 100).length < 3) out.push(`${s.customer.name}'s address is missing. Fix it in Customers & suppliers.`);
    if (clean(s.customer.address?.city, 50).length < 3) out.push(`${s.customer.name}'s city is missing. Fix it in Customers & suppliers.`);
    if (String(s.customer.gstin).slice(0, 2) !== String(s.customer.address?.stateCode ?? "")) out.push(`${s.customer.name}'s state doesn't match their GSTIN (it starts with ${String(s.customer.gstin).slice(0, 2)}).`);
  }
  for (const l of s.lines) {
    const h = String(l.hsnCode ?? "").replace(/\s/g, "");
    if (l.isService) {
      if (!/^99[0-9]{4}$/.test(h)) out.push(`Service ${l.productName} has ${h ? `SAC ${h}. Needs 6 digits starting with 99` : "no SAC code"}. Fix it in Services.`);
    } else if (!/^[0-9]{6,8}$/.test(h)) out.push(`${l.productName} (${l.packLabel}) has ${h ? `HSN ${h}. Needs 6 to 8 digits` : "no HSN code"}. Add it in Products.`);
  }
  if (ewb && s.lines.every((l) => l.isService)) out.push("An e-way bill is only for goods. This invoice has only services.");
  if (s.freight && s.freight.taxablePaise > 0 && !/^[0-9]{4,8}$/.test(settings.freightHsn)) out.push("Set the freight code (SAC) in Settings → E-invoice.");
  if (s.shipTo) {
    if (!PIN.test(pinOf(s.shipTo.pincode))) out.push("The ship-to PIN code is missing or not 6 digits.");
    if (!s.shipTo.stateCode) out.push("The ship-to state is missing.");
  }
  if (Math.abs(s.totals.roundOffPaise) > 9_999) out.push("The round-off is more than ₹99.99.");
  if (ewb) {
    const v = String(ewb.vehicleNo ?? "").replace(/[\s-]/g, "").toUpperCase();
    const t = String(ewb.transporterId ?? "").trim().toUpperCase();
    if (!v && !t) out.push("For the e-way bill, give the vehicle number, or the transporter's ID if they'll add the vehicle.");
    if (v && !VEHICLE.test(v)) out.push(`Vehicle number ${v} doesn't look right (e.g. HR45AB1234).`);
    if (t && !GSTIN.test(t) && !TRANSIN.test(t)) out.push("The transporter ID must be their 15-character GSTIN or TRANSIN.");
    const d = ewb.distanceKm ?? 0;
    if (!Number.isInteger(d) || d < 0 || d > 4000) out.push("Distance must be whole km from 0 to 4000 (0 = worked out from PIN codes).");
    const lr = String(ewb.lrNo ?? "").trim();
    const lrDate = String(ewb.lrDate ?? "").trim();
    if (lr && !LR_NO.test(lr)) out.push("The LR number can be at most 15 characters: letters, numbers, / and - only.");
    if (lr && !ISO_DAY.test(lrDate)) out.push("Give the LR date too.");
    if (!lr && lrDate) out.push("Give the LR number too, or clear the LR date.");
    if (lr && ISO_DAY.test(lrDate) && lrDate < s.invoiceDate) out.push("The LR date can't be before the invoice date.");
  }
  return out;
}

/** The e-invoice (INV-01 v1.1) for a sale; with `ewb`, the e-way bill is asked for in the same call. */
export function irnPayload(s: SaleForEInvoice, settings: Pick<EInvoiceSettings, "freightHsn">, ewb?: EwbInput | null): Record<string, unknown> {
  const inter = s.totals.supplyType === "INTER_STATE";
  const sa = s.seller.address ?? {};
  const ca = s.customer.address ?? {};
  const items: Record<string, unknown>[] = s.lines.map((l, i) => ({
    SlNo: String(i + 1),
    PrdDesc: clean(l.isService ? l.productName : `${l.productName} ${l.packLabel}`, 300),
    IsServc: l.isService ? "Y" : "N",
    HsnCd: String(l.hsnCode ?? "").replace(/\s/g, ""),
    Qty: l.packs,
    Unit: l.isService ? "OTH" : uqcForPack(l.packLabel),
    UnitPrice: rs(l.packPricePaise),
    TotAmt: rs(l.grossPaise),
    Discount: rs(l.discountPaise),
    AssAmt: rs(l.taxablePaise),
    GstRt: l.gstRateBp / 100,
    IgstAmt: rs(l.igstPaise),
    CgstAmt: rs(l.cgstPaise),
    SgstAmt: rs(l.sgstPaise),
    TotItemVal: rs(l.totalPaise),
  }));
  if (s.freight && s.freight.taxablePaise > 0) {
    items.push({
      SlNo: String(items.length + 1),
      PrdDesc: clean(s.charges && s.charges.length ? s.charges.map((c) => c.label).join(" + ") : "Freight", 300) || "Freight",
      IsServc: "Y",
      HsnCd: settings.freightHsn,
      Qty: 1,
      Unit: "OTH",
      UnitPrice: rs(s.freight.taxablePaise),
      TotAmt: rs(s.freight.taxablePaise),
      Discount: 0,
      AssAmt: rs(s.freight.taxablePaise),
      GstRt: s.freight.gstRateBp / 100,
      IgstAmt: rs(s.freight.igstPaise),
      CgstAmt: rs(s.freight.cgstPaise),
      SgstAmt: rs(s.freight.sgstPaise),
      TotItemVal: rs(s.freight.totalPaise),
    });
  }
  const out: Record<string, unknown> = {
    Version: "1.1",
    TranDtls: {TaxSch: "GST", SupTyp: "B2B", RegRev: "N", IgstOnIntra: "N"},
    DocDtls: {Typ: "INV", No: s.invoiceNo, Dt: ddmmyyyy(s.invoiceDate)},
    SellerDtls: {
      Gstin: s.seller.gstin,
      LglNm: clean(s.seller.legalName, 100),
      ...(s.seller.tradeName ? {TrdNm: clean(s.seller.tradeName, 100)} : {}),
      Addr1: clean(sa.line1, 100),
      ...(clean(sa.line2, 100).length >= 3 ? {Addr2: clean(sa.line2, 100)} : {}),
      Loc: clean(sa.city, 50),
      Pin: Number(pinOf(sa.pincode)),
      Stcd: s.seller.stateCode,
      ...(s.seller.phone && /^[0-9]{6,12}$/.test(s.seller.phone.replace(/\D/g, "").slice(-10)) ? {Ph: s.seller.phone.replace(/\D/g, "").slice(-10)} : {}),
      ...(s.seller.email ? {Em: clean(s.seller.email, 100)} : {}),
    },
    BuyerDtls: {
      Gstin: s.customer.gstin,
      LglNm: clean(s.customer.name, 100),
      Pos: s.placeOfSupply,
      Addr1: clean(ca.line1, 100),
      ...(clean(ca.line2, 100).length >= 3 ? {Addr2: clean(ca.line2, 100)} : {}),
      Loc: clean(ca.city, 50),
      Pin: Number(pinOf(ca.pincode)),
      Stcd: String(ca.stateCode ?? s.placeOfSupply),
    },
    ItemList: items,
    ValDtls: {
      AssVal: rs(s.totals.taxablePaise),
      CgstVal: inter ? 0 : rs(s.totals.cgstPaise),
      SgstVal: inter ? 0 : rs(s.totals.sgstPaise),
      IgstVal: inter ? rs(s.totals.igstPaise) : 0,
      RndOffAmt: rs(s.totals.roundOffPaise),
      TotInvVal: rs(s.totals.grandTotalPaise),
    },
  };
  if (s.shipTo) {
    const t = s.shipTo;
    out.ShipDtls = {
      ...(t.gstin ? {Gstin: t.gstin} : {}),
      LglNm: clean(t.name, 100),
      Addr1: clean(t.address, 100) || clean(t.city, 100),
      Loc: clean(t.city, 50) || clean(t.address, 50),
      Pin: Number(pinOf(t.pincode)),
      Stcd: String(t.stateCode ?? ""),
    };
  }
  if (ewb) out.EwbDtls = ewbDetails(ewb);
  return out;
}

function ewbDetails(ewb: EwbInput): Record<string, unknown> {
  const v = String(ewb.vehicleNo ?? "").replace(/[\s-]/g, "").toUpperCase();
  const t = String(ewb.transporterId ?? "").trim().toUpperCase();
  const lr = String(ewb.lrNo ?? "").trim().toUpperCase();
  const lrDate = String(ewb.lrDate ?? "").trim();
  return {
    ...(t ? {TransId: t} : {}),
    ...(clean(ewb.transporterName, 100) ? {TransName: clean(ewb.transporterName, 100)} : {}),
    Distance: ewb.distanceKm ?? 0,
    ...(v || lr ? {TransMode: "1"} : {}),
    ...(lr && ISO_DAY.test(lrDate) ? {TransDocNo: lr, TransDocDt: ddmmyyyy(lrDate)} : {}),
    ...(v ? {VehNo: v, VehType: "R"} : {}),
  };
}

/** E-way bill for an IRN already made (NIC GenerateEWBByIRN). */
export function ewbByIrnPayload(irn: string, ewb: EwbInput): Record<string, unknown> {
  return {Irn: irn, ...ewbDetails(ewb)};
}

/** Cancel reasons the portal takes: 1 duplicate, 2 data entry mistake, 3 order cancelled, 4 other. */
export type CancelReason = "1" | "2" | "3" | "4";
export const CANCEL_REASON_TEXT: Record<CancelReason, string> = {"1": "Duplicate", "2": "Data entry mistake", "3": "Order cancelled", "4": "Other"};
export const cancelIrnPayload = (irn: string, reason: CancelReason, remark: string) => ({Irn: irn, CnlRsn: reason, CnlRem: clean(remark, 100) || CANCEL_REASON_TEXT[reason]});
/** The e-way bill portal numbers its reasons differently: 1 duplicate, 2 order cancelled, 3 data entry mistake, 4 other. */
export const cancelEwbPayload = (ewbNo: string, reason: CancelReason, remark: string) => ({
  ewbNo: Number(ewbNo),
  cancelRsnCode: ({"1": 1, "2": 3, "3": 2, "4": 4} as const)[reason],
  cancelRmrk: clean(remark, 50) || CANCEL_REASON_TEXT[reason],
});

export interface IrnResult {
  irn: string;
  ackNo: string;
  ackDate: string;
  signedQr: string;
  signedInvoice: string | null;
  ewbNo: string | null;
  ewbDate: string | null;
  ewbValidTill: string | null;
}

/** Finds a field anywhere in the provider's answer (they relay the portal's answer, sometimes nested or as a JSON string). */
function find(x: unknown, names: string[], depth = 0): unknown {
  if (depth > 5 || x === null || x === undefined) return undefined;
  if (typeof x === "string" && depth > 0 && x.trim().startsWith("{")) {
    try {
      return find(JSON.parse(x), names, depth + 1);
    } catch {
      return undefined;
    }
  }
  if (typeof x !== "object") return undefined;
  const o = x as Record<string, unknown>;
  for (const k of Object.keys(o)) if (names.some((n) => n.toLowerCase() === k.toLowerCase()) && o[k] !== null && o[k] !== "") return o[k];
  for (const v of Object.values(o)) {
    const f = find(v, names, depth + 1);
    if (f !== undefined) return f;
  }
  return undefined;
}

const str = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v));

/** The IRN and its parts from the portal's answer; null when there's no IRN in it. */
export function parseIrnResult(data: unknown): IrnResult | null {
  const irn = str(find(data, ["Irn"]));
  if (!irn || irn.length < 20) return null;
  return {
    irn,
    ackNo: str(find(data, ["AckNo"])) ?? "",
    ackDate: str(find(data, ["AckDt", "AckDate"])) ?? "",
    signedQr: str(find(data, ["SignedQRCode", "SignedQrCode"])) ?? "",
    signedInvoice: str(find(data, ["SignedInvoice"])),
    ewbNo: str(find(data, ["EwbNo", "ewayBillNo"])),
    ewbDate: str(find(data, ["EwbDt", "ewayBillDate"])),
    ewbValidTill: str(find(data, ["EwbValidTill", "validUpto"])),
  };
}

/** The e-way bill from an answer (EWB by IRN). */
export function parseEwbResult(data: unknown): {ewbNo: string; ewbDate: string | null; ewbValidTill: string | null} | null {
  const ewbNo = str(find(data, ["EwbNo", "ewayBillNo", "ewbNo"]));
  if (!ewbNo) return null;
  return {ewbNo, ewbDate: str(find(data, ["EwbDt", "ewayBillDate"])), ewbValidTill: str(find(data, ["EwbValidTill", "validUpto"]))};
}

/** What the portal's signed QR (a JWT) says about the invoice; null when it can't be read. */
export interface QrClaims {buyerGstin: string | null; docNo: string | null; docDate: string | null; total: number | null}
export function qrClaims(signedQr: string | null | undefined): QrClaims | null {
  const part = String(signedQr ?? "").split(".")[1];
  if (!part) return null;
  try {
    const body = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
    const d = (typeof body.data === "string" ? JSON.parse(body.data) : (body.data ?? body)) as Record<string, unknown>;
    const total = Number(d.TotInvVal);
    return {
      buyerGstin: str(d.BuyerGstin)?.toUpperCase() ?? null,
      docNo: str(d.DocNo),
      docDate: str(d.DocDt),
      total: Number.isFinite(total) && d.TotInvVal !== undefined && d.TotInvVal !== null ? total : null,
    };
  } catch {
    return null;
  }
}

/**
 * An IRN found on the portal under this invoice's number (after "2150 Duplicate IRN", or by
 * Check status) — is it really this invoice? The number may have been used this financial year
 * by other billing software (Technofluid already e-invoices elsewhere, Dec 2026). Null = it is;
 * otherwise the plain-language reason it isn't (or can't be confirmed).
 */
export function notThisInvoice(s: SaleForEInvoice, signedQr: string | null | undefined): string | null {
  const c = qrClaims(signedQr);
  const reuse = "This invoice can't use that number: change the invoice to get a new number, and make sure the other software uses a different number series.";
  if (!c || (!c.buyerGstin && c.total === null)) {
    return `Invoice number ${s.invoiceNo} already has an e-invoice on the portal, and the app couldn't confirm it is this invoice. Look it up on the e-invoice portal (Search → e-Invoice by document). If it's a different invoice: ${reuse}`;
  }
  const buyer = String(s.customer.gstin ?? "").toUpperCase();
  const differs =
    (c.buyerGstin !== null && c.buyerGstin !== buyer) ||
    (c.total !== null && Math.abs(c.total - rs(s.totals.grandTotalPaise)) > 1) ||
    (c.docDate !== null && c.docDate !== ddmmyyyy(s.invoiceDate));
  if (!differs) return null;
  const what = [c.buyerGstin ? `buyer ${c.buyerGstin}` : null, c.total !== null ? `total ₹${c.total.toFixed(2)}` : null, c.docDate ? `dated ${c.docDate}` : null].filter(Boolean).join(", ");
  return `Invoice number ${s.invoiceNo} was already e-invoiced for a different invoice (${what}). Most likely in your other billing software. ${reuse}`;
}

/** Portal error number in a message ("2150 : Duplicate IRN" → "2150"). */
export const portalCode = (message: string): string | null => message.match(/\b(\d{4})\b/)?.[1] ?? null;
