import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Banner, Button, Checkbox, Field, FormError, Input, Section, Select } from "@/components/ui";
import { usingEmulators } from "@/lib/firebase";
import { saveEInvoiceSettings, watchEInvoiceSettings, type EInvoiceSettingsView } from "@/services/einvoiceService";

/**
 * Settings → E-invoice (Admin; 22 Dec 2026). The provider (API Sathi now), its API key, and the
 * GSP API user made on the government portals "Through GSP → Adaequare". The key and the password
 * go to the server and are never shown again — leave them empty to keep the saved ones.
 */
export function EInvoiceSettings() {
  const [view, setView] = useState<EInvoiceSettingsView | null | undefined>(undefined);
  useEffect(() => watchEInvoiceSettings(setView), []);
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<"apisathi" | "fake">("apisathi");
  const [gspUsername, setGspUsername] = useState("");
  const [gspPassword, setGspPassword] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [freightHsn, setFreightHsn] = useState("996511");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  useEffect(() => {
    if (view === undefined || loaded) return;
    if (view) {
      setEnabled(view.enabled);
      setProvider(view.provider);
      setGspUsername(view.gspUsername);
      setFreightHsn(view.freightHsn);
    } else if (usingEmulators) {
      setProvider("fake");
    }
    setLoaded(true);
  }, [view, loaded]);

  const save = async (test: boolean) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await saveEInvoiceSettings({ enabled, provider, gspUsername, gspPassword, apiKey, freightHsn, test });
      setGspPassword("");
      setApiKey("");
      if (!test) setResult("Saved.");
      else if (r.connection === "ok") setResult(r.test ? "Saved. Connected — with a TEST key (no real e-invoices)." : "Saved. Connected to the GST portal.");
      else if (r.connection === "incomplete") setError("Saved, but can't test yet: the API key, API username, password and the company GSTIN are all needed.");
      else setError(`Saved, but the connection failed: ${r.message ?? r.connection}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="E-invoice & e-way bill"
      description="GST e-invoices (IRN + QR) and e-way bills from the invoice screen, through API Sathi (GSP: Adaequare)."
      className="mt-12"
    >
      <div className="max-w-2xl space-y-4">
        {view ? (
          <p className="flex flex-wrap items-center gap-2 text-label text-ink-muted">
            {view.enabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}
            {view.hasApiKey ? <Badge tone={view.apiKeyMode === "live" ? "success" : "warning"}>{view.apiKeyMode === "live" ? "LIVE key saved" : "TEST key saved"}</Badge> : <Badge tone="warning">No API key</Badge>}
            {view.hasPassword ? <Badge tone="success">API password saved</Badge> : <Badge tone="warning">No API password</Badge>}
          </p>
        ) : null}
        <Banner tone="info" title="One-time set-up on the government portals (by the person with the GST registered mobile)">
          On einvoice1.gst.gov.in: API Registration → User Credentials → Create API User → <b>Through GSP → Adaequare</b>, and on ewaybillgst.gov.in: Registration → For GSP → <b>Adaequare</b>. Use the same API username and password on both, and type them below.
        </Banner>
        <Checkbox checked={enabled} onChange={(e) => setEnabled(e.target.checked)} label="E-invoicing is on (shows Make e-invoice on invoices)" />
        {usingEmulators ? (
          <Field label="Service" htmlFor="ein-provider" help="Test data only: the made-up service answers like the portal.">
            <Select id="ein-provider" value={provider} onChange={(e) => setProvider(e.target.value as "apisathi" | "fake")}>
              <option value="fake">Made-up (test data)</option>
              <option value="apisathi">API Sathi</option>
            </Select>
          </Field>
        ) : null}
        <Field label="API Sathi key" htmlFor="ein-key" help={view?.hasApiKey ? "Saved — leave empty to keep it. Starts with live_ (or test_ for trying)." : "From your API Sathi dashboard. Starts with live_ (or test_ for trying)."}>
          <Input id="ein-key" value={apiKey} onChange={(e) => setApiKey(e.target.value)} type="password" autoComplete="off" placeholder={view?.hasApiKey ? "•••••••• (saved)" : "live_…"} data-1p-ignore data-lpignore="true" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="GST portal API username" htmlFor="ein-user" help="The API user made 'Through GSP' — not the normal GST login.">
            <Input id="ein-user" value={gspUsername} onChange={(e) => setGspUsername(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="GST portal API password" htmlFor="ein-pass" help={view?.hasPassword ? "Saved — leave empty to keep it." : undefined}>
            <Input id="ein-pass" value={gspPassword} onChange={(e) => setGspPassword(e.target.value)} type="password" autoComplete="new-password" placeholder={view?.hasPassword ? "•••••••• (saved)" : ""} data-1p-ignore data-lpignore="true" />
          </Field>
        </div>
        <Field label="Freight code (SAC)" htmlFor="ein-freight" help="Freight is sent as its own line with this code. 996511 = goods transport by road — confirm with your CA.">
          <Input id="ein-freight" value={freightHsn} onChange={(e) => setFreightHsn(e.target.value)} inputMode="numeric" maxLength={8} className="num w-40" />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" loading={busy} onClick={() => void save(false)}>
            Save
          </Button>
          <Button loading={busy} onClick={() => void save(true)} disabled={provider === "fake"}>
            Save and test connection
          </Button>
          {result ? (
            <span className="inline-flex items-center gap-1 text-label text-success">
              <Check className="size-4" aria-hidden /> {result}
            </span>
          ) : null}
        </div>
        {error ? <FormError>{error}</FormError> : null}
      </div>
    </Section>
  );
}
