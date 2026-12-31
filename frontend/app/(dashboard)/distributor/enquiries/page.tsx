"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useMyEnquiries } from "@/lib/hooks/useMyEnquiries";
import { setEnquiryHandled, type Enquiry } from "@/lib/services/enquiryService";
import { useAuth } from "@/lib/useAuth";

const when = (d: Date | null) =>
  d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";

/** Enquiries from visitors in this distributor's PIN codes (Sharnya, 30 Dec 2026). */
export default function DistributorEnquiriesPage() {
  const { userData } = useAuth();
  const { rows, loaded, error } = useMyEnquiries(userData?.uid ?? null);
  const open = rows.filter((r) => r.status === "new").length;

  return (
    <section className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-textPrimary">Enquiries</h2>
        <p className="text-sm text-textSecondary">
          {open ? `${open} new from your area. Call them, then mark done.` : "People in your PIN codes who asked about our products."}
        </p>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!loaded ? (
        <p className="text-sm text-textSecondary">Loading…</p>
      ) : rows.length === 0 ? (
        <Card>
          <p className="py-6 text-center text-sm text-textSecondary">No enquiries yet.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <EnquiryCard key={r.id} enquiry={r} byName={userData?.name ?? "Distributor"} />
          ))}
        </div>
      )}
    </section>
  );
}

function EnquiryCard({ enquiry: r, byName }: { enquiry: Enquiry; byName: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const toggle = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await setEnquiryHandled(r.id, r.status === "new", byName);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <div className={`flex flex-wrap items-start gap-3 ${r.status === "handled" ? "opacity-60" : ""}`}>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-textPrimary">{r.name}</span>
            <a href={`tel:+91${r.phone}`} className="text-sm font-medium text-accent hover:underline">
              +91 {r.phone.slice(0, 5)} {r.phone.slice(5)}
            </a>
            {r.pincode ? <span className="text-xs text-textSecondary">PIN {r.pincode}</span> : null}
            <span className="text-xs text-textSecondary">{when(r.createdAt)}</span>
          </div>
          <p className="whitespace-pre-line text-sm text-textPrimary">{r.message}</p>
          {failed ? <p className="text-xs text-danger">Couldn&apos;t save. Try again.</p> : null}
        </div>
        <div className="flex items-center gap-2">
          {r.status === "handled" ? <Badge variant="approved">Done</Badge> : <Badge variant="pending">New</Badge>}
          <Button size="sm" variant="secondary" onClick={() => void toggle()} isLoading={busy}>
            {r.status === "new" ? "Mark done" : "Undo"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
