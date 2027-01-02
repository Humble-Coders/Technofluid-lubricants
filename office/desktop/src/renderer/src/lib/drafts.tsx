import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { Banner, Button, Dialog } from "@/components/ui";
import { useStaff } from "@/features/auth/session";
import { useCompany as useCurrentCompany } from "@/features/companies/CompanyContext";

/**
 * Unsaved work is remembered (client, 3 Jan 2027). Go to another screen with a form half
 * filled and come back: within an hour it is all still there ("Start over" clears it);
 * after an hour the form asks whether to continue or discard it. Saving or Cancel forgets it.
 *
 * Kept on this computer only (localStorage), one per login, company and form. Saved only
 * after the person has typed or clicked in the form, so a form filled in by the app itself
 * (e.g. Change invoice) is not remembered until someone changes something.
 */

const HOUR_MS = 60 * 60 * 1000;
const FORGET_AFTER_MS = 30 * 24 * HOUR_MS;
const PREFIX = "tf-draft:";

interface Stored {
  at: number;
  data: unknown;
  /** The screen it was typed on (path + query), so the sidebar can open it again. */
  route?: string;
}

function read(key: string): Stored | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw) as Stored;
    return typeof d?.at === "number" ? d : null;
  } catch {
    return null;
  }
}
function write(key: string, d: Stored) {
  try {
    localStorage.setItem(key, JSON.stringify(d));
  } catch {
    // Storage full or blocked: the form still works, it just isn't remembered.
  }
}
function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing to do */
  }
}

let swept = false;
/** Drafts nobody came back to for a month are dropped, once per app start. */
function sweepOld() {
  if (swept) return;
  swept = true;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      const d = read(k);
      if (!d || Date.now() - d.at > FORGET_AFTER_MS) remove(k);
    }
  } catch {
    /* nothing to do */
  }
}

/**
 * Where the sidebar should open for a section (3 Jan 2027): the screen of the newest unsaved
 * draft under it (e.g. a half-filled invoice under /sales), or null to open the section itself.
 */
export function resumeRoute(uid: string, companyId: string, basePath: string): string | null {
  if (basePath === "/") return null;
  const mine = `${PREFIX}${uid}:${companyId}:`;
  let best: Stored | null = null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(mine)) continue;
      const d = read(k);
      if (!d?.route || !d.route.startsWith(`${basePath}/`) || Date.now() - d.at > FORGET_AFTER_MS) continue;
      if (!best || d.at > best.at) best = d;
    }
  } catch {
    return null;
  }
  return best?.route ?? null;
}

const when = (at: number) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${time}`;
};

export interface Draft {
  /** Put on the form's outer element: typing or clicking inside it starts remembering. */
  ref: (el: HTMLElement | null) => void;
  /** Forget it (call after saving, and on Cancel). */
  clear: () => void;
  /** The "restored" note or the "continue or discard?" question; render it in the form. */
  notice: ReactNode;
}

/**
 * @param formKey which form, e.g. "sale:new" or `entity:${id}`; null = don't remember.
 * @param snapshot everything typed so far, as plain JSON-safe data.
 * @param restore puts a snapshot back into the form.
 * @param ready true once the form has what it needs to restore (e.g. products loaded).
 * @param what "invoice", "purchase bill"…, for the messages.
 * @param screen true for a whole-screen form: the sidebar opens it again while unsaved.
 */
export function useDraft<T>(
  formKey: string | null,
  snapshot: T,
  { restore, ready = true, what, screen = false }: { restore: (data: T) => void; ready?: boolean; what: string; /** A whole screen (invoice, bill): the sidebar opens it while it's unsaved. */ screen?: boolean },
): Draft {
  const { user } = useStaff();
  const { companyId } = useCurrentCompany();
  const key = formKey ? `${PREFIX}${user.uid}:${companyId}:${formKey}` : null;
  const location = useLocation();
  const route = `${location.pathname}${location.search}`;
  const json = JSON.stringify(snapshot);
  const [phase, setPhase] = useState<"checking" | "asking" | "live">("checking");
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  const [old, setOld] = useState<Stored | null>(null);
  const [el, setEl] = useState<HTMLElement | null>(null);
  /** The form as it was before anything was restored: unchanged from this = nothing to remember. */
  const blank = useRef<string | null>(null);
  const touched = useRef(false);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const jsonRef = useRef(json);
  jsonRef.current = json;

  // Once ready: bring back what was left here.
  useEffect(() => {
    if (!key || !ready || phase !== "checking") return;
    sweepOld();
    blank.current = jsonRef.current;
    const d = read(key);
    if (!d) return setPhase("live");
    if (Date.now() - d.at < HOUR_MS) {
      restoreRef.current(d.data as T);
      setRestoredAt(d.at);
      touched.current = true;
      setPhase("live");
    } else {
      setOld(d);
      setPhase("asking");
    }
  }, [key, ready, phase]);

  // Remember every change made by the person (saved at once, so leaving never loses the last one).
  useEffect(() => {
    if (!key || phase !== "live" || !touched.current) return;
    if (json === blank.current) remove(key);
    else write(key, { at: Date.now(), data: JSON.parse(json), ...(screen ? { route } : {}) });
  }, [key, json, phase, route, screen]);

  useEffect(() => {
    if (!el) return;
    const on = () => {
      touched.current = true;
    };
    el.addEventListener("pointerdown", on, true);
    el.addEventListener("keydown", on, true);
    return () => {
      el.removeEventListener("pointerdown", on, true);
      el.removeEventListener("keydown", on, true);
    };
  }, [el]);

  const clear = useCallback(() => {
    touched.current = false;
    if (key) remove(key);
    setRestoredAt(null);
  }, [key]);

  const startOver = () => {
    if (key) remove(key);
    touched.current = false;
    if (blank.current) restoreRef.current(JSON.parse(blank.current) as T);
    setRestoredAt(null);
  };

  const notice =
    phase === "asking" && old ? (
      <Dialog
        title={`Unsaved ${what}`}
        onClose={() => {
          // Closing the question keeps the work: same as Continue.
          restoreRef.current(old.data as T);
          setRestoredAt(old.at);
          touched.current = true;
          setOld(null);
          setPhase("live");
        }}
        footer={
          <>
            <Button
              onClick={() => {
                if (key) remove(key);
                setOld(null);
                setPhase("live");
              }}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                restoreRef.current(old.data as T);
                setRestoredAt(old.at);
                touched.current = true;
                setOld(null);
                setPhase("live");
              }}
            >
              Continue
            </Button>
          </>
        }
      >
        <p className="text-body text-ink">
          You started this {what} at {when(old.at)} and didn&apos;t save it. Continue where you left off, or discard it?
        </p>
      </Dialog>
    ) : restoredAt ? (
      <Banner
        tone="info"
        className="mb-3"
        action={
          <Button size="sm" onClick={startOver}>
            Start over
          </Button>
        }
      >
        Brought back the {what} you were filling at {when(restoredAt)}.
      </Banner>
    ) : null;

  return { ref: setEl, clear, notice };
}
