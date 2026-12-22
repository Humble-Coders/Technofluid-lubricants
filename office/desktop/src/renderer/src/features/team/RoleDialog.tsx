import { useState } from "react";
import { MAX_CHANGE_DAYS, type Right } from "@technofluid/core";
import { Banner, Button, Dialog, Field, FormError, Input } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { builtInDefaults, removeOfficeRole, saveOfficeRole, type OfficeRoleRow } from "@/services/teamService";
import { RightsPicker } from "./RightsPicker";

const daysText = (d: number | null) => (d === null ? "" : String(d));

/** Make a role, or change one: its name, rights, and the days limits for cancelling. */
export function RoleDialog({ role, holders, onClose }: { role: OfficeRoleRow | null; holders: number; onClose: () => void }) {
  const { user, profile } = useStaff();
  const creating = !role;
  const [name, setName] = useState(role?.name ?? "");
  const [rights, setRights] = useState<Right[]>(role?.rights ?? []);
  const [saleDays, setSaleDays] = useState(daysText(role ? role.saleChangeDays : 3));
  const [purchaseDays, setPurchaseDays] = useState(daysText(role ? role.purchaseChangeDays : 2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const parseDays = (t: string): number | null | "bad" => {
    const v = t.trim();
    if (!v) return null;
    if (!/^\d+$/.test(v)) return "bad";
    const n = Number(v);
    return n > MAX_CHANGE_DAYS ? "bad" : n;
  };

  async function save() {
    const sale = parseDays(saleDays);
    const purchase = parseDays(purchaseDays);
    if (!name.trim()) return setError("Give the role a name.");
    if (sale === "bad" || purchase === "bad") return setError(`Days must be a whole number from 0 to ${MAX_CHANGE_DAYS}, or empty for no limit.`);
    setBusy(true);
    setError(null);
    try {
      await saveOfficeRole(role?.id ?? null, { name, rights, saleChangeDays: sale, purchaseChangeDays: purchase }, { uid: user.uid, name: profile.name });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
      setBusy(false);
    }
  }

  async function remove() {
    if (!role) return;
    setBusy(true);
    setError(null);
    try {
      await removeOfficeRole(role.id, { uid: user.uid, name: profile.name });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't remove. Try again.");
      setBusy(false);
    }
  }

  const defaults = role ? builtInDefaults(role.id) : null;
  const resetToDefault = () => {
    if (!defaults) return;
    setName(defaults.name);
    setRights([...defaults.rights]);
    setSaleDays(daysText(defaults.saleChangeDays));
    setPurchaseDays(daysText(defaults.purchaseChangeDays));
  };

  return (
    <Dialog
      title={creating ? "New role" : role.name}
      subtitle={creating ? "A set of rights you can give to many people at once." : holders === 1 ? "1 person has this role — a change reaches them straight away." : `${holders} people have this role — a change reaches them straight away.`}
      onClose={onClose}
      busy={busy}
      size="lg"
      footer={
        <>
          {!creating && !role.builtIn ? (
            <Button variant="ghost" className="mr-auto text-danger" disabled={busy} onClick={() => (holders ? setError(`Give the ${holders === 1 ? "person" : `${holders} people`} with this role another role first.`) : setConfirmRemove(true))}>
              Remove role
            </Button>
          ) : defaults ? (
            <Button variant="ghost" className="mr-auto" disabled={busy} onClick={resetToDefault}>
              Reset to default
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} loading={busy}>
            {creating ? "Create role" : "Save"}
          </Button>
        </>
      }
    >
      <Field label="Role name" htmlFor="role-name">
        <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus={creating} placeholder="e.g. Accountant" />
      </Field>

      <div>
        <p className="mb-2 text-label font-semibold text-ink">What this role can do</p>
        <RightsPicker value={rights} onChange={setRights} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Cancel sale invoices for (days)" htmlFor="role-sale-days" help={rights.includes("salesChange") ? "Days after the invoice is saved. Empty = no limit. After that, only an Admin can." : "Tick Cancel sale invoices to use this."}>
          <Input id="role-sale-days" value={saleDays} onChange={(e) => setSaleDays(e.target.value)} inputMode="numeric" className="num" disabled={!rights.includes("salesChange")} placeholder="No limit" />
        </Field>
        <Field label="Cancel purchase bills for (days)" htmlFor="role-purchase-days" help={rights.includes("purchasesChange") ? "Days after the bill is saved. Empty = no limit. After that, only an Admin can." : "Tick Cancel purchase bills to use this."}>
          <Input id="role-purchase-days" value={purchaseDays} onChange={(e) => setPurchaseDays(e.target.value)} inputMode="numeric" className="num" disabled={!rights.includes("purchasesChange")} placeholder="No limit" />
        </Field>
      </div>

      {confirmRemove ? (
        <Banner
          tone="warning"
          title={`Remove ${role?.name}?`}
          action={
            <Button size="sm" variant="danger" onClick={() => void remove()} loading={busy}>
              Remove
            </Button>
          }
        >
          Nobody has this role. It disappears from the list; you can make it again later.
        </Banner>
      ) : null}
      {error ? <FormError>{error}</FormError> : null}
    </Dialog>
  );
}
