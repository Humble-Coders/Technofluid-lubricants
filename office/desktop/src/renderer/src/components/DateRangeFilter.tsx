import { useState, type ReactNode } from "react";
import { financialYear, indiaDate } from "@technofluid/core";
import { FilterSelect, Input } from "@/components/ui";

/**
 * The one date filter every list uses: quick ranges, one chosen day ("On a day…") or any
 * range (the From / To boxes are always shown; typing in them makes a custom range), and
 * newest/oldest first. `useDateRange` gives the dates and the controls
 * to put in a toolbar.
 */
export type DatePreset = "today" | "yesterday" | "week" | "month" | "lastMonth" | "fy" | "day" | "custom";
export type DateOrder = "new" | "old";

const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const fyStart = (day: string) => `${financialYear(day).slice(0, 4)}-04-01`;

function rangeOf(preset: DatePreset, today: string, day: string, custom: [string, string]): [string, string] {
  switch (preset) {
    case "today":
      return [today, today];
    case "yesterday":
      return [addDays(today, -1), addDays(today, -1)];
    case "week":
      return [addDays(today, -6), today];
    case "lastMonth": {
      const first = `${today.slice(0, 7)}-01`;
      const end = addDays(first, -1);
      return [`${end.slice(0, 7)}-01`, end];
    }
    case "fy":
      return [fyStart(today), today];
    case "day":
      return [day, day];
    case "custom":
      return custom;
    default:
      return [`${today.slice(0, 7)}-01`, today];
  }
}

const OPTIONS: Array<[DatePreset, string]> = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "Last 7 days"],
  ["month", "This month"],
  ["lastMonth", "Last month"],
  ["fy", "This financial year"],
  ["day", "On a day…"],
  ["custom", "Custom…"],
];

export function useDateRange(initial: DatePreset = "month", opts: { order?: boolean; earliest?: string; initialOrder?: DateOrder } = {}) {
  const today = indiaDate();
  const [preset, setPreset] = useState<DatePreset>(initial);
  const [day, setDay] = useState(today);
  const [custom, setCustom] = useState<[string, string]>(() => rangeOf(initial === "custom" ? "month" : initial, today, today, [today, today]));
  const firstOrder = opts.initialOrder ?? "new";
  const [order, setOrder] = useState<DateOrder>(firstOrder);
  const [from, to] = rangeOf(preset, today, day, custom);

  const controls: ReactNode = (
    <>
      <FilterSelect label="Dates" value={preset} onChange={(v) => setPreset(v as DatePreset)} active={preset !== initial} options={OPTIONS} />
      {preset === "day" ? <Input type="date" value={day} min={opts.earliest} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label="Day" className="w-36" /> : null}
      {preset !== "day" ? (
        // The range is always in view; typing a date turns it into a custom range.
        <span className="flex items-center gap-1.5">
          <Input
            type="date"
            value={from}
            min={opts.earliest}
            max={to}
            onChange={(e) => {
              if (!e.target.value) return;
              setCustom([e.target.value, to]);
              setPreset("custom");
            }}
            aria-label="From"
            className="w-36"
          />
          <span className="text-ink-muted">to</span>
          <Input
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => {
              if (!e.target.value) return;
              setCustom([from, e.target.value]);
              setPreset("custom");
            }}
            aria-label="To"
            className="w-36"
          />
        </span>
      ) : null}
      {opts.order ? (
        <FilterSelect
          label="Order"
          value={order}
          onChange={(v) => setOrder(v as DateOrder)}
          active={order !== firstOrder}
          options={[
            ["new", "Newest first"],
            ["old", "Oldest first"],
          ]}
        />
      ) : null}
    </>
  );

  const short = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  /** The chosen dates in words: "Today", "This month", "On 12 Dec", "1 Dec to 24 Dec". */
  const label = preset === "day" ? (day === today ? "Today" : `On ${short(day)}`) : preset === "custom" ? (from === to ? `On ${short(from)}` : `${short(from)} to ${short(to)}`) : (OPTIONS.find(([k]) => k === preset)?.[1] ?? "");

  return {
    from,
    to,
    label,
    order,
    controls,
    changed: preset !== initial || order !== firstOrder,
    reset: () => {
      setPreset(initial);
      setOrder(firstOrder);
    },
  };
}

/** Puts `rows` in date order: newest or oldest first (ties keep their order). */
export function byDate<T>(rows: readonly T[], dateOf: (r: T) => string, order: DateOrder): T[] {
  return [...rows].sort((a, b) => (order === "new" ? dateOf(b).localeCompare(dateOf(a)) : dateOf(a).localeCompare(dateOf(b))));
}
