import { ChevronRight, Plus, ShieldCheck, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { RIGHTS, RIGHT_GROUPS, RIGHT_INFO, daysLabel } from "@technofluid/core";
import { Badge, Button, EmptyState, ErrorState, LoadingState, Page, PageHeader, SearchInput, Table, Tabs, Td, Th, Tr } from "@/components/ui";
import { useOfficeAccounts, useOfficeRoles } from "@/hooks/useTeam";
import type { OfficeAccount, OfficeRoleRow } from "@/services/teamService";
import { AccountDialog } from "./AccountDialog";
import { RoleDialog } from "./RoleDialog";

/**
 * Accounts & roles (Admin only; Sharnya, 22 Dec 2026 — "as in Humble Campaign"): who can sign
 * in to Technofluid Office, and what each person can do. Accounts get a role plus any extra
 * rights; a role is a named set of rights with the days limits for cancelling.
 */
export function TeamScreen() {
  const [tab, setTab] = useState<"accounts" | "roles">("accounts");
  const accounts = useOfficeAccounts();
  const roles = useOfficeRoles();
  const [editingAccount, setEditingAccount] = useState<OfficeAccount | "new" | null>(null);
  const [editingRole, setEditingRole] = useState<OfficeRoleRow | "new" | null>(null);

  const holders = useMemo(() => {
    const m = new Map<string, number>();
    if (accounts.status === "ready") for (const a of accounts.data) if (a.active) m.set(a.role, (m.get(a.role) ?? 0) + 1);
    return m;
  }, [accounts]);
  const roleList = roles.status === "ready" ? roles.data : [];

  return (
    <Page>
      <PageHeader
        title="Accounts & roles"
        subtitle="Who can sign in to Technofluid Office, and what each person can do."
        actions={
          tab === "accounts" ? (
            <Button variant="primary" icon={<Plus />} onClick={() => setEditingAccount("new")} disabled={roles.status !== "ready"}>
              Add account
            </Button>
          ) : (
            <Button variant="primary" icon={<Plus />} onClick={() => setEditingRole("new")}>
              New role
            </Button>
          )
        }
      />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={setTab}
        options={[
          ["accounts", "Accounts", accounts.status === "ready" ? accounts.data.length : undefined],
          ["roles", "Roles", roles.status === "ready" ? roles.data.length : undefined],
        ]}
      />
      {tab === "accounts" ? <AccountsTab accounts={accounts} roles={roleList} onOpen={setEditingAccount} /> : <RolesTab roles={roles} holders={holders} onOpen={setEditingRole} />}

      {editingAccount ? <AccountDialog account={editingAccount === "new" ? null : editingAccount} roles={roleList} onClose={() => setEditingAccount(null)} /> : null}
      {editingRole ? <RoleDialog role={editingRole === "new" ? null : editingRole} holders={editingRole === "new" ? 0 : (holders.get(editingRole.id) ?? 0)} onClose={() => setEditingRole(null)} /> : null}
    </Page>
  );
}

function AccountsTab({
  accounts,
  roles,
  onOpen,
}: {
  accounts: ReturnType<typeof useOfficeAccounts>;
  roles: OfficeRoleRow[];
  onOpen: (a: OfficeAccount) => void;
}) {
  const [q, setQ] = useState("");
  if (accounts.status === "loading") return <LoadingState />;
  if (accounts.status === "error") return <ErrorState>{accounts.message}</ErrorState>;
  const roleName = new Map(roles.map((r) => [r.id, r.name]));
  const needle = q.trim().toLowerCase();
  const shown = accounts.data.filter((a) => !needle || a.name.toLowerCase().includes(needle) || a.email.toLowerCase().includes(needle));
  return (
    <>
      <div className="mb-3 max-w-sm">
        <SearchInput value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} placeholder="Search by name or email" aria-label="Search accounts" />
      </div>
      {!shown.length ? (
        <EmptyState icon={<Users />} title={needle ? "No account matches" : "No accounts yet"} />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Person</Th>
              <Th>Role</Th>
              <Th>Phone</Th>
              <Th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <Tr key={a.uid} onOpen={() => onOpen(a)}>
                <Td>
                  <p className="font-medium text-ink">{a.name}</p>
                  <p className="text-caption text-ink-muted">{a.email}</p>
                </Td>
                <Td>
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {roleName.get(a.role) ?? <span className="text-ink-muted">Role removed</span>}
                    {a.extraRights.length ? <span className="text-caption text-ink-muted">+ {a.extraRights.length} extra right{a.extraRights.length === 1 ? "" : "s"}</span> : null}
                    {!a.active ? <Badge tone="danger">Switched off</Badge> : null}
                  </span>
                </Td>
                <Td muted className="num">
                  {a.phone || "—"}
                </Td>
                <Td>
                  <ChevronRight className="size-4 text-ink-faint" aria-hidden />
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </>
  );
}

function RolesTab({ roles, holders, onOpen }: { roles: ReturnType<typeof useOfficeRoles>; holders: Map<string, number>; onOpen: (r: OfficeRoleRow) => void }) {
  if (roles.status === "loading") return <LoadingState />;
  if (roles.status === "error") return <ErrorState>{roles.message}</ErrorState>;
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {roles.data.map((r) => (
        <li key={r.id}>
          <RoleCard role={r} holders={holders.get(r.id) ?? 0} onOpen={r.fixed ? null : () => onOpen(r)} />
        </li>
      ))}
    </ul>
  );
}

/** One role: name, how many hold it, its limits, and its rights by what they cover. */
function RoleCard({ role, holders, onOpen }: { role: OfficeRoleRow; holders: number; onOpen: (() => void) | null }) {
  const held = new Set(role.rights);
  const count = role.fixed ? RIGHTS.length : RIGHTS.filter((r) => held.has(r)).length;
  return (
    <button
      type="button"
      onClick={onOpen ?? undefined}
      disabled={!onOpen}
      className={`group flex h-full w-full flex-col overflow-hidden rounded-sheet border border-line bg-surface text-left transition-colors ${onOpen ? "hover:border-accent" : "cursor-default"}`}
    >
      <span className="flex w-full items-center gap-3 border-b border-line-row px-5 py-4">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-accent-50 text-accent">
          <ShieldCheck className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-title font-semibold text-ink">{role.name}</span>
          <span className="num block text-caption text-ink-muted">
            {count} of {RIGHTS.length} rights{role.builtIn ? " · built in" : ""}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 rounded-badge bg-surface-alt px-2 py-0.5 text-caption font-medium text-ink-muted">
          <Users className="size-3.5" aria-hidden /> {holders}
        </span>
      </span>
      <span className="flex flex-1 flex-col gap-3 px-5 py-4">
        {role.fixed ? (
          <span className="text-label text-ink-muted">Every right, no time limits, plus accounts & roles, companies and settings. Can't be changed.</span>
        ) : (
          <>
            {held.has("salesChange") || held.has("purchasesChange") ? (
              <span className="text-label text-ink-muted">
                {held.has("salesChange") ? <>Cancel sales: <span className="font-medium text-ink">{daysLabel(role.saleChangeDays)}</span></> : null}
                {held.has("salesChange") && held.has("purchasesChange") ? " · " : null}
                {held.has("purchasesChange") ? <>Cancel purchases: <span className="font-medium text-ink">{daysLabel(role.purchaseChangeDays)}</span></> : null}
              </span>
            ) : null}
            {!count ? <span className="text-label text-ink-faint">No rights yet</span> : null}
            {RIGHT_GROUPS.map((g) => {
              const mine = g.rights.filter((r) => held.has(r));
              if (!mine.length) return null;
              return (
                <span key={g.label} className="flex flex-col gap-1.5">
                  <span className="text-2xs font-semibold tracking-wide text-ink-subtle uppercase">{g.label}</span>
                  <span className="flex flex-wrap gap-1.5">
                    {mine.map((r) => (
                      <span key={r} className="inline-flex items-center rounded-badge bg-surface-alt px-2 py-0.5 text-caption font-medium text-ink">
                        {RIGHT_INFO[r].label}
                      </span>
                    ))}
                  </span>
                </span>
              );
            })}
          </>
        )}
      </span>
      {onOpen ? (
        <span className="flex items-center justify-end gap-1 border-t border-line-row px-5 py-2.5 text-caption font-medium text-ink-muted group-hover:text-accent">
          Change role <ChevronRight className="size-4" aria-hidden />
        </span>
      ) : null}
    </button>
  );
}
