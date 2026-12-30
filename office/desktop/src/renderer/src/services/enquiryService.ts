import { collection, doc, limit, onSnapshot, query, serverTimestamp, updateDoc, type Unsubscribe } from "firebase/firestore";
import { db } from "@/lib/firebase";

/**
 * Website enquiries (Sharnya, 30 Dec 2026). New ones come from submitAreaEnquiry (with the
 * distributors for the visitor's PIN code); older ones from the plain contact form
 * (contactMessages). Both show in one list.
 */
export interface Enquiry {
  id: string;
  kind: "enquiry" | "contact";
  name: string;
  phone: string;
  message: string;
  pincode: string | null;
  distributors: { id: string; name: string }[];
  status: "new" | "handled";
  handledBy: string | null;
  at: Date | null;
}

const toDate = (v: unknown): Date | null => (v && typeof v === "object" && "toDate" in v ? (v as { toDate: () => Date }).toDate() : null);

function watch(name: "enquiries" | "contactMessages", onData: (rows: Enquiry[]) => void, onError: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, name), limit(500)),
    (snap) =>
      onData(
        snap.docs
          .filter((d) => d.data().deleted !== true)
          .map((d) => {
            const x = d.data();
            const list = Array.isArray(x.distributors) ? (x.distributors as { id?: unknown; name?: unknown }[]) : [];
            return {
              id: d.id,
              kind: name === "enquiries" ? "enquiry" : "contact",
              name: String(x.name ?? ""),
              phone: String(x.phone ?? ""),
              message: String(x.message ?? ""),
              pincode: x.pincode ? String(x.pincode) : null,
              distributors: list.map((y) => ({ id: String(y.id ?? ""), name: String(y.name ?? "") })),
              status: x.status === "handled" ? "handled" : "new",
              handledBy: x.handledBy ? String(x.handledBy) : null,
              at: toDate(x.createdAt),
            } satisfies Enquiry;
          }),
      ),
    onError,
  );
}

/** Every enquiry, newest first (live). */
export function watchEnquiries(onData: (rows: Enquiry[]) => void, onError: (e: Error) => void): Unsubscribe {
  let a: Enquiry[] = [];
  let b: Enquiry[] = [];
  const emit = () => onData([...a, ...b].sort((x, y) => (y.at?.getTime() ?? 0) - (x.at?.getTime() ?? 0)));
  const u1 = watch("enquiries", (r) => ((a = r), emit()), onError);
  // Older contact-form messages: hidden quietly if this account can't read them.
  const u2 = watch("contactMessages", (r) => ((b = r), emit()), () => ((b = []), emit()));
  return () => {
    u1();
    u2();
  };
}

export async function setEnquiryHandled(e: Enquiry, handled: boolean, byName: string): Promise<void> {
  await updateDoc(doc(db, e.kind === "enquiry" ? "enquiries" : "contactMessages", e.id), {
    status: handled ? "handled" : "new",
    ...(e.kind === "enquiry" ? { handledBy: handled ? byName : null, handledAt: handled ? serverTimestamp() : null } : {}),
    updatedAt: serverTimestamp(),
  });
}
