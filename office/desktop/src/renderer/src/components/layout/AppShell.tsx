import { logError } from "@/lib/log";
import clsx from "clsx";
import { useWebsiteWaiting } from "@/features/approvals/WebsiteApprovals";
import { ChevronsUpDown, Download, FlaskConical, LogOut, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, WifiOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import mark from "@/assets/logo-mark.png";
import { modKey, SheetOverlayContext } from "@/components/ui";
import { updateActions, useUpdate } from "@/features/updates/updateStore";
import { navFor, type NavItem } from "@/lib/access";
import { usingEmulators } from "@/lib/firebase";
import { useOnline } from "@/hooks/useConnection";
import { useProductionRequests } from "@/hooks/useProductionRequests";
import { useRecipeRequests } from "@/hooks/useRecipeRequests";
import { useRealBooks } from "@/hooks/useSales";
import { useSession, useStaff } from "@/features/auth/session";
import { CommandPalette } from "./CommandPalette";
import { CompanyProvider, useCompany } from "@/features/companies/CompanyContext";
import { resumeRoute } from "@/lib/drafts";
import { CompanySwitcher } from "@/features/companies/CompanySwitcher";
import { useBusyCount } from "@/lib/screenLoading";
import { checkInDevice } from "@/services/deviceService";
import { Spinner } from "@/components/ui";

const isMac = (window.office?.platform ?? (navigator.platform.toLowerCase().includes("mac") ? "darwin" : "")) === "darwin";
const inDesktopApp = Boolean(window.office);

// Remembered per computer. Storage can be unavailable (private window, blocked site data),
// so the sidebar simply starts open if it can't be read.
const COLLAPSED_KEY = "office.sidebarCollapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function saveCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // Not remembered — fine.
  }
}

export function AppShell() {
  return (
    <CompanyProvider>
      <Shell />
    </CompanyProvider>
  );
}

function Shell() {
  const { role, user, profile, access } = useStaff();
  // Our record of the computers using the app: on sign-in, then every 5 minutes while open.
  useEffect(() => {
    const who = { uid: user.uid, name: profile.name, role };
    void checkInDevice(who);
    const t = window.setInterval(() => void checkInDevice(who), 5 * 60_000);
    return () => window.clearInterval(t);
  }, [user.uid, profile.name, role]);
  // Crashes of the app's background process since last time go to clientLogs with the other
  // app errors, so the daily error email sees them (31 Dec 2026).
  useEffect(() => {
    void window.office
      ?.takeCrashReports?.()
      .then((list) => list.forEach((c) => logError("Background process crash", new Error(c.message), { at: c.at, detail: c.detail })))
      .catch(() => undefined);
  }, [user.uid]);
  const { companyId, company } = useCompany();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const items = useMemo(() => navFor(access), [role]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null);
  // Refresh (top bar): reloads the current screen — every list and figure is read again.
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => saveCollapsed(collapsed), [collapsed]);

  // Keyboard: ⌘/Ctrl+K opens the palette; ⌘/Ctrl+B collapses the sidebar; ⌘/Ctrl+1…6 jumps to a screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        setCollapsed((c) => !c);
        return;
      }
      const target = items.find((i) => i.shortcut === e.key);
      if (target) {
        e.preventDefault();
        navigate(resumeRoute(user.uid, companyId, target.path) ?? target.path);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, navigate, user.uid, companyId]);

  return (
    <div className="flex h-full bg-canvas">
      <Sidebar
        items={items}
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
        onSearch={() => setPaletteOpen(true)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar items={items} onRefresh={() => setRefreshKey((k) => k + 1)} company={company ?? { name: "Technofluid Lubricants", line: "main" }} />
        {/* ONE white sheet per screen, inset 8px. Every screen is a <Page> (or a <Workspace>) inside it.
            The overlay layer above it is where <SidePanel>s open, over the sheet's right side. */}
        <div className="relative m-2 min-h-0 flex-1">
          <main className="absolute inset-0 overflow-auto rounded-sheet border border-line bg-surface shadow-card">
            <SheetOverlayContext.Provider value={overlay}>
              {/* A new key per company: every screen reloads its data when the company changes. */}
              <Outlet key={`${companyId}:${refreshKey}`} />
            </SheetOverlayContext.Provider>
          </main>
          <ScreenLoader screen={`${companyId}:${refreshKey}:${pathname}`} />
          <div ref={setOverlay} className="pointer-events-none absolute inset-0 z-30 overflow-hidden rounded-sheet" />
        </div>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={items} />
    </div>
  );
}

/* ─── Sidebar ─────────────────────────────────────────────────────────────────── */

function Sidebar({
  items,
  collapsed,
  onToggle,
  onSearch,
}: {
  items: NavItem[];
  collapsed: boolean;
  onToggle: () => void;
  onSearch: () => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const item of items) map.set(item.group, [...(map.get(item.group) ?? []), item]);
    return [...map.entries()];
  }, [items]);

  const waiting = useApprovalsWaiting();
  const { user } = useStaff();
  const { companyId } = useCompany();
  const navigate = useNavigate();

  return (
    // Collapsed width still clears the Mac traffic lights (they end at ~68px).
    <aside className={clsx("flex shrink-0 flex-col bg-sidebar text-white/70 transition-[width] duration-150 ease-out", collapsed ? "w-[72px]" : "w-[232px]")}>
      {/* Room for the Mac traffic lights; draggable. */}
      <div className={clsx("app-drag flex shrink-0 items-end pb-4", collapsed ? "justify-center px-2" : "px-4", isMac && inDesktopApp ? "h-[84px]" : "h-16")}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-control bg-white/[0.08]">
            <img src={mark} alt="" aria-hidden className="size-5" />
          </span>
          {collapsed ? null : (
            <span className="min-w-0">
              <span className="block truncate text-body font-semibold text-white">Technofluid Office</span>
              <span className="block truncate text-caption text-white/45">Technofluid Lubricants</span>
            </span>
          )}
        </div>
      </div>

      <CompanySwitcher variant="sidebar" collapsed={collapsed} />

      <button
        type="button"
        onClick={onSearch}
        title={collapsed ? `Search or jump to… (${modKey()} K)` : undefined}
        aria-label="Search or jump to"
        className={clsx(
          "mb-2 flex h-8 shrink-0 items-center gap-2 rounded-control bg-white/[0.07] text-label text-white/50 transition-colors hover:bg-white/[0.12] hover:text-white/80",
          collapsed ? "mx-auto w-10 justify-center" : "mx-3 px-2.5",
        )}
      >
        <Search className="size-4 shrink-0 opacity-70" />
        {collapsed ? null : (
          <>
            <span className="flex-1 truncate text-left">Search or jump to…</span>
            <span className="text-caption text-white/35">{modKey()} K</span>
          </>
        )}
      </button>

      <nav className="flex-1 overflow-x-hidden overflow-y-auto px-3 pb-3" aria-label="Main">
        {groups.map(([group, groupItems], index) => (
          <div key={group} className="mb-2">
            {collapsed ? (
              index > 0 ? <div className="mx-2 mb-2 h-px bg-white/[0.08]" aria-hidden /> : null
            ) : (
              <p className="px-2.5 pt-3 pb-1 text-caption whitespace-nowrap text-white/40">{group}</p>
            )}
            {groupItems.map((item) => {
              const count = item.path === "/approvals" ? waiting : 0;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  end={item.path === "/"}
                  onClick={(e) => {
                    // A half-filled invoice or bill under this section opens straight away.
                    const resume = resumeRoute(user.uid, companyId, item.path);
                    if (resume) {
                      e.preventDefault();
                      navigate(resume);
                    }
                  }}
                  title={item.shortcut ? `${item.label} (${modKey()}${item.shortcut})` : collapsed ? item.label : undefined}
                  aria-label={collapsed ? (count ? `${item.label}, ${count} waiting` : item.label) : undefined}
                  className={({ isActive }) =>
                    clsx(
                      "group relative flex h-8 items-center gap-2.5 rounded-control text-body font-medium transition-colors",
                      collapsed ? "justify-center" : "px-2.5",
                      isActive ? "bg-sidebar-active text-white" : "hover:bg-white/[0.06] hover:text-white",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive ? <span className="absolute -left-3 h-5 w-[3px] rounded-r bg-brand-orange" aria-hidden /> : null}
                      <item.icon className={clsx("size-4 shrink-0", isActive ? "opacity-100" : "opacity-70 group-hover:opacity-100")} />
                      {collapsed ? (
                        count ? <span className="absolute top-1 right-2 size-2 rounded-full bg-brand-orange" aria-hidden /> : null
                      ) : (
                        <>
                          <span className="flex-1 truncate">{item.label}</span>
                          {count ? (
                            <span className="num inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-orange px-1.5 text-caption font-semibold text-sidebar" title={`${count} waiting for your approval`}>
                              {count}
                            </span>
                          ) : null}
                        </>
                      )}
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      <UpdateButton collapsed={collapsed} />
      <StatusNotes collapsed={collapsed} />

      <button
        type="button"
        onClick={onToggle}
        title={collapsed ? `Expand sidebar (${modKey()} B)` : undefined}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!collapsed}
        className={clsx(
          "group mb-1 flex h-8 shrink-0 items-center gap-2.5 rounded-control text-label text-white/45 transition-colors hover:bg-white/[0.06] hover:text-white",
          collapsed ? "mx-auto w-10 justify-center" : "mx-3 px-2.5",
        )}
      >
        {collapsed ? <PanelLeftOpen className="size-4 shrink-0" /> : <PanelLeftClose className="size-4 shrink-0" />}
        {collapsed ? null : (
          <>
            <span className="flex-1 truncate text-left">Collapse sidebar</span>
            <span className="text-caption text-white/30 opacity-0 transition-opacity group-hover:opacity-100">{modKey()}B</span>
          </>
        )}
      </button>

      <UserMenu collapsed={collapsed} />

      {/* Which version this is, for when someone reports a problem. */}
      <p className={clsx("selectable shrink-0 pb-2 text-caption text-white/30", collapsed ? "text-center" : "px-5")} title="App version">
        {collapsed ? `v${__APP_VERSION__}` : `Version ${__APP_VERSION__}`}
      </p>
    </aside>
  );
}

/** Whoever approves requests: how many are waiting (shown on the Approvals row), website sign-ups and orders included. */
function useApprovalsWaiting(): number {
  const { access } = useStaff();
  const approves = access.rights.has("approvals");
  const pending = useRecipeRequests(approves ? { pending: true } : null);
  const runs = useProductionRequests(approves ? { pending: true } : null);
  const web = useWebsiteWaiting(approves);
  if (!approves) return 0;
  return (pending.status === "ready" ? pending.data.length : 0) + (runs.status === "ready" ? runs.data.length : 0) + web.count;
}

/**
 * Exceptions only, above the user: working offline, and which data this is when it isn't the
 * live company. When everything is normal (online, live data) nothing shows.
 */
function StatusNotes({ collapsed }: { collapsed: boolean }) {
  const online = useOnline();
  const realBooks = useRealBooks();
  const notes: Array<{ key: string; icon: typeof WifiOff; label: string; title: string; tone: string }> = [];
  if (!online)
    notes.push({ key: "offline", icon: WifiOff, label: "Offline, will sync", title: "Offline. You can keep working; changes sync when the internet is back", tone: "bg-warning-soft text-warning" });
  if (usingEmulators && realBooks)
    notes.push({ key: "real", icon: FlaskConical, label: "Real books", title: "These test emulators post to Technofluid's real Humble Ledger company", tone: "bg-danger-fill text-white" });
  else if (usingEmulators) notes.push({ key: "test", icon: FlaskConical, label: "Test data", title: "This is test data on this computer, not Technofluid's live company", tone: "bg-white/[0.1] text-white/80" });
  if (notes.length === 0) return null;
  return (
    <div className={clsx("mb-2 flex shrink-0 flex-col gap-1", collapsed ? "items-center" : "px-3")}>
      {notes.map((n) => (
        <span
          key={n.key}
          role="status"
          title={n.title}
          aria-label={collapsed ? n.label : undefined}
          className={clsx("inline-flex h-7 items-center gap-2 rounded-control text-label font-medium", collapsed ? "w-10 justify-center" : "px-2.5", n.tone)}
        >
          <n.icon className="size-4 shrink-0" />
          {collapsed ? null : n.label}
        </span>
      ))}
    </div>
  );
}

function UserMenu({ collapsed }: { collapsed: boolean }) {
  const { profile, role, access } = useStaff();
  const { signOut } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  const initials = profile.name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div ref={ref} className="relative border-t border-white/[0.08] p-2">
      {open ? (
        <div
          className={clsx(
            "absolute bottom-full left-2 z-20 mb-1 rounded-control border border-line bg-surface p-1 text-ink shadow-pop",
            // Collapsed sidebar is too narrow for the menu — let it spill over the page.
            collapsed ? "w-[220px]" : "right-2",
          )}
        >
          <div className="px-2.5 py-2">
            <p className="truncate text-body font-medium">{profile.name}</p>
            <p className="truncate text-caption text-ink-muted">{profile.email || access.roleName}</p>
          </div>
          <div className="my-1 h-px bg-line" />
          <button
            type="button"
            onClick={() => void signOut()}
            className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2.5 text-body text-ink hover:bg-surface-alt"
          >
            <LogOut className="size-4 text-ink-muted" />
            Sign out
          </button>
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={collapsed ? `${profile.name}, ${access.roleName}` : undefined}
        title={collapsed ? `${profile.name} · ${access.roleName}` : undefined}
        className={clsx(
          "flex w-full items-center gap-2.5 rounded-control py-1.5 text-left transition-colors hover:bg-white/[0.06]",
          collapsed ? "justify-center" : "px-2",
        )}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white/[0.12] text-caption font-semibold text-white">
          {initials || "?"}
        </span>
        {collapsed ? null : (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-label font-medium text-white">{profile.name}</span>
              <span className="block truncate text-caption text-white/45">{access.roleName}</span>
            </span>
            <ChevronsUpDown className="size-4 text-white/40" />
          </>
        )}
      </button>
    </div>
  );
}

/* ─── Top bar ─────────────────────────────────────────────────────────────────── */

/** The orange bar above the sheet with the screen's name. Drags the window; on Windows the
 *  minimise/maximise/close buttons sit at its right end (main/index.ts colours them to match). */
function TopBar({ items, onRefresh, company }: { items: NavItem[]; onRefresh: () => void; company: { name: string; line: string } | null }) {
  const { pathname } = useLocation();
  const current = items.find((i) => (i.path === "/" ? pathname === "/" : pathname.startsWith(i.path)));
  const [spin, setSpin] = useState(false);
  return (
    <header
      className={clsx(
        "app-drag relative flex h-11 shrink-0 items-center bg-gradient-to-r from-brand-orange to-[#f39a5f] text-white",
        !isMac && inDesktopApp && "pr-[150px]",
      )}
    >
      <h1 className="pointer-events-none min-w-0 flex-1 truncate pr-3 pl-5 text-[15px] font-semibold text-white xl:absolute xl:left-1/2 xl:max-w-[34%] xl:flex-none xl:-translate-x-1/2 xl:px-0">{current?.label ?? "Technofluid Office"}</h1>
      {company ? (
        // The company you're working in, gently blinking so it's never missed (Sharnya, 30 Nov 2026).
        <span
          className="app-no-drag mr-2 ml-auto max-w-56 company-blink truncate rounded-control bg-black/45 px-2.5 py-1 text-label font-semibold text-white shadow-sm"
          title={company.line === "main" ? `You're working in ${company.name}` : `You're working in ${company.name}. Money only: sales, purchases and stock belong to the main business`}
        >
          {company.name}
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => {
          onRefresh();
          setSpin(true);
          window.setTimeout(() => setSpin(false), 700);
        }}
        title="Refresh this screen"
        className={clsx("app-no-drag mr-3 flex h-7 items-center gap-1.5 rounded-control bg-white/15 px-2.5 text-label font-medium text-white transition-colors hover:bg-white/25", !company && "ml-auto")}
      >
        <RefreshCw className={clsx("size-4", spin && "animate-spin")} aria-hidden />
        Refresh
      </button>
    </header>
  );
}

/* ─── Update ──────────────────────────────────────────────────────────────────── */

/** After "Later" on the update pop-up: a way back to it, until the app restarts on the new version. */
function UpdateButton({ collapsed }: { collapsed: boolean }) {
  const { update, hidden } = useUpdate();
  if (!hidden || (update.kind !== "available" && update.kind !== "downloaded" && update.kind !== "error")) return null;
  const version = update.kind === "error" ? "" : update.version;
  const label = update.kind === "downloaded" ? "Restart to update" : update.kind === "error" ? "Update failed" : "Update available";
  return (
    <button
      type="button"
      onClick={updateActions.show}
      title={collapsed ? `${label}${version ? ` (${version})` : ""}` : undefined}
      aria-label={collapsed ? label : undefined}
      className={clsx(
        "mb-2 flex h-8 shrink-0 items-center gap-2.5 rounded-control bg-brand-orange text-label font-medium text-white transition-colors hover:bg-accent",
        collapsed ? "mx-auto w-10 justify-center" : "mx-3 px-2.5",
      )}
    >
      <Download className="size-4 shrink-0" />
      {collapsed ? null : (
        <>
          <span className="flex-1 truncate text-left">{label}</span>
          {version ? <span className="text-caption text-white/80">{version}</span> : null}
        </>
      )}
    </button>
  );
}

/**
 * One loader per screen: covers the sheet until every list and figure the screen asked for
 * has loaded (or 10 s have passed), so it appears all at once instead of a spinner per tile.
 * After that, a later load (a refresh in the background) shows only a thin bar at the top.
 */
function ScreenLoader({ screen }: { screen: string }) {
  const busy = useBusyCount();
  const [shown, setShown] = useState<string | null>(null);
  const ready = shown === screen;
  useEffect(() => {
    if (ready) return;
    // Wait a moment for the screen's data hooks to start; reveal once none is fetching.
    const t = window.setTimeout(() => setShown(screen), busy > 0 ? 10_000 : 150);
    return () => window.clearTimeout(t);
  }, [busy, ready, screen]);
  if (!ready) {
    return (
      <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 rounded-sheet border border-line bg-surface">
        <Spinner className="size-6 text-accent" />
        <p className="text-label text-ink-muted">Loading…</p>
      </div>
    );
  }
  return busy > 0 ? (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden rounded-t-sheet">
      <div className="h-full w-1/3 animate-[loadbar_1.1s_ease-in-out_infinite] bg-accent" />
    </div>
  ) : null;
}
