import { ExternalLink, ScanText, Sparkles, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReadBill } from "@technofluid/core";
import { Banner, Button, Dialog, Field, FormError, Input } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { ACCEPT_ATTR, ANTHROPIC_BILLING_URL, APPROX_INR_PER_USD, approxInr, readBillFile, recordAiRecharge, usd, watchAiWallet, type AiWallet } from "@/services/aiBillService";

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
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => watchAiWallet(setWallet, () => setWallet(null)), []);

  const left = wallet ? Math.max(0, Math.floor(wallet.balanceMicroUsd / wallet.perBillMicroUsd)) : null;
  const empty = wallet !== null && wallet.balanceMicroUsd <= 0;
  const low = wallet !== null && !empty && (left ?? 0) < 20;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const r = await readBillFile(file);
      onRead(r.reading);
      setDone(`Filled from ${file.name}${r.retried ? " (read twice to be sure)" : ""} — cost ${costText(r.costMicroUsd)}. Check every line before saving.`);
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
          <Button variant="primary" icon={<Sparkles />} loading={busy} disabled={empty} onClick={() => input.current?.click()} className="shrink-0">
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
            <Button size="sm" variant="ghost" onClick={() => setRecharging(true)} className="ml-auto">
              Recharge
            </Button>
          ) : null}
        </div>
      </div>
      {empty ? <Banner tone="warning">The AI credits are used up.{role === "admin" ? " Recharge to read bills again." : " Ask the Admin to recharge them."}</Banner> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {done ? <Banner tone="success">{done}</Banner> : null}
      {recharging ? <RechargeDialog onClose={() => setRecharging(false)} /> : null}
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
