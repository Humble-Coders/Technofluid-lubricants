import { Building2, ExternalLink, MapPin, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Badge, Detail, Details, EmptyState, ErrorState, FilterSelect, IconButton, LoadingState, Page, PageHeader, SearchInput, Section, Segmented, SidePanel, Spinner, Table, TableFooter, Td, Th, Tr } from "@/components/ui";
import { ListButtons } from "@/components/ListButtons";
import { useFirms, useVisits } from "@/hooks/useField";
import { getFirmHistory, getVisitMedia, mapsUrl, type FieldFirm, type FieldVisit, type FirmHistoryEntry, type Priorities, type VisitMedia } from "@/services/fieldService";

type Tab = "visits" | "firms";
type Status = "all" | "submitted" | "draft";
type Period = "7" | "30" | "90" | "all";

const DAY = 24 * 60 * 60 * 1000;
const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const day = (d: Date | null) => (d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const norm = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** A visit belongs to a firm by GSTIN, or by name when there's no GSTIN. */
const sameFirm = (v: FieldVisit, f: FieldFirm) => (f.gstNumber && v.gstNumber ? f.gstNumber === v.gstNumber : norm(v.firmName) === norm(f.name));
const askedText = (p: Priorities) => {
  const parts = [p.monthly.length ? `${p.monthly.length} monthly` : "", p.annually.length ? `${p.annually.length} yearly` : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : "—";
};

/**
 * Field visits and firms (Sharnya, 29 Dec 2026: the website's Admin side moves into the office
 * app). What salespeople logged on their visits — the firm, where, photos, the products the firm
 * buys monthly and yearly, and firms related to it — and the firms found that way. View only:
 * salespeople log visits on the website.
 */
export function FieldScreen() {
  const visits = useVisits();
  const firms = useFirms();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "firms" ? "firms" : "visits";
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [person, setPerson] = useState("all");
  const [period, setPeriod] = useState<Period>("30");
  const [openVisit, setOpenVisit] = useState<string | null>(null);
  const [openFirm, setOpenFirm] = useState<string | null>(null);

  // Esc closes the open details; another list closes them too.
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpenVisit(null);
      setOpenFirm(null);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  useEffect(() => {
    setOpenVisit(null);
    setOpenFirm(null);
  }, [tab]);

  const vRows = useMemo(() => (visits.status === "ready" ? visits.data : []), [visits]);
  const fRows = useMemo(() => (firms.status === "ready" ? firms.data : []), [firms]);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const people = useMemo(() => [...new Map(vRows.map((v) => [v.salespersonId, v.salespersonName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [vRows]);

  const inPeriod = (v: FieldVisit) => period === "all" || (v.createdAt?.getTime() ?? 0) >= Date.now() - Number(period) * DAY;
  const base = vRows.filter((v) => inPeriod(v) && (person === "all" || v.salespersonId === person));
  const vShown = base.filter((v) => (status === "all" || v.status === status) && words.every((w) => `${v.firmName} ${v.gstNumber ?? ""} ${v.address ?? ""} ${v.salespersonName}`.toLowerCase().includes(w)));
  const fShown = fRows.filter((f) => words.every((w) => `${f.name} ${f.gstNumber ?? ""} ${f.address ?? ""} ${f.gst?.legalName ?? ""}`.toLowerCase().includes(w)));

  const setTab = (t: Tab) => {
    setSearch("");
    setParams(t === "firms" ? { tab: "firms" } : {}, { replace: true });
  };
  const visit = openVisit ? vRows.find((v) => v.id === openVisit) ?? null : null;
  const firm = openFirm ? fRows.find((f) => f.id === openFirm) ?? null : null;
  const last30 = vRows.filter((v) => (v.createdAt?.getTime() ?? 0) >= Date.now() - 30 * DAY).length;

  return (
    <Page>
      <PageHeader title="Field visits" subtitle="What salespeople logged on their visits, and the firms they found" />

      <ListButtons<Tab>
        label="Visits and firms"
        value={tab}
        onChange={setTab}
        options={[
          { key: "visits", label: "Visits", icon: <MapPin />, detail: `${last30} in the last 30 days, ${vRows.length} in all` },
          { key: "firms", label: "Firms", icon: <Building2 />, detail: `${fRows.length} firm${fRows.length === 1 ? "" : "s"}` },
        ]}
      />

      <div className="mt-6 mb-4 flex flex-wrap items-center gap-3">
        <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder={tab === "visits" ? "Firm, GSTIN, address or salesperson" : "Firm, GSTIN or address"} aria-label="Search" />
        {tab === "visits" ? (
          <>
            <Segmented<Status>
              value={status}
              onChange={setStatus}
              options={[
                ["all", `All (${base.length})`],
                ["submitted", `Submitted (${base.filter((v) => v.status === "submitted").length})`],
                ["draft", `Draft (${base.filter((v) => v.status === "draft").length})`],
              ]}
            />
            <FilterSelect label="Salesperson" value={person} onChange={setPerson} options={[["all", "Everyone"], ...people]} />
            <FilterSelect label="When" value={period} onChange={(v) => setPeriod(v as Period)} options={[["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["all", "Any time"]]} />
          </>
        ) : null}
      </div>

      {tab === "visits" ? (
        visits.status === "loading" ? (
          <LoadingState />
        ) : visits.status === "error" ? (
          <ErrorState>{visits.message}</ErrorState>
        ) : vShown.length === 0 ? (
          <EmptyState icon={<MapPin />} title={vRows.length ? "No visit matches" : "No visits yet"}>
            {vRows.length ? "Try other words, another salesperson, or a longer time." : "Visits salespeople log on the website show up here."}
          </EmptyState>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Firm</Th>
                  <Th>Salesperson</Th>
                  <Th>Products they buy</Th>
                  <Th align="right">Related firms</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {vShown.map((v) => (
                  <Tr key={v.id} onOpen={() => setOpenVisit(v.id)} selected={v.id === openVisit}>
                    <Td className="num whitespace-nowrap">{day(v.createdAt)}</Td>
                    <Td>
                      <span className="block font-medium">{v.firmName}</span>
                      <span className="num block text-caption text-ink-subtle">{v.gstNumber ?? "No GSTIN"}</span>
                    </Td>
                    <Td>{v.salespersonName}</Td>
                    <Td className="text-label">{askedText(v.priorities)}</Td>
                    <Td num>{v.relatedFirms.length || "—"}</Td>
                    <Td>{v.status === "submitted" ? <Badge tone="success">Submitted</Badge> : <Badge tone="neutral">Draft</Badge>}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
            <TableFooter shown={vShown.length} total={vRows.length} noun={vRows.length === 1 ? "visit" : "visits"} />
          </>
        )
      ) : firms.status === "loading" ? (
        <LoadingState />
      ) : firms.status === "error" ? (
        <ErrorState>{firms.message}</ErrorState>
      ) : fShown.length === 0 ? (
        <EmptyState icon={<Building2 />} title={fRows.length ? "No firm matches" : "No firms yet"}>
          {fRows.length ? "Try other words." : "Firms are added when salespeople log visits."}
        </EmptyState>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Firm</Th>
                <Th>GSTIN</Th>
                <Th>Address</Th>
                <Th align="right">Visits</Th>
                <Th>Last updated</Th>
              </tr>
            </thead>
            <tbody>
              {fShown.map((f) => (
                <Tr key={f.id} onOpen={() => setOpenFirm(f.id)} selected={f.id === openFirm}>
                  <Td>
                    <span className="block font-medium">{f.name}</span>
                    {f.gst?.status ? <span className="block text-caption text-ink-subtle">GST {f.gst.status}</span> : null}
                  </Td>
                  <Td className="num">{f.gstNumber ?? <span className="text-ink-subtle">No GSTIN</span>}</Td>
                  <Td className="max-w-80">
                    <span className="line-clamp-2 text-label">{f.address ?? "—"}</span>
                  </Td>
                  <Td num>{vRows.filter((v) => sameFirm(v, f)).length || "—"}</Td>
                  <Td className="num whitespace-nowrap">{day(f.updatedAt)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <TableFooter shown={fShown.length} total={fRows.length} noun={fRows.length === 1 ? "firm" : "firms"} />
        </>
      )}

      {visit ? <VisitPanel key={visit.id} visit={visit} onClose={() => setOpenVisit(null)} /> : null}
      {firm ? (
        <FirmPanel
          key={firm.id}
          firm={firm}
          visits={vRows.filter((v) => sameFirm(v, firm))}
          onOpenVisit={(id) => {
            setOpenFirm(null);
            setOpenVisit(id);
          }}
          onClose={() => setOpenFirm(null)}
        />
      ) : null}
    </Page>
  );
}

function PanelHead({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex shrink-0 items-start gap-2 px-6 pt-6 pb-4">
      <div className="min-w-0 flex-1">
        <h2 className="text-title font-semibold break-words text-ink">{title}</h2>
        <p className="mt-0.5 text-label text-ink-muted">{subtitle}</p>
        {children ? <div className="mt-1.5 flex flex-wrap gap-1.5">{children}</div> : null}
      </div>
      <IconButton label="Close" size="sm" onClick={onClose}>
        <X />
      </IconButton>
    </div>
  );
}

function MapLink({ at }: { at: { lat: number; lng: number } | null }) {
  if (!at) return <span className="text-ink-subtle">Not recorded</span>;
  return (
    <a href={mapsUrl(at)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
      Open in Google Maps <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

/** The products a firm buys, monthly and yearly. */
function PriorityTables({ p }: { p: Priorities }) {
  if (!p.monthly.length && !p.annually.length) return <p className="text-body text-ink-muted">None noted.</p>;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {(["monthly", "annually"] as const).map((k) => (
        <div key={k}>
          <p className="mb-1 text-label font-medium text-ink">{k === "monthly" ? "Every month" : "Every year"}</p>
          {p[k].length ? (
            <Table>
              <tbody>
                {p[k].map((i, n) => (
                  <Tr key={n}>
                    <Td>{i.productName}</Td>
                    <Td num>{i.quantity ? i.quantity.toLocaleString("en-IN") : "—"}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p className="text-label text-ink-subtle">None noted.</p>
          )}
        </div>
      ))}
    </div>
  );
}

function VisitPanel({ visit, onClose }: { visit: FieldVisit; onClose: () => void }) {
  const [media, setMedia] = useState<VisitMedia[] | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getVisitMedia(visit.id)
      .then((m) => live && setMedia(m))
      .catch((e: unknown) => live && setMediaError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [visit.id]);

  return (
    <SidePanel size="lg" label={`Visit to ${visit.firmName}`} onClose={onClose}>
      <PanelHead title={visit.firmName} subtitle={`${visit.salespersonName} · ${when(visit.createdAt)}`} onClose={onClose}>
        {visit.status === "submitted" ? <Badge tone="success">Submitted</Badge> : <Badge tone="neutral">Draft</Badge>}
      </PanelHead>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 pb-6">
        <Details columns={2}>
          <Detail label="GSTIN">{visit.gstNumber ?? "No GSTIN"}</Detail>
          <Detail label="Where">
            <MapLink at={visit.location} />
          </Detail>
          <Detail label="Address" className="col-span-2">
            {visit.address ?? "—"}
          </Detail>
        </Details>

        <Section title="Photos and videos" className="mt-0!">
          {mediaError ? (
            <p className="text-body text-danger">These couldn&apos;t be loaded: {mediaError}</p>
          ) : media === null ? (
            <Spinner />
          ) : media.length === 0 ? (
            <p className="text-body text-ink-muted">None added.</p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {media.map((m, i) =>
                m.type === "video" ? (
                  <video key={i} src={m.url} controls className="aspect-square w-full rounded-control border border-line bg-ink object-cover" />
                ) : (
                  <a key={i} href={m.url} target="_blank" rel="noreferrer" title="Open full size">
                    <img src={m.url} alt={`Photo ${i + 1} from the visit`} className="aspect-square w-full rounded-control border border-line object-cover" />
                  </a>
                ),
              )}
            </div>
          )}
        </Section>

        <Section title="Products they buy">
          <PriorityTables p={visit.priorities} />
        </Section>

        <Section title="Related firms" description={visit.relatedFirms.length ? "Firms linked to this one that the salesperson noted on the visit." : undefined}>
          {visit.relatedFirms.length === 0 ? (
            <p className="text-body text-ink-muted">None noted.</p>
          ) : (
            <div className="space-y-3">
              {visit.relatedFirms.map((f, i) => (
                <div key={i} className="rounded-control border border-line p-3">
                  <p className="font-medium text-ink">{f.name}</p>
                  <p className="text-caption text-ink-subtle">{[f.gstNumber ?? "No GSTIN", f.address].filter(Boolean).join(" · ")}</p>
                  <div className="mt-2">
                    <PriorityTables p={f.priorities} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>
    </SidePanel>
  );
}

function FirmPanel({ firm, visits, onOpenVisit, onClose }: { firm: FieldFirm; visits: FieldVisit[]; onOpenVisit: (id: string) => void; onClose: () => void }) {
  const [history, setHistory] = useState<FirmHistoryEntry[] | null>(null);
  useEffect(() => {
    let live = true;
    getFirmHistory(firm.id)
      .then((h) => live && setHistory(h))
      .catch(() => live && setHistory([]));
    return () => {
      live = false;
    };
  }, [firm.id]);

  return (
    <SidePanel size="lg" label={`${firm.name} details`} onClose={onClose}>
      <PanelHead title={firm.name} subtitle={firm.gstNumber ?? "No GSTIN"} onClose={onClose}>
        {firm.gst?.status ? <Badge tone={firm.gst.status.toLowerCase() === "active" ? "success" : "warning"}>GST {firm.gst.status}</Badge> : null}
      </PanelHead>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 pb-6">
        <Details columns={2}>
          <Detail label="Address" className="col-span-2">
            {firm.address ?? "—"}
          </Detail>
          <Detail label="Where">
            <MapLink at={firm.location} />
          </Detail>
          <Detail label="Last updated">{when(firm.updatedAt) || "—"}</Detail>
        </Details>

        {firm.gst ? (
          <Section title="From the GST check" className="mt-0!">
            <Details columns={2}>
              <Detail label="Legal name">{firm.gst.legalName ?? "—"}</Detail>
              <Detail label="Trade name">{firm.gst.tradeName ?? "—"}</Detail>
              <Detail label="Type">{firm.gst.constitution ?? "—"}</Detail>
              <Detail label="Registered on">{firm.gst.registeredOn ?? "—"}</Detail>
              <Detail label="State">{[firm.gst.state, firm.gst.pincode].filter(Boolean).join(" · ") || "—"}</Detail>
              <Detail label="Registered address" className="col-span-2">
                {firm.gst.registeredAddress ?? "—"}
              </Detail>
            </Details>
          </Section>
        ) : null}

        <Section title="Products they buy">
          <PriorityTables p={firm.priorities} />
        </Section>

        <Section title={`Visits (${visits.length})`}>
          {visits.length === 0 ? (
            <p className="text-body text-ink-muted">No visits logged for this firm.</p>
          ) : (
            <Table>
              <tbody>
                {visits.map((v) => (
                  <Tr key={v.id} onOpen={() => onOpenVisit(v.id)}>
                    <Td className="num whitespace-nowrap">{day(v.createdAt)}</Td>
                    <Td>{v.salespersonName}</Td>
                    <Td>{v.status === "submitted" ? <Badge tone="success">Submitted</Badge> : <Badge tone="neutral">Draft</Badge>}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Section>

        <Section title="Earlier details">
          {history === null ? (
            <Spinner />
          ) : history.length === 0 ? (
            <p className="text-body text-ink-muted">No earlier changes.</p>
          ) : (
            <ol className="space-y-3 border-l border-line pl-4">
              {history.map((h, i) => (
                <li key={i}>
                  <p className="text-body font-medium text-ink">{h.name || firm.name}</p>
                  <p className="text-caption text-ink-subtle">{[when(h.at), h.address].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>
    </SidePanel>
  );
}
