"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { useNotifications } from "@/lib/hooks/useNotifications";
import { markNotificationRead } from "@/lib/services/notificationService";

const when = (d: Date | null) => (d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");

/** A bell with a count of unread messages; opening one marks it read and goes to its page. */
export function NotificationBell({ uid }: { uid: string | null }) {
  const router = useRouter();
  const rows = useNotifications(uid);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = rows.filter((r) => !r.read).length;

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (!uid) return null;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        aria-label={unread ? `${unread} new notifications` : "Notifications"}
        aria-expanded={open}
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread ? <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-white px-1 text-[10px] font-bold leading-4 text-brandOrange">{unread > 9 ? "9+" : unread}</span> : null}
      </button>
      {open ? (
        <div className="absolute right-0 z-30 mt-2 w-80 overflow-hidden rounded-xl border border-border bg-surface text-textPrimary shadow-xl">
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-textSecondary">Nothing new.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-border overflow-auto">
              {rows.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      if (!n.read) void markNotificationRead(n.id).catch(() => undefined);
                      if (n.link) router.push(n.link);
                    }}
                    className={`block w-full px-4 py-3 text-left hover:bg-page ${n.read ? "" : "bg-brandOrange/5"}`}
                  >
                    <p className={`text-sm ${n.read ? "text-textPrimary" : "font-semibold text-textPrimary"}`}>{n.title}</p>
                    {n.body ? <p className="text-xs text-textSecondary">{n.body}</p> : null}
                    <p className="mt-0.5 text-[11px] text-textSecondary">{when(n.createdAt)}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
