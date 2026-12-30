import { Copy, Dices, MessageCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { MIN_LOGIN_PASSWORD, loginMessage, whatsAppChatUrl, type AccountDetails, type DetailErrors } from "@technofluid/core";
import { Badge, Banner, Button, Dialog, Field, FormError, IconButton, Input } from "@/components/ui";
import { WEBSITE_LOGIN_URL, approveWebsiteAccount, removeWebsiteAccount, setWebsiteLoginActive, type ApprovedCustomer } from "@/services/websiteAccountService";

export const EMPTY_DETAILS: AccountDetails = { name: "", phone: "", email: "", gstNumber: "", address: "", pincode: "" };

/** Pending / Active / Switched off. */
export function AccountStatusBadge({ status, isActive }: { status: "pending" | "approved"; isActive: boolean }) {
  if (status === "pending") return <Badge tone="warning">Waiting for approval</Badge>;
  return isActive ? <Badge tone="success">Active</Badge> : <Badge tone="neutral">Switched off</Badge>;
}

/** Name, mobile, email (the login ID), GSTIN, address and PIN code. */
export function DetailsFields({
  value,
  onChange,
  errors,
  emailLocked,
  idPrefix,
  nameLabel = "Name",
}: {
  value: AccountDetails;
  onChange: (v: AccountDetails) => void;
  errors: DetailErrors;
  /** Approved: the email is their login ID and can't change. */
  emailLocked: boolean;
  idPrefix: string;
  /** e.g. "Dealer name" (as on the website). */
  nameLabel?: string;
}) {
  const set = (k: keyof AccountDetails) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={nameLabel} htmlFor={`${idPrefix}-name`} error={errors.name}>
        <Input id={`${idPrefix}-name`} value={value.name} onChange={set("name")} maxLength={120} invalid={Boolean(errors.name)} />
      </Field>
      <Field label="Mobile number" htmlFor={`${idPrefix}-phone`} error={errors.phone}>
        <Input id={`${idPrefix}-phone`} value={value.phone} onChange={(e) => onChange({ ...value, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })} placeholder="98765 43210" inputMode="numeric" leading={<span className="text-label text-ink-muted">+91</span>} leadingWide invalid={Boolean(errors.phone)} />
      </Field>
      <Field label="Email (login ID)" htmlFor={`${idPrefix}-email`} error={errors.email} help={emailLocked ? "This is their login, so it can't be changed here." : undefined}>
        <Input id={`${idPrefix}-email`} value={value.email} onChange={set("email")} type="email" autoComplete="off" spellCheck={false} disabled={emailLocked} invalid={Boolean(errors.email)} />
      </Field>
      <Field label="GSTIN" htmlFor={`${idPrefix}-gst`} error={errors.gstNumber} optional>
        <Input id={`${idPrefix}-gst`} value={value.gstNumber} onChange={(e) => onChange({ ...value, gstNumber: e.target.value.toUpperCase() })} maxLength={15} spellCheck={false} className="num" invalid={Boolean(errors.gstNumber)} />
      </Field>
      <Field label="Address" htmlFor={`${idPrefix}-address`} error={errors.address} optional>
        <Input id={`${idPrefix}-address`} value={value.address} onChange={set("address")} maxLength={300} invalid={Boolean(errors.address)} />
      </Field>
      <Field label="PIN code" htmlFor={`${idPrefix}-pin`} error={errors.pincode} optional>
        <Input id={`${idPrefix}-pin`} value={value.pincode} onChange={(e) => onChange({ ...value, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) })} placeholder="132001" inputMode="numeric" className="num" invalid={Boolean(errors.pincode)} />
      </Field>
    </div>
  );
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
/** 10 characters with no look-alike letters (0/O, 1/l/I), easy to read out on WhatsApp. */
export function suggestPassword(): string {
  return [...crypto.getRandomValues(new Uint32Array(10))].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}

export function PasswordField({ id, value, onChange, help }: { id: string; value: string; onChange: (v: string) => void; help?: string }) {
  const tooShort = value.length > 0 && (value.length < MIN_LOGIN_PASSWORD || /\s/.test(value));
  return (
    <Field label="Password" htmlFor={id} error={tooShort ? `At least ${MIN_LOGIN_PASSWORD} characters, no spaces.` : undefined} help={help}>
      <div className="flex gap-2">
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="new-password" spellCheck={false} className="num flex-1" data-1p-ignore data-lpignore="true" invalid={tooShort} />
        <IconButton label="Suggest another password" variant="secondary" onClick={() => onChange(suggestPassword())}>
          <Dices />
        </IconButton>
      </div>
    </Field>
  );
}

export const passwordOk = (p: string) => p.length >= MIN_LOGIN_PASSWORD && !/\s/.test(p);

/** The WhatsApp-ready login message, to copy, with a button that opens the chat. */
export function LoginMessage({ name, phone, loginId, password, lead }: { name: string; phone: string; loginId: string; password: string | null; lead?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const message = loginMessage({ name, loginUrl: WEBSITE_LOGIN_URL, loginId, password });
  const chat = whatsAppChatUrl(phone);
  return (
    <div className="space-y-3">
      <p className="text-body text-ink-muted">
        {lead ?? <>Copy this and send it to {name} on WhatsApp.</>}
        {password ? " The password isn't shown again after you close this." : null}
      </p>
      <pre className="selectable rounded-control border border-line bg-surface-alt p-3 font-sans text-body whitespace-pre-wrap text-ink">{message}</pre>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          icon={<Copy />}
          onClick={() => {
            void navigator.clipboard.writeText(message).then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy message"}
        </Button>
        {chat ? (
          <a href={chat} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-2 rounded-control border border-line bg-surface px-3 text-body font-medium text-ink shadow-control hover:bg-hover">
            <MessageCircle className="size-4" aria-hidden />
            Open WhatsApp chat
          </a>
        ) : (
          <span className="text-caption text-ink-subtle">No valid mobile number on record to open a chat.</span>
        )}
      </div>
    </div>
  );
}

/**
 * Approve a distributor or dealer: set a password (one is suggested) and make the login, then
 * send the login on WhatsApp. A distributor who signed up on the website keeps their own password.
 */
export function ApproveDialog({
  kind,
  id,
  name,
  phone,
  ownLogin,
  blocked,
  onClose,
}: {
  kind: "distributor" | "dealer";
  id: string;
  name: string;
  phone: string;
  ownLogin: boolean;
  /** Why it can't be approved yet (e.g. the dealer's distributor is still waiting). */
  blocked?: string | null;
  onClose: () => void;
}) {
  const [password, setPassword] = useState(suggestPassword);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ loginId: string; password: string | null; customer: ApprovedCustomer | null } | null>(null);

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await approveWebsiteAccount(kind, id, ownLogin ? null : password);
      setDone({ loginId: r.loginId, password: r.ownPassword ? null : password, customer: r.customer ?? null });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={done ? "Approved" : `Approve ${name}`}
      subtitle={done ? "Send the login on WhatsApp" : kind === "dealer" ? "Dealer" : "Distributor"}
      onClose={onClose}
      busy={busy}
      size="md"
      footer={
        done ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void approve()} loading={busy} disabled={Boolean(blocked) || (!ownLogin && !passwordOk(password))}>
              {ownLogin ? "Approve" : "Approve and make login"}
            </Button>
          </>
        )
      }
    >
      {done ? (
        <div className="space-y-3">
          <LoginMessage name={name} phone={phone} loginId={done.loginId} password={done.password} />
          <CustomerNote customer={done.customer} />
        </div>
      ) : (
        <>
          {blocked ? <Banner tone="warning">{blocked}</Banner> : null}
          {ownLogin ? (
            <p className="text-body text-ink-muted">{name} signed up on the website and chose their own password. Approving lets them sign in and order.</p>
          ) : (
            <>
              <p className="text-body text-ink-muted">This makes {name}&apos;s login. Their login ID is their email. A strong password is suggested; you can change it.</p>
              <PasswordField id="approve-password" value={password} onChange={setPassword} />
            </>
          )}
          {error ? <FormError>{error}</FormError> : null}
        </>
      )}
    </Dialog>
  );
}

/** The footer actions every account shares: switch the login off / on, and remove. */
export function useAccountActions(kind: "distributor" | "dealer" | "salesperson", id: string | null, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return {
    busy,
    error,
    setActive: (active: boolean) => (id ? run(() => setWebsiteLoginActive(id, active)) : Promise.resolve()),
    remove: () => (id ? run(() => removeWebsiteAccount(kind, id)) : Promise.resolve()),
  };
}

/** "Remove X?" — the login goes; the record is kept as removed so old orders keep the name. */
export function ConfirmRemove({ name, what, busy, error, onConfirm, onClose }: { name: string; what: string; busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog
      title={`Remove ${name}?`}
      danger
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep
          </Button>
          <Button variant="danger" onClick={onConfirm} loading={busy}>
            Remove {what}
          </Button>
        </>
      }
    >
      <p className="text-body text-ink">Their login is deleted and they can&apos;t sign in. Their old orders keep the name. This can&apos;t be undone; add them again if needed.</p>
      {error ? <FormError>{error}</FormError> : null}
    </Dialog>
  );
}

/** After approving a distributor: which customer in accounts their orders are billed to. */
export function CustomerNote({ customer }: { customer: ApprovedCustomer | null }) {
  if (!customer) return null;
  if (customer.how === "failed")
    return (
      <Banner tone="warning" title="Not linked to a customer in accounts yet">
        {customer.reason} Fix it, then use Customers & suppliers → ⋯ → Import website distributors.
      </Banner>
    );
  const said = customer.how === "created" ? `Added to accounts as customer “${customer.name}”.` : `Linked to the customer “${customer.name}” in accounts.`;
  return (
    <Banner tone="success" title={said}>
      Invoices for their website orders go to this customer.
      {customer.notes.length ? <span className="mt-1 block">To check: {customer.notes.join("; ")}.</span> : null}
    </Banner>
  );
}
