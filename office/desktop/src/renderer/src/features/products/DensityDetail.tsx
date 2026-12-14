import { useState } from "react";
import { DENSITY_SOURCE_LABEL, type Density } from "@technofluid/core";
import { Button, Input } from "@/components/ui";

/**
 * A product's, premix's or blend's density (Gaurav, 13–14 Dec 2026): the one in use, where it
 * came from (measured → calculated from the recipe → from the master), the other figures for
 * comparison, and — for Admin and Stock & Production — the measured density, typed in after
 * testing a batch. It wins over the other two; clearing it goes back to them.
 */
export function DensityDetail({
  density,
  given,
  calculated,
  measured,
  canMeasure,
  onSaveMeasured,
}: {
  density: Density | null;
  given: number | null;
  calculated: number | null;
  measured: number | null;
  /** Admin / Stock & Production, and there is somewhere to keep it (product stock, premix, blend). */
  canMeasure: boolean;
  onSaveMeasured: (value: number | null) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (value: number | null) => {
    setError(null);
    if (value !== null && (!Number.isFinite(value) || value < 0.3 || value > 3)) return setError("Between 0.3 and 3 kg per litre.");
    setBusy(true);
    try {
      await onSaveMeasured(value);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const others = [
    measured !== null && density?.source !== "measured" ? `Measured ${measured}` : null,
    calculated !== null && density?.source !== "calculated" ? `Calculated ${calculated}` : null,
    given !== null && density?.source !== "given" ? `Master ${given}` : null,
  ].filter(Boolean);

  return (
    <div>
      {density ? (
        <p title={density.source === "calculated" ? `Calculated from the recipe: ${density.text}` : undefined}>
          {density.densityKgPerL} kg/L <span className="text-caption text-ink-muted">{DENSITY_SOURCE_LABEL[density.source]}</span>
        </p>
      ) : (
        <p>-</p>
      )}
      {others.length ? <p className="num text-caption text-ink-subtle">{others.join(" · ")}</p> : null}
      {canMeasure && !editing ? (
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
          <button
            type="button"
            className="text-label font-medium whitespace-nowrap text-accent hover:underline"
            onClick={() => {
              setText(measured !== null ? String(measured) : "");
              setError(null);
              setEditing(true);
            }}
          >
            {measured !== null ? "Change measured" : "Enter measured density"}
          </button>
          {measured !== null ? (
            <button type="button" className="text-label whitespace-nowrap text-ink-muted hover:underline" disabled={busy} onClick={() => void save(null)}>
              Clear measured
            </button>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            inputMode="decimal"
            placeholder="e.g. 0.835"
            aria-label="Measured density in kg per litre"
            className="num w-28"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && text.trim()) void save(Number(text));
              if (e.key === "Escape") setEditing(false);
            }}
          />
          <span className="text-label text-ink-muted">kg/L</span>
          <Button size="sm" variant="primary" loading={busy} disabled={!text.trim()} onClick={() => void save(Number(text))}>
            Save
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      ) : null}
      {error ? <p className="mt-1 text-caption text-danger">{error}</p> : null}
    </div>
  );
}
