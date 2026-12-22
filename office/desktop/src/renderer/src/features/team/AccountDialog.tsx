import { Dices } from "lucide-react";
import { useState } from "react";
import type { Right } from "@technofluid/core";
import { Banner, Button, Dialog, Field, FormError, IconButton, Input, Select } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { createOfficeAccount, sendPasswordReset, updateOfficeAccount, type OfficeAccount, type OfficeRoleRow } from "@/services/teamService";
import { RightsPicker } from "./RightsPicker";

const MIN_PASSWORD = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A password made only when Generate is pressed; never filled in on its own. */
function generatePassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return [...crypto.getRandomValues(new Uint8Array(12))].map((b) => alphabet[b % alphabet.length]).join("");
}

/** Add a login, or change one: details, role, extra rights, password reset, switch off / on. */
export function AccountDialog({ account, roles, onClose }: { account: OfficeAccount | null; roles: OfficeRoleRow[]; onClose: () => void }) {
  const { user } = useStaff();
  const creating = !account;
  const self = account?.uid === user.uid;
  const [name, setName] = useState(account?.name ?? "");
  const [phone, setPhone] = useState(account?.phone ?? "");
  const [email, setEmail] = useState(account?.email ?? "");
  const [password, setPassword] = useState("");
  const [roleId, setRoleId] = useState(account?.role ?? (roles.find((r) => r.id === "accounts")?.id ?? roles[0]?.id ?? ""));
  const [extra, setExtra] = useState<Right[]>(account?.extraRights ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);

  const role = roles.find((r) => r.id === roleId);
  const isAdminRole = roleId === "admin";
  // Extra rights the role already gives aren't stored twice.
  const ownExtra = extra.filter((r) => !role?.rights.includes(r));

  async function save() {
    if (!name.trim()) return setError("Type the person's name.");
    if (creating && !EMAIL.test(email.trim())) return setError("Type a valid email address — they sign in with it.");
    if (creating && password.length < MIN_PASSWORD) return setError(`The password needs at least ${MIN_PASSWORD} characters.`);
    if (!role) return setError("Choose a role.");
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        await createOfficeAccount({ name, email, password, phone, role: roleId, extraRights: isAdminRole ? [] : ownExtra });
      } else {
        await updateOfficeAccount(account.uid, { name, phone, role: roleId, extraRights: isAdminRole ? [] : ownExtra }, { uid: user.uid });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
      setBusy(false);
    }
  }

  async function setActive(active: boolean) {
    if (!account) return;
    setBusy(true);
    setError(null);
    try {
      await updateOfficeAccount(account.uid, { active }, { uid: user.uid });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
      setBusy(false);
    }
  }

  async function reset() {
    if (!account?.email) return;
    setBusy(true);
    setError(null);
    try {
      await sendPasswordReset(account.email);
      setNotice(`A link to set a new password has been emailed to ${account.email}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={creating ? "Add account" : account.name}
      subtitle={creating ? "A login for Technofluid Office. Tell the person their email and password." : account.email}
      onClose={onClose}
      busy={busy}
      size="lg"
      footer={
        <>
          {!creating && !self ? (
            account.active ? (
              <Button variant="ghost" className="mr-auto text-danger" disabled={busy} onClick={() => setConfirmOff(true)}>
                Switch off login
              </Button>
            ) : (
              <Button variant="secondary" className="mr-auto" loading={busy} onClick={() => void setActive(true)}>
                Switch login back on
              </Button>
            )
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy}>
            {creating ? "Create account" : "Save"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="acc-name">
          <Input id="acc-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus={creating} />
        </Field>
        <Field label="Phone" htmlFor="acc-phone" optional>
          <Input id="acc-phone" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ]/g, ""))} inputMode="tel" maxLength={16} />
        </Field>
        {creating ? (
          <>
            <Field label="Email" htmlFor="acc-email" help="They sign in with this. It can't be changed later.">
              <Input id="acc-email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="off" spellCheck={false} />
            </Field>
            <Field label="Password" htmlFor="acc-password" help={`At least ${MIN_PASSWORD} characters. They can change it later with "Forgot password".`}>
              <div className="flex gap-2">
                <Input id="acc-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" spellCheck={false} className="num flex-1" data-1p-ignore data-lpignore="true" />
                <IconButton label="Make a password" variant="secondary" onClick={() => setPassword(generatePassword())}>
                  <Dices />
                </IconButton>
              </div>
            </Field>
          </>
        ) : null}
      </div>

      <Field label="Role" htmlFor="acc-role" help={self ? "You can't change your own role — another Admin has to." : "The rights come from the role. Change the role's rights on the Roles tab."}>
        <Select id="acc-role" value={roleId} onChange={(e) => setRoleId(e.target.value)} disabled={self}>
          {!role ? <option value={roleId}>Choose a role (theirs was removed)</option> : null}
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      </Field>

      {isAdminRole ? (
        <Banner tone="info">Admin can do everything, including adding accounts and changing roles. Give it only to the owners.</Banner>
      ) : (
        <div>
          <p className="mb-1 text-label font-semibold text-ink">Extra rights for this person</p>
          <p className="mb-3 text-caption text-ink-muted">On top of the role. Ticked and greyed = comes with the role.</p>
          <RightsPicker value={ownExtra} onChange={setExtra} fromRole={role?.rights ?? []} />
        </div>
      )}

      {!creating ? (
        <div className="flex items-center gap-3 rounded-control bg-surface-alt px-3 py-2.5">
          <p className="min-w-0 flex-1 text-label text-ink-muted">Forgot the password? Email them a link to set a new one.</p>
          <Button size="sm" onClick={() => void reset()} disabled={busy || !account.email}>
            Send reset email
          </Button>
        </div>
      ) : null}

      {confirmOff && account ? (
        <Banner
          tone="warning"
          title={`Switch off ${account.name}'s login?`}
          action={
            <Button size="sm" variant="danger" onClick={() => void setActive(false)} loading={busy}>
              Switch off
            </Button>
          }
        >
          They are signed out at once and can't sign in again until you switch it back on. Nothing they made is removed.
        </Banner>
      ) : null}
      {notice ? <Banner tone="success">{notice}</Banner> : null}
      {error ? <FormError>{error}</FormError> : null}
    </Dialog>
  );
}
