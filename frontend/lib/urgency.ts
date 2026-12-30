// File: frontend/lib/urgency.ts
// How soon a product is needed (agreed with Gaurav, 26 Dec 2026). Short stock goes to
// Very urgent first, then Urgent, then Regular.

export type Urgency = "very_urgent" | "urgent" | "regular";

export const URGENCIES: { value: Urgency; label: string; hint: string }[] = [
  { value: "very_urgent", label: "Very urgent", hint: "as soon as possible" },
  { value: "urgent", label: "Urgent", hint: "1-2 days" },
  { value: "regular", label: "Regular", hint: "7-8 days" },
];

const RANK: Record<Urgency, number> = { very_urgent: 0, urgent: 1, regular: 2 };

export const urgencyLabel = (u: string | undefined) => URGENCIES.find((x) => x.value === u)?.label ?? "Regular";

/** The more urgent of two. */
export const mostUrgent = (a: Urgency, b: Urgency): Urgency => (RANK[a] <= RANK[b] ? a : b);

export const asUrgency = (u: unknown): Urgency => (u === "very_urgent" || u === "urgent" ? u : "regular");
