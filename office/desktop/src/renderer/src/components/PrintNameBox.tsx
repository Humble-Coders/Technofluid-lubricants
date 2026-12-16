import clsx from "clsx";
import { Check, Plus } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui";

/**
 * The "Print name" box (Gaurav, 16 Dec 2026): type, and a list opens with the item's names
 * that match (its name, recipe code and other names — w70 → "w70", "white oil 12"). Pick one,
 * or — when what's typed isn't one of them — "Add '…'" makes it another name and picks it.
 * Arrow keys + Enter work too. The chosen name is what bills, invoices and reports print.
 */
export function PrintNameBox({
  value,
  options,
  onPick,
  onAdd,
  disabled,
  label = "Print name",
  id,
}: {
  /** The chosen print name (null = the item's own name, options[0]). */
  value: string | null;
  /** The item's names, its own name first. */
  options: string[];
  onPick: (name: string) => void;
  /** A new name typed in: add it as another name and pick it. */
  onAdd: (name: string) => void;
  disabled?: boolean;
  label?: string;
  id?: string;
}) {
  const listId = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const current = value ?? options[0] ?? "";

  const unique = useMemo(() => {
    const seen = new Set<string>();
    return options.filter((o) => o && !seen.has(o.toLowerCase()) && seen.add(o.toLowerCase()));
  }, [options]);
  const typed = text.replace(/\s+/g, " ").trim();
  const matches = unique.filter((o) => o.toLowerCase().includes(typed.toLowerCase()));
  const canAdd = typed.length > 0 && !unique.some((o) => o.toLowerCase() === typed.toLowerCase());
  const rows: { kind: "pick" | "add"; name: string }[] = [...matches.map((name) => ({ kind: "pick" as const, name })), ...(canAdd ? [{ kind: "add" as const, name: typed }] : [])];

  const choose = (row: { kind: "pick" | "add"; name: string }) => {
    if (row.kind === "add") onAdd(row.name);
    else onPick(row.name);
    setText("");
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="relative">
      <Input
        ref={inputRef}
        id={id}
        value={open ? text : current}
        placeholder={current}
        disabled={disabled}
        aria-label={label}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        onFocus={() => {
          setText("");
          setActive(0);
          setOpen(true);
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, rows.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && rows[active]) {
            e.preventDefault();
            choose(rows[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
      />
      {open && rows.length ? (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-control border border-line bg-surface py-1 shadow-pop">
          {rows.map((row, i) => (
            <li
              key={`${row.kind}-${row.name}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(row);
              }}
              onMouseEnter={() => setActive(i)}
              className={clsx("flex cursor-pointer items-center gap-2 px-3 py-1.5 text-body", i === active ? "bg-accent-50 text-ink" : "text-ink")}
            >
              {row.kind === "add" ? (
                <>
                  <Plus className="size-4 text-accent" aria-hidden />
                  <span>
                    Add <span className="font-medium">"{row.name}"</span> as another name
                  </span>
                </>
              ) : (
                <>
                  <Check className={clsx("size-4", row.name.toLowerCase() === current.toLowerCase() ? "text-accent" : "invisible")} aria-hidden />
                  <span>{row.name}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
