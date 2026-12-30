import { Minus, Plus } from "lucide-react";
import { IconButton, Input } from "@/components/ui";

export const toInt = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);
export const cleanCount = (s: string) => s.replace(/\D/g, "").slice(0, 6);

/** − n + / max: whole packs from 0 to max. */
export function Stepper({ label, value, max, invalid, disabled, onChange }: { label: string; value: string; max: number; invalid?: boolean; disabled?: boolean; onChange: (v: string) => void }) {
  const n = toInt(value);
  const set = (v: number) => onChange(String(Math.min(max, Math.max(0, v))));
  return (
    <span className="inline-flex items-center gap-1">
      <IconButton label={`Fewer: ${label}`} size="sm" variant="secondary" onClick={() => set((Number.isNaN(n) ? 0 : n) - 1)} disabled={disabled || !(n > 0)}>
        <Minus />
      </IconButton>
      <Input aria-label={label} value={value} onChange={(e) => onChange(cleanCount(e.target.value))} inputMode="numeric" className="num w-14 text-center" invalid={invalid} disabled={disabled} />
      <IconButton label={`More: ${label}`} size="sm" variant="secondary" onClick={() => set((Number.isNaN(n) ? 0 : n) + 1)} disabled={disabled || n >= max}>
        <Plus />
      </IconButton>
      <span className="text-caption text-ink-subtle">/ {max}</span>
    </span>
  );
}
