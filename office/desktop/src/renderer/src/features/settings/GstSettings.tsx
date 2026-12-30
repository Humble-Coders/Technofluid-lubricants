import clsx from "clsx";
import { useEffect, useState } from "react";
import { Badge, Button, Field, FormError, Input, PasswordInput, Section, Switch } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { saveGstSettings, watchGstSettings, type GstProvider, type GstSettings as Settings } from "@/services/gstSettingsService";

/**
 * GST auto-fill (as on the website's Admin Settings): typing a GSTIN fills in the firm's name.
 * On/off, which service does the lookup, and its key. Keys are never shown again once saved.
 */
export function GstSettings() {
  const { user } = useStaff();
  const [saved, setSaved] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [appyKey, setAppyKey] = useState("");
  const [customKey, setCustomKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(
    () =>
      watchGstSettings(
        (s) => {
          setSaved(s);
          setDraft((d) => d ?? s);
        },
        (e) => setError(`Could not load settings. ${e.message}`),
      ),
    [],
  );

  if (!draft || !saved) return null;
  const set = (patch: Partial<Settings>) => setDraft({ ...draft, ...patch });
  const changed = JSON.stringify(draft) !== JSON.stringify(saved) || appyKey.trim() !== "" || customKey.trim() !== "";

  const save = async () => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await saveGstSettings(draft, { appyflowKey: appyKey, customKey }, { uid: user.uid });
      setAppyKey("");
      setCustomKey("");
      setDraft(null);
      setDone(true);
      setTimeout(() => setDone(false), 4000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const provider = (key: GstProvider, label: string, help: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={draft.provider === key}
      onClick={() => set({ provider: key })}
      className={clsx("flex-1 rounded-sheet border p-3 text-left transition-colors", draft.provider === key ? "border-accent bg-accent-50" : "border-line hover:bg-hover")}
    >
      <span className="block font-medium text-ink">{label}</span>
      <span className="block text-label text-ink-muted">{help}</span>
    </button>
  );

  return (
    <Section title="GST Auto-fill" className="border-t border-line-row pt-6" description="When turned on, typing a GST number fills in the firm name automatically. When turned off, everything is typed by hand.">
      <div className="flex items-center gap-3">
        <Badge tone={draft.enabled ? "success" : "neutral"}>{draft.enabled ? "Currently ON" : "Currently OFF"}</Badge>
        <Switch checked={draft.enabled} onChange={(v) => set({ enabled: v })} label="GST auto-fill" />
      </div>

      {draft.enabled ? (
        <div className="mt-5 space-y-5">
          <div>
            <p className="font-medium text-ink">Which service does the GST lookup?</p>
            <p className="mb-2 text-label text-ink-muted">Choose the service that provides firm details when a GST number is entered.</p>
            <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="GST lookup service">
              {provider("appyflow", "AppyFlow", "The default service. Already set up.")}
              {provider("custom", "Another service", "Use a different GST lookup service of your choice.")}
            </div>
          </div>

          {draft.provider === "appyflow" ? (
            <Field
              label="AppyFlow Secret Key"
              htmlFor="gst-appy"
              optional
              help="This is the password that connects the app to AppyFlow. You get this from your AppyFlow account. Leave it blank to keep using the existing key. Once saved, it is never shown again."
            >
              <PasswordInput id="gst-appy" value={appyKey} onChange={(e) => setAppyKey(e.target.value)} placeholder={draft.hasAppyflowKey ? "Key is set. Type to replace it" : "Enter the key from your AppyFlow account"} autoComplete="off" />
            </Field>
          ) : (
            <div className="space-y-3">
              <p className="text-label text-ink-muted">Enter the details from the GST service you signed up with. These are usually in the welcome email or the service&apos;s dashboard.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Service Name" htmlFor="gst-cname">
                  <Input id="gst-cname" value={draft.customName} onChange={(e) => set({ customName: e.target.value })} placeholder="e.g. Masters India" maxLength={60} />
                </Field>
                <Field label="Service Link" htmlFor="gst-clink">
                  <Input id="gst-clink" value={draft.customEndpoint} onChange={(e) => set({ customEndpoint: e.target.value })} placeholder="https://..." spellCheck={false} />
                </Field>
              </div>
              <Field label="Secret Key" htmlFor="gst-ckey" optional help="Leave it blank to keep the current key. Once saved, it is never shown again.">
                <PasswordInput id="gst-ckey" value={customKey} onChange={(e) => setCustomKey(e.target.value)} placeholder={draft.hasCustomKey ? "Key is set. Type to replace it" : "Provided by the service"} autoComplete="off" />
              </Field>
            </div>
          )}
        </div>
      ) : null}

      <div className="mt-4 flex items-center gap-3">
        <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!changed} title={changed ? undefined : "Nothing changed yet"}>
          Save Changes
        </Button>
        {done ? <span className="text-label text-success">Changes saved.</span> : null}
      </div>
      {error ? <FormError className="mt-3">{error}</FormError> : null}
    </Section>
  );
}
