import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { IconButton, Input } from "@/components/ui";

export const toInt = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);
export const cleanCount = (s: string) => s.replace(/\D/g, "").slice(0, 6);

/**
 * − n + / max: whole packs from 0 to max. Typing more than max stops at max and says so
 * (Sharnya, 30 Dec 2026).
 */
export function Stepper({ label, value, max, invalid, disabled, onChange }: { label: string; value: string; max: number; invalid?: boolean; disabled?: boolean; onChange: (v: string) => void }) {
  const n = toInt(value);
  const [over, setOver] = useState(false);
  const set = (v: number) => {
    setOver(false);
    onChange(String(Math.min(max, Math.max(0, v))));
  };
  const type = (raw: string) => {
    const t = cleanCount(raw);
    const big = t !== "" && Number(t) > max;
    setOver(big);
    onChange(big ? String(max) : t);
  };
  return (
    <span className="inline-flex items-center gap-1">
      <IconButton label={`Fewer: ${label}`} size="sm" variant="secondary" onClick={() => set((Number.isNaN(n) ? 0 : n) - 1)} disabled={disabled || !(n > 0)}>
        <Minus />
      </IconButton>
      <Input aria-label={label} value={value} onChange={(e) => type(e.target.value)} onBlur={() => setOver(false)} inputMode="numeric" className="num w-14 text-center" invalid={invalid} disabled={disabled} />
      <IconButton label={`More: ${label}`} size="sm" variant="secondary" onClick={() => set((Number.isNaN(n) ? 0 : n) + 1)} disabled={disabled || n >= max}>
        <Plus />
      </IconButton>
      {over ? (
        <span role="status" className="text-caption font-medium text-danger">
          Max {max}
        </span>
      ) : (
        <span className="text-caption text-ink-subtle">/ {max}</span>
      )}
    </span>
  );
}
