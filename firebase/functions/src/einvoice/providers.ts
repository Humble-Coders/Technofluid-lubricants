import * as crypto from "node:crypto";

/**
 * Who sends e-invoices and e-way bills to the government for us (a GSP). One shape for all, so
 * switching provider is one setting (Sharnya, 22 Dec 2026: API Sathi now, gstinapi.in later).
 * Every call answers either the portal's data, or a failure sorted into what to do about it:
 *  - input:     the portal / provider refused the data → fix it, don't retry as is
 *  - auth:      our API key or the GSP API user is wrong → Settings
 *  - balance:   the provider wallet is empty
 *  - transient: timeout, outage, rate limit → safe to try again (same idempotency key)
 */

export type ProviderFailure = {ok: false; kind: "input" | "auth" | "balance" | "transient"; message: string};
export type ProviderAnswer = {ok: true; data: unknown; test: boolean} | ProviderFailure;

export interface Credentials {
  gstin: string;
  username: string;
  password: string;
}

export interface EInvoiceProvider {
  readonly name: string;
  generateIrn(payload: object, idem: string): Promise<ProviderAnswer>;
  ewbByIrn(payload: object, idem: string): Promise<ProviderAnswer>;
  cancelIrn(payload: object, idem: string): Promise<ProviderAnswer>;
  cancelEwb(payload: object, idem: string): Promise<ProviderAnswer>;
  /** docDate dd/mm/yyyy. */
  irnByDoc(docType: string, docNo: string, docDate: string): Promise<ProviderAnswer>;
}

// ─── API Sathi (gateway over the Adaequare GSP) ─────────────────────────────────

const APISATHI = "https://apisathi.in/gw/v1";

/**
 * API Sathi (docs read 22 Dec 2026, apisathi.in/docs/products/…): POST {slug}/ with header
 * X-API-Key (test_… = mock answers, live_… = the portal). Body {gstin, username, password,
 * payload} relays the portal's own JSON; the lookups take query_string instead. Idempotency-Key
 * returns the same answer for 24 h with no second charge. Errors: {error: {code, message, reason?}}.
 */
export class ApiSathiProvider implements EInvoiceProvider {
  readonly name = "apisathi";
  private readonly test: boolean;
  constructor(private readonly apiKey: string, private readonly creds: Credentials, private readonly fetchImpl: typeof fetch = fetch) {
    this.test = apiKey.startsWith("test_");
  }

  private async post(slug: string, body: Record<string, unknown>, idem?: string): Promise<ProviderAnswer> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${APISATHI}/${slug}/`, {
        method: "POST",
        headers: {"X-API-Key": this.apiKey, "Content-Type": "application/json", ...(idem ? {"Idempotency-Key": idem} : {})},
        body: JSON.stringify({gstin: this.creds.gstin, username: this.creds.username, password: this.creds.password, ...body}),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      return {ok: false, kind: "transient", message: `Couldn't reach the e-invoice service (${e instanceof Error ? e.message : String(e)}).`};
    }
    let json: Record<string, unknown> | null = null;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      json = null;
    }
    if (res.ok && json && json.success !== false && !json.error) return {ok: true, data: json.data ?? json, test: this.test};
    const err = (json?.error ?? {}) as {code?: string; message?: string; reason?: string};
    const said = [err.reason, err.message, typeof json?.message === "string" ? json.message : null].filter(Boolean).join(" — ") || `HTTP ${res.status}`;
    const code = String(err.code ?? "");
    if (res.status === 401 || code === "INVALID_API_KEY") return {ok: false, kind: "auth", message: "The e-invoice API key isn't accepted — check it in Settings → E-invoice."};
    if (code === "VENDOR_AUTH_FAILED") return {ok: false, kind: "auth", message: `The GST portal didn't accept the API username / password — check them in Settings → E-invoice. (${said})`};
    if (res.status === 402 || code === "INSUFFICIENT_BALANCE") return {ok: false, kind: "balance", message: "The API Sathi wallet is empty — top it up, then try again."};
    if ([429, 502, 503, 504].includes(res.status) || /TIMEOUT|RATE_LIMITED|VENDOR_ERROR|NO_VENDOR/.test(code)) {
      return {ok: false, kind: "transient", message: `The e-invoice service is busy or down right now — try again in a few minutes. (${said})`};
    }
    return {ok: false, kind: "input", message: said};
  }

  generateIrn(payload: object, idem: string) {
    return this.post("einvoice-generate-irn-v1", {payload}, idem);
  }
  ewbByIrn(payload: object, idem: string) {
    return this.post("einvoice-generate-ewb-by-irn-v1", {payload}, idem);
  }
  cancelIrn(payload: object, idem: string) {
    return this.post("einvoice-cancel-irn-v1", {payload}, idem);
  }
  cancelEwb(payload: object, idem: string) {
    return this.post("einvoice-cancel-ewb-v1", {payload}, idem);
  }
  irnByDoc(docType: string, docNo: string, docDate: string) {
    const q = new URLSearchParams({doctype: docType, docnum: docNo, docdate: docDate}).toString();
    return this.post("einvoice-get-irn-by-doc-v1", {query_string: q});
  }
}

// ─── Fake (emulators / demo) ────────────────────────────────────────────────────

/** Answers like the portal, made up. Used in the emulators so the whole flow can be tried. */
export class FakeEInvoiceProvider implements EInvoiceProvider {
  readonly name = "fake";
  private static made = new Map<string, {irn: string; ackNo: string; ackDt: string; qr: string}>();
  private static ewbs = new Map<string, string>();

  private now() {
    return new Date().toISOString().replace("T", " ").slice(0, 19);
  }
  async generateIrn(payload: object): Promise<ProviderAnswer> {
    const p = payload as {DocDtls?: {No?: string; Dt?: string}; SellerDtls?: {Gstin?: string}; BuyerDtls?: {Gstin?: string}; ValDtls?: {TotInvVal?: number}; EwbDtls?: unknown; ItemList?: {HsnCd?: string}[]};
    if ((p.ItemList ?? []).some((i) => !/^[0-9]{4,8}$/.test(String(i.HsnCd ?? "")))) return {ok: false, kind: "input", message: "2176 : HSN code(s)-[] is invalid"};
    const key = `${p.SellerDtls?.Gstin}|${p.DocDtls?.No}`;
    const prev = FakeEInvoiceProvider.made.get(key);
    if (prev) return {ok: false, kind: "input", message: "2150 : Duplicate IRN"};
    const irn = crypto.createHash("sha256").update(key).digest("hex");
    // Shaped like the portal's signed QR: a JWT whose "data" is the invoice's key facts.
    const facts = {SellerGstin: p.SellerDtls?.Gstin, BuyerGstin: p.BuyerDtls?.Gstin, DocNo: p.DocDtls?.No, DocTyp: "INV", DocDt: p.DocDtls?.Dt, TotInvVal: p.ValDtls?.TotInvVal, ItemCnt: (p.ItemList ?? []).length, Irn: irn};
    const qr = `FAKE.${Buffer.from(JSON.stringify({data: JSON.stringify(facts), iss: "FAKE"})).toString("base64url")}.SIG`;
    const rec = {irn, ackNo: String(Date.now()).slice(-12).padStart(15, "1"), ackDt: this.now(), qr};
    FakeEInvoiceProvider.made.set(key, rec);
    const ewb = p.EwbDtls ? this.newEwb(irn) : null;
    return {ok: true, test: true, data: {Irn: rec.irn, AckNo: rec.ackNo, AckDt: rec.ackDt, SignedQRCode: rec.qr, SignedInvoice: "FAKE", ...(ewb ?? {})}};
  }
  private newEwb(irn: string) {
    const ewbNo = String(10_000_000_000_000 + Math.floor(Math.random() * 1e12)).slice(0, 14);
    FakeEInvoiceProvider.ewbs.set(irn, ewbNo);
    const till = new Date(Date.now() + 86_400_000).toISOString().replace("T", " ").slice(0, 19);
    return {EwbNo: ewbNo, EwbDt: this.now(), EwbValidTill: till};
  }
  async ewbByIrn(payload: object): Promise<ProviderAnswer> {
    const irn = String((payload as {Irn?: string}).Irn ?? "");
    if (FakeEInvoiceProvider.ewbs.has(irn)) return {ok: false, kind: "input", message: "4002 : E-way bill is already generated for this IRN"};
    return {ok: true, test: true, data: this.newEwb(irn)};
  }
  async cancelIrn(payload: object): Promise<ProviderAnswer> {
    const irn = String((payload as {Irn?: string}).Irn ?? "");
    for (const [k, v] of FakeEInvoiceProvider.made) if (v.irn === irn) FakeEInvoiceProvider.made.delete(k);
    return {ok: true, test: true, data: {Irn: irn, CancelDate: this.now()}};
  }
  async cancelEwb(payload: object): Promise<ProviderAnswer> {
    return {ok: true, test: true, data: {ewayBillNo: (payload as {ewbNo?: number}).ewbNo, cancelDate: this.now()}};
  }
  async irnByDoc(_t: string, docNo: string): Promise<ProviderAnswer> {
    for (const [k, v] of FakeEInvoiceProvider.made) if (k.endsWith(`|${docNo}`)) return {ok: true, test: true, data: {Irn: v.irn, AckNo: v.ackNo, AckDt: v.ackDt, SignedQRCode: v.qr}};
    return {ok: false, kind: "input", message: "2283 : IRN details cannot be provided as it is generated more than 2 days ago or not found"};
  }
}
