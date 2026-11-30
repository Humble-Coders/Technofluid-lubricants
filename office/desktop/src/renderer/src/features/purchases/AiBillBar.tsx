import { ExternalLink, KeyRound, ScanText, Sparkles, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReadBill } from "@technofluid/core";
import { Banner, Button, Dialog, Field, FormError, Input } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { ACCEPT_ATTR, ANTHROPIC_BILLING_URL, ANTHROPIC_KEYS_URL, APPROX_INR_PER_USD, approxInr, readBillFile, recordAiRecharge, setAiKey, usd, watchAiWallet, type AiWallet } from "@/services/aiBillService";

/** A single bill costs a fraction of a cent — say it in paise, roughly. */
const costText = (micro: number) => {
  const paise = (micro / 1_000_000) * APPROX_INR_PER_USD * 100;
  return paise < 100 ? `about ${Math.max(1, Math.round(paise))} paise` : `about ₹${(paise / 100).toFixed(2)}`;
};

/**
 * "Fill from a bill" on New purchase: pick a photo or PDF of the supplier's bill and the AI
 * fills in the form (checked before saving). Shows the AI credits left — paid by the client
 * on their own Anthropic account — and roughly how many more bills they cover; Admin can
 * recharge from here.
 */
export function AiBillBar({ onRead }: { onRead: (reading: ReadBill) => void }) {
  const { role } = useStaff();
  const [wallet, setWallet] = useState<AiWallet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [recharging, setRecharging] = useState(false);
  const [keying, setKeying] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => watchAiWallet(setWallet, () => setWallet(null)), []);

  const left = wallet ? Math.max(0, Math.floor(wallet.balanceMicroUsd / wallet.perBillMicroUsd)) : null;
  const empty = wallet !== null && wallet.balanceMicroUsd <= 0;
  const noKey = wallet !== null && !wallet.keySet;
  const low = wallet !== null && !empty && (left ?? 0) < 20;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const r = await readBillFile(file);
      onRead(r.reading);
      setDone(`Filled from ${file.name} — cost ${costText(r.costMicroUsd)}. Check every line before saving.${r.check ? ` Note: the figures don't quite add up (${r.check}) — compare with the bill.` : ""}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="mb-5 space-y-2">
      <div className="rounded-sheet border border-accent/30 bg-accent-50 px-4 py-3">
        <div className="flex items-center gap-3">
          <ScanText className="size-5 shrink-0 text-accent" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-body font-medium text-ink">Have the bill as a photo or PDF?</p>
            <p className="text-label text-ink-muted">The AI reads it and fills in this form for you to check.</p>
          </div>
          <input ref={input} type="file" accept={ACCEPT_ATTR} className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
          <Button variant="primary" icon={<Sparkles />} loading={busy} disabled={empty || noKey} onClick={() => input.current?.click()} className="shrink-0">
            {busy ? "Reading the bill…" : "Fill from a bill"}
          </Button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-accent/20 pt-2 text-label text-ink-muted" title="Paid on your own Anthropic account">
          <Wallet className="size-4 shrink-0" aria-hidden />
          {wallet === null ? (
            <span>AI credits: …</span>
          ) : (
            <span className={empty ? "text-danger" : low ? "text-warning" : undefined}>
              AI credits left <strong className="num">{usd(wallet.balanceMicroUsd)}</strong> ({approxInr(wallet.balanceMicroUsd)}) · enough for about <strong className="num">{(left ?? 0).toLocaleString("en-IN")}</strong> bills
            </span>
          )}
          {role === "admin" ? (
            <span className="ml-auto flex items-center gap-1">
              <Button size="sm" variant="ghost" icon={<KeyRound />} onClick={() => setKeying(true)} title={wallet?.keySet ? `Key …${wallet.keyLast4 ?? ""}${wallet.keySetBy ? `, added by ${wallet.keySetBy}` : ""}` : "Add the Anthropic key"}>
                {wallet?.keySet ? `AI key …${wallet.keyLast4 ?? ""}` : "Add AI key"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRecharging(true)}>
                Recharge
              </Button>
            </span>
          ) : null}
        </div>
      </div>
      {noKey ? (
        <Banner tone="info">
          The AI needs the Anthropic key once.{" "}
          {role === "admin" ? (
            <button type="button" className="font-medium text-accent underline-offset-2 hover:underline" onClick={() => setKeying(true)}>
              Add the AI key
            </button>
          ) : (
            "Ask the Admin to add it."
          )}
        </Banner>
      ) : null}
      {empty && !noKey ? <Banner tone="warning">The AI credits are used up.{role === "admin" ? " Recharge to read bills again." : " Ask the Admin to recharge them."}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {done ? <Banner tone="success">{done}</Banner> : null}
      {recharging ? <RechargeDialog onClose={() => setRecharging(false)} /> : null}
      {keying ? <KeyDialog wallet={wallet} onClose={() => setKeying(false)} /> : null}
    </div>
  );
}

function RechargeDialog({ onClose }: { onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0 || Math.round(n * 100) !== n * 100) return setError("Enter the dollars added, like 5 or 12.50.");
    setBusy(true);
    setError(null);
    try {
      await recordAiRecharge(n, note);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Recharge AI credits"
      onClose={onClose}
      busy={busy}
      size="md"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            Add to the balance
          </Button>
        </>
      }
    >
      <ol className="list-decimal space-y-3 pl-5 text-body text-ink">
        <li>
          Add credit on Anthropic's billing page (sign in with your Anthropic account and pay by card):
          <div className="mt-1.5">
            <a href={ANTHROPIC_BILLING_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-accent hover:underline">
              Open Anthropic billing <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </div>
        </li>
        <li>Type below how many dollars you added, so the app's balance matches.</li>
      </ol>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Dollars added" htmlFor="ai-usd" help="Anthropic charges in US dollars.">
          <Input id="ai-usd" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="e.g. 10" autoFocus />
        </Field>
        <Field label="Note" htmlFor="ai-note" optional>
          <Input id="ai-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. Card top-up" />
        </Field>
      </div>
      {error ? <FormError>{error}</FormError> : null}
    </Dialog>
  );
}

/** Admin adds, changes or removes the client's Anthropic key — no help needed. */
function KeyDialog({ wallet, onClose }: { wallet: AiWallet | null; onClose: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await setAiKey(value);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={wallet?.keySet ? "Change the AI key" : "Add the AI key"}
      subtitle={wallet?.keySet ? `Now: …${wallet.keyLast4 ?? ""}${wallet.keySetBy ? `, added by ${wallet.keySetBy}` : ""}` : undefined}
      onClose={onClose}
      busy={busy}
      size="md"
      footer={
        <>
          {wallet?.keySet ? (
            <Button variant="ghost" onClick={() => void run(null)} disabled={busy} className="mr-auto text-danger">
              Remove the key
            </Button>
          ) : null}
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} disabled={!key.trim()} onClick={() => void run(key)}>
            Check and save
          </Button>
        </>
      }
    >
      <ol className="list-decimal space-y-3 pl-5 text-body text-ink">
        <li>
          Sign in to your Anthropic account and create an API key (it starts with <span className="font-mono">sk-ant-</span>):
          <div className="mt-1.5">
            <a href={ANTHROPIC_KEYS_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-accent hover:underline">
              Open Anthropic API keys <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </div>
        </li>
        <li>Copy it and paste it below. The app checks it with Anthropic before saving.</li>
      </ol>
      <Field label="API key" htmlFor="ai-key" help="Kept on the server only — no screen ever shows it again, just its last 4 characters.">
        <Input id="ai-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" autoFocus />
      </Field>
      {error ? <FormError>{error}</FormError> : null}
    </Dialog>
  );
}
