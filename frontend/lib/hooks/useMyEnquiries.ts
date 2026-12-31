"use client";

import { useEffect, useState } from "react";

import { subscribeMyEnquiries, type Enquiry } from "@/lib/services/enquiryService";

/** Enquiries for the signed-in distributor's PIN codes (live). */
export function useMyEnquiries(uid: string | null) {
  const [rows, setRows] = useState<Enquiry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!uid) return;
    return subscribeMyEnquiries(
      uid,
      (r) => {
        setRows(r);
        setLoaded(true);
      },
      () => {
        setError("Couldn't load enquiries. Please refresh.");
        setLoaded(true);
      },
    );
  }, [uid]);
  return { rows, loaded, error };
}
