import clsx from "clsx";
import { Check, ChevronDown, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Input } from "@/components/ui";

/**
 * Type-to-find box for customers and products (same feel as the stock ItemPicker):
 * every typed word must match; ↑/↓ to move, Enter to pick, Esc to close. Leaving the
 * box with exactly one match picks it. With `onCreate`, typing a name that isn't in the list
 * offers "Add “name”" at the foot of the list (the caller opens its own form).
 * Changing a pick: click the box (the list opens with the current one ticked, and with
 * `related` its close relatives first, e.g. the same product's other pack sizes) or press ×
 * to clear it and type afresh.
 */
export function SearchPicker<T>({
  id,
  items,
  value,
  onChange,
  keyOf,
  labelOf,
  searchOf,
  meta,
  placeholder,
  invalid,
  autoFocus,
  onCreate,
  createLabel = "Add",
  related,
  relatedLabel,
}: {
  id?: string;
  items: T[];
  value: T | null;
  onChange: (item: T | null) => void;
  keyOf: (item: T) => string;
  labelOf: (item: T) => string;
  /** Lower-case text the words are matched against. */
  searchOf: (item: T) => string;
  /** Extra detail on the right of each option. */
  meta?: (item: T) => ReactNode;
  placeholder?: string;
  invalid?: boolean;
  autoFocus?: boolean;
  /** Offer to add what's typed when nothing has exactly that name. */
  onCreate?: (text: string) => void;
  /** The word in front of the typed name, e.g. "Add supplier". */
  createLabel?: string;
  /** When changing a pick: items shown first (e.g. other packs of the same product). */
  related?: (item: T, current: T) => boolean;
  /** Heading over the related items, e.g. "Other packs of Brake fluid DOT 3". */
  relatedLabel?: (current: T) => string;
}) {
  const [text, setText] = useState(value ? labelOf(value) : "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Show the picked item's name. Typing clears the pick but keeps what's typed, so a
  // cleared value must NOT wipe the text (that would eat the first letter typed).
  useEffect(() => {
    if (value) setText(labelOf(value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  // Browsing with a pick made (the box shows its name): its relatives first, then the rest.
  const browsing = Boolean(value && labelOf(value) === text);
  const { matches, relatedCount } = useMemo(() => {
    const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (browsing && value && related) {
      const near = items.filter((i) => related(i, value));
      const rest = items.filter((i) => !related(i, value));
      return { matches: [...near, ...rest].slice(0, Math.max(50, near.length + 30)), relatedCount: near.length };
    }
    const list = words.length === 0 || browsing ? items : items.filter((i) => words.every((w) => searchOf(i).includes(w)));
    return { matches: list.slice(0, 50), relatedCount: 0 };
  }, [items, text, value, browsing]); // eslint-disable-line react-hooks/exhaustive-deps
  const currentIndex = value ? matches.findIndex((i) => keyOf(i) === keyOf(value)) : -1;
  const openList = () => {
    setOpen(true);
    setActive(currentIndex >= 0 ? currentIndex : 0);
  };
  const clear = () => {
    onChange(null);
    setText("");
    setActive(0);
    setOpen(true);
    inputRef.current?.focus();
  };

  const typed = text.trim();
  const canCreate = Boolean(onCreate) && typed.length > 0 && !value && !items.some((i) => labelOf(i).trim().toLowerCase() === typed.toLowerCase());
  const optionCount = matches.length + (canCreate ? 1 : 0);
  const create = () => {
    setOpen(false);
    onCreate?.(typed);
  };

  const pick = (item: T) => {
    onChange(item);
    setText(labelOf(item));
    setOpen(false);
  };

  const settle = () => {
    setOpen(false);
    if (value || !text.trim()) return;
    if (matches.length === 1) pick(matches[0]!);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) settle();
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  });

  return (
    <div ref={boxRef} className="relative">
      <Input
        ref={inputRef}
        id={id}
        value={text}
        className="[&_input]:pr-8"
        placeholder={placeholder}
        invalid={invalid}
        autoFocus={autoFocus}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        onFocus={(e) => {
          e.target.select();
          openList();
        }}
        // Already in the box (just picked): a click still opens the list.
        onMouseDown={() => {
          if (!open && document.activeElement === inputRef.current) openList();
        }}
        // With a pick made, select its name so typing replaces it.
        onClick={(e) => {
          if (browsing) e.currentTarget.select();
        }}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
          if (value) onChange(null);
        }}
        onBlur={() => settle()}
        onKeyDown={(e) => {
          if (e.key === "Tab") settle();
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, optionCount - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && open && matches[active]) {
            e.preventDefault();
            pick(matches[active]!);
          } else if (e.key === "Enter" && open && canCreate && active === matches.length) {
            e.preventDefault();
            create();
          } else if (e.key === "Escape" && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {value ? (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={clear}
          title="Clear and pick another"
          aria-label="Clear and pick another"
          className="absolute top-1/2 right-1.5 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-ink-subtle hover:bg-surface-alt hover:text-ink [&_svg]:size-3.5"
        >
          <X />
        </button>
      ) : (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            inputRef.current?.focus();
            if (open) setOpen(false);
            else openList();
          }}
          aria-label="Show the list"
          className="absolute top-1/2 right-1.5 inline-flex size-6 -translate-y-1/2 items-center justify-center text-ink-faint hover:text-ink [&_svg]:size-4"
        >
          <ChevronDown />
        </button>
      )}
      {open && optionCount > 0 ? (
        <ul role="listbox" className="absolute top-full left-0 z-30 mt-1 max-h-72 w-max max-w-[min(560px,85vw)] min-w-full overflow-y-auto rounded-control border border-line bg-surface p-1 shadow-pop">
          {matches.map((item, i) => [
            browsing && relatedCount > 0 && i === 0 && relatedLabel && value ? (
              <li key="h-related" role="presentation" className="px-2.5 pt-1 pb-0.5 text-caption font-medium text-ink-subtle">
                {relatedLabel(value)}
              </li>
            ) : null,
            browsing && relatedCount > 0 && i === relatedCount ? (
              <li key="h-rest" role="presentation" className="mt-1 border-t border-line-row px-2.5 pt-1.5 pb-0.5 text-caption font-medium text-ink-subtle">
                Everything else
              </li>
            ) : null,
            <li
              key={keyOf(item)}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(item);
              }}
              onMouseEnter={() => setActive(i)}
              className={clsx("flex min-h-8 cursor-default items-center gap-3 rounded-[6px] px-2.5 py-1 text-body", i === active ? "bg-surface-alt" : null)}
            >
              <Check className={clsx("size-3.5 shrink-0 text-accent", value && keyOf(item) === keyOf(value) ? "visible" : "invisible")} aria-hidden />
              <span className={clsx("min-w-0 flex-1 truncate", value && keyOf(item) === keyOf(value) ? "font-medium text-ink" : "text-ink")} title={labelOf(item)}>
                {labelOf(item)}
              </span>
              {meta ? <span className="shrink-0 text-caption text-ink-subtle">{meta(item)}</span> : null}
            </li>,
          ])}
          {canCreate ? (
            <li
              role="option"
              aria-selected={active === matches.length}
              onMouseDown={(e) => {
                e.preventDefault();
                create();
              }}
              onMouseEnter={() => setActive(matches.length)}
              className={clsx(
                "flex min-h-8 cursor-default items-center gap-2 rounded-[6px] px-2.5 py-1 text-body font-medium text-accent",
                matches.length > 0 && "mt-1 border-t border-line-row pt-1.5",
                active === matches.length ? "bg-surface-alt" : null,
              )}
            >
              <Plus className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">
                {createLabel} “{typed}”
              </span>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
