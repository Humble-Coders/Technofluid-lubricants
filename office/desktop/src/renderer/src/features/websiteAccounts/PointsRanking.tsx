import { Award } from "lucide-react";
import { EmptyState, Table, Td, Th, Tr } from "@/components/ui";
import type { PointBalance } from "@/services/makeRequestService";
import type { WebsiteDistributor } from "@/services/websiteAccountService";

/**
 * Points ranking (Sharnya, 30 Dec 2026: show points on the admin side for now; spending them
 * comes later). 0 / 1 / 2 points a pack for very urgent / urgent / regular, added on Received.
 */
export function PointsRanking({
  distributors,
  points,
  onOpen,
}: {
  distributors: WebsiteDistributor[];
  points: Map<string, PointBalance>;
  onOpen: (id: string) => void;
}) {
  const rows = distributors
    .filter((d) => d.status === "approved")
    .map((d) => {
      const p = points.get(d.id);
      const packs = p?.packs ?? { very_urgent: 0, urgent: 0, regular: 0 };
      const total = packs.very_urgent + packs.urgent + packs.regular;
      return { d, points: p?.points ?? 0, packs, total };
    })
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.total - a.total ||
        a.d.name.localeCompare(b.d.name),
    );

  if (rows.length === 0) {
    return (
      <EmptyState icon={<Award />} title="No distributors yet">
        Points show here once distributors receive orders.
      </EmptyState>
    );
  }
  let rank = 0;
  let last = Number.NaN;
  return (
    <>
      <p className="mb-3 text-label text-ink-muted">
        Per pack received: Regular 2 · Urgent 1 · Very urgent 0
      </p>
      <Table>
        <thead>
          <tr>
            <Th align="right">#</Th>
            <Th>Distributor</Th>
            <Th align="right">Points</Th>
            <Th align="right">Regular</Th>
            <Th align="right">Urgent</Th>
            <Th align="right">Very urgent</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            if (r.points !== last) {
              rank = i + 1;
              last = r.points;
            }
            return (
              <Tr key={r.d.id} onOpen={() => onOpen(r.d.id)}>
                <Td num className="text-ink-muted">
                  {rank}
                </Td>
                <Td className="font-medium">{r.d.name || "No name"}</Td>
                <Td num className="font-semibold">
                  {r.points}
                </Td>
                <Td num>{r.packs.regular || "—"}</Td>
                <Td num>{r.packs.urgent || "—"}</Td>
                <Td num>{r.packs.very_urgent || "—"}</Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </>
  );
}
