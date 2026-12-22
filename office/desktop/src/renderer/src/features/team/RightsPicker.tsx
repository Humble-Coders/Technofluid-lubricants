import { RIGHT_GROUPS, RIGHT_INFO, type Right } from "@technofluid/core";

/**
 * Tick the rights to give, grouped by what they cover (as in Humble Campaign). Rights that
 * already come from the person's role show ticked and fixed.
 */
export function RightsPicker({
  value,
  onChange,
  fromRole = [],
  disabled = false,
}: {
  value: readonly Right[];
  onChange: (rights: Right[]) => void;
  fromRole?: readonly Right[];
  disabled?: boolean;
}) {
  const inherited = new Set(fromRole);
  const own = new Set(value);
  return (
    <div className="space-y-4">
      {RIGHT_GROUPS.map((g) => (
        <fieldset key={g.label}>
          <legend className="mb-1 text-caption font-semibold tracking-wide text-ink-subtle uppercase">{g.label}</legend>
          <ul className="grid gap-x-4 sm:grid-cols-2">
            {g.rights.map((r) => {
              const viaRole = inherited.has(r);
              const checked = viaRole || own.has(r);
              const locked = disabled || viaRole;
              return (
                <li key={r}>
                  <label className={`flex items-start gap-2.5 rounded-control px-2 py-1.5 ${locked ? "cursor-default opacity-70" : "cursor-pointer hover:bg-surface-alt"}`}>
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 shrink-0 rounded border-line-strong accent-accent"
                      checked={checked}
                      disabled={locked}
                      onChange={(e) => onChange(e.target.checked ? [...own, r] : [...own].filter((x) => x !== r))}
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="text-body font-medium text-ink">{RIGHT_INFO[r].label}</span>
                      <span className="text-caption text-ink-muted">{viaRole ? "Comes with the role" : RIGHT_INFO[r].help}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}
