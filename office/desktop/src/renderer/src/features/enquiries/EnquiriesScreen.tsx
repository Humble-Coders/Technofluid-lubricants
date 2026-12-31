import { MessageSquareText } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, ErrorState, LoadingState, Page, PageHeader, Segmented, Table, Td, Th, Tr } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import type { LoadState } from "@/hooks/useProducts";
import { setEnquiryHandled, watchEnquiries, type Enquiry } from "@/services/enquiryService";

type Show = "new" | "handled" | "all";

const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");

/**
 * Enquiries from the website (Sharnya, 30 Dec 2026): the contact form, with an optional PIN
 * code. Ones for a covered PIN code also went to that area's distributor.
 */
export function EnquiriesScreen() {
  const [rows, setRows] = useState<LoadState<Enquiry[]>>({ status: "loading" });
  const [show, setShow] = useState<Show>("new");
  useEffect(() => watchEnquiries((data) => setRows({ status: "ready", data }), (e) => setRows({ status: "error", message: e.message })), []);
  const list = rows.status === "ready" ? rows.data : [];
  const count = (s: Show) => (s === "all" ? list.length : list.filter((r) => r.status === s).length);
  const shown = list.filter((r) => show === "all" || r.status === show);

  return (
    <Page>
      <PageHeader title="Enquiries" subtitle="Messages from the website's contact form" />
      <div className="mb-4">
        <Segmented<Show>
          value={show}
          onChange={setShow}
          options={[
            ["new", `New (${count("new")})`],
            ["handled", `Done (${count("handled")})`],
            ["all", `All (${count("all")})`],
          ]}
        />
      </div>
      {rows.status === "loading" ? (
        <LoadingState />
      ) : rows.status === "error" ? (
        <ErrorState>{rows.message}</ErrorState>
      ) : shown.length === 0 ? (
        <EmptyState icon={<MessageSquareText />} title={show === "new" ? "No new enquiries" : "Nothing here"}>
          Messages from the website show here.
        </EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>From</Th>
              <Th>Message</Th>
              <Th>Sent to</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <Row key={`${r.kind}-${r.id}`} enquiry={r} />
            ))}
          </tbody>
        </Table>
      )}
    </Page>
  );
}

function Row({ enquiry: r }: { enquiry: Enquiry }) {
  const { profile } = useStaff();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await setEnquiryHandled(r, r.status === "new", profile.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Tr>
      <Td className="num whitespace-nowrap align-top text-ink-muted">{when(r.at)}</Td>
      <Td className="align-top">
        <span className="block font-medium">{r.name}</span>
        <span className="num selectable block text-label text-ink-muted">+91 {r.phone}</span>
        {r.pincode ? <span className="num block text-caption text-ink-subtle">PIN {r.pincode}</span> : null}
      </Td>
      <Td className="selectable max-w-md whitespace-pre-line align-top">{r.message}</Td>
      <Td className="align-top">{r.distributors.length ? r.distributors.map((d) => d.name).join(", ") : <span className="text-ink-muted">Office</span>}</Td>
      <Td className="whitespace-nowrap align-top">
        <span className="inline-flex items-center gap-2">
          {r.status === "handled" ? <Badge tone="success">{r.handledBy ? `Done · ${r.handledBy}` : "Done"}</Badge> : <Badge tone="warning">New</Badge>}
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void toggle()}>
            {r.status === "new" ? "Mark done" : "Undo"}
          </Button>
        </span>
        {error ? <span className="block text-caption text-danger">{error}</span> : null}
      </Td>
    </Tr>
  );
}
