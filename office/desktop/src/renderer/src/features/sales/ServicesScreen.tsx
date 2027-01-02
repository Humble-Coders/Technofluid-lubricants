import { Archive, Plus, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { formatINR, rupeesToPaise } from "@technofluid/core";
import { Badge, Button, Dialog, EmptyState, ErrorState, Field, FilterPill, FormError, Input, LoadingState, Page, PageHeader, SearchInput, Select, Table, TableFooter, Td, Th, Tr } from "@/components/ui";
import { useServices } from "@/hooks/useServices";
import { useDraft } from "@/lib/drafts";
import { SERVICE_GST_RATES, SERVICE_UNITS, saveService, type ServiceRow } from "@/services/serviceService";

/**
 * Services (3 Jan 2027): labour, testing, repair… billed on a sale like a product, with a
 * SAC code and GST rate, never in stock. The price here fills the invoice and can be
 * changed there; leave it empty to type it on each invoice.
 */
export function ServicesScreen() {
  const services = useServices();
  const rows = useMemo(() => (services.status === "ready" ? services.data : []), [services]);
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<ServiceRow | "new" | null>(null);

  const archivedCount = rows.filter((s) => !s.active).length;
  const shown = rows.filter((s) => (showArchived || s.active) && `${s.name} ${s.sacCode}`.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <Page>
      <PageHeader
        back={{ to: "/sales", label: "Sales" }}
        title="Services"
        subtitle="Billed on invoices like products, with a SAC code. No stock."
        actions={
          <Button variant="primary" icon={<Plus />} onClick={() => setEditing("new")}>
            Add service
          </Button>
        }
        toolbar={
          <>
            <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch("")} placeholder="Service name or SAC" aria-label="Search" />
            {archivedCount ? (
              <FilterPill active={showArchived} onClick={() => setShowArchived((v) => !v)} icon={<Archive />}>
                Show archived ({archivedCount})
              </FilterPill>
            ) : null}
          </>
        }
      />
      {services.status === "loading" ? (
        <LoadingState />
      ) : services.status === "error" ? (
        <ErrorState>{services.message}</ErrorState>
      ) : shown.length === 0 ? (
        <EmptyState icon={<Wrench />} title={rows.length ? "No service matches" : "No services yet"}>
          {rows.length ? "Try other words." : "Add the services you bill, like labour or oil testing. You can also add one while making an invoice."}
        </EmptyState>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Service</Th>
                <Th>SAC</Th>
                <Th align="right">GST</Th>
                <Th align="right">Price</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <Tr key={s.id} onOpen={() => setEditing(s)}>
                  <Td className="font-medium">
                    <span className={s.active ? undefined : "text-ink-subtle"}>{s.name}</span>
                    {s.active ? null : <Badge className="ml-2">Archived</Badge>}
                  </Td>
                  <Td num>{s.sacCode}</Td>
                  <Td num>{s.gstPct}%</Td>
                  <Td num>{s.pricePaise !== null ? `${formatINR(s.pricePaise)} / ${s.unit.toLowerCase()}` : <span className="text-ink-subtle">Typed on invoice</span>}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <TableFooter shown={shown.length} total={rows.length} noun={rows.length === 1 ? "service" : "services"} />
        </>
      )}
      {editing ? <ServiceDialog service={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Page>
  );
}

/** Add or change one service. `onSaved` gets the service id (e.g. to put it on an invoice line). */
export function ServiceDialog({ service, onClose, onSaved }: { service: ServiceRow | null; onClose: () => void; onSaved?: (serviceId: string, s: Omit<ServiceRow, "id" | "active">) => void }) {
  const [name, setName] = useState(service?.name ?? "");
  const [sacCode, setSacCode] = useState(service?.sacCode ?? "");
  const [gstPct, setGstPct] = useState(service?.gstPct ?? 18);
  const [price, setPrice] = useState(service?.pricePaise != null ? (service.pricePaise / 100).toFixed(2) : "");
  const [unit, setUnit] = useState(service?.unit ?? "Job");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Unsaved work is remembered when leaving the screen (3 Jan 2027).
  const draft = useDraft(
    `service:${service?.id ?? "new"}`,
    { name, sacCode, gstPct, price, unit },
    {
      what: "service",
      restore: (d) => {
        setName(d.name);
        setSacCode(d.sacCode);
        setGstPct(d.gstPct);
        setPrice(d.price);
        setUnit(d.unit);
      },
    },
  );
  const close = () => {
    draft.clear();
    onClose();
  };

  const submit = async (active?: boolean) => {
    setError(null);
    let pricePaise: number | null = null;
    if (price.trim()) {
      try {
        pricePaise = rupeesToPaise(price);
      } catch {
        return setError("The price doesn't look right.");
      }
    }
    setBusy(true);
    try {
      const input = { name: name.trim(), sacCode: sacCode.replace(/\s+/g, ""), gstPct, pricePaise, unit: unit.trim() || "Job" };
      const r = await saveService(input, { serviceId: service?.id, active });
      draft.clear();
      onSaved?.(r.serviceId, input);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={service ? "Change service" : "Add service"}
      subtitle="Saved for next time. The price can still be changed on each invoice."
      onClose={close}
      busy={busy}
      size="md"
      footer={
        <>
          {service ? (
            <Button variant="ghost" className="mr-auto" onClick={() => void submit(!service.active)} disabled={busy}>
              {service.active ? "Archive" : "Bring back"}
            </Button>
          ) : null}
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()} whyDisabled={!name.trim() ? "Give the service a name." : !/^99\d{4}$/.test(sacCode.replace(/\s+/g, "")) ? "Type the 6-digit SAC code (starts with 99)." : null}>
            Save service
          </Button>
        </>
      }
    >
      <div ref={draft.ref} className="contents">
      {draft.notice}
      <Field label="Service name" htmlFor="sv-name" help="Printed on the invoice.">
        <Input id="sv-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus placeholder="e.g. Labour charges" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="SAC code" htmlFor="sv-sac" help="6 digits, e.g. 998729">
          <Input id="sv-sac" value={sacCode} onChange={(e) => setSacCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))} inputMode="numeric" className="num" />
        </Field>
        <Field label="GST rate" htmlFor="sv-gst">
          <Select id="sv-gst" value={gstPct} onChange={(e) => setGstPct(Number(e.target.value))}>
            {SERVICE_GST_RATES.map((r) => (
              <option key={r} value={r}>
                {r}%
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Price" htmlFor="sv-price" optional help="Before GST. Empty = type it on each invoice.">
          <Input id="sv-price" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="₹" className="num" />
        </Field>
        <Field label="Per" htmlFor="sv-unit">
          <Select id="sv-unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
            {[...new Set([...SERVICE_UNITS, unit])].map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {error ? <FormError>{error}</FormError> : null}
      </div>
    </Dialog>
  );
}
