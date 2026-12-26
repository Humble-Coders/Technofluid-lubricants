import { Component, type ErrorInfo, type ReactNode } from "react";

import { logError } from "@/lib/log";

/** A screen crashed: say so plainly, offer a reload, and report it for developers. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logError("Screen crashed", error, { componentStack: info.componentStack?.slice(0, 2000) });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{ display: "flex", minHeight: "100vh", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 24, textAlign: "center", fontFamily: "system-ui, sans-serif" }}>
        <h2 style={{ fontSize: 18, fontWeight: 600 }}>Something went wrong</h2>
        <p style={{ maxWidth: 420, fontSize: 14, color: "#555" }}>This screen couldn&apos;t open. Reload the app; if it keeps happening, tell us what you were doing.</p>
        <button type="button" onClick={() => window.location.reload()} style={{ borderRadius: 10, padding: "8px 16px", background: "#1f5fbf", color: "white", fontWeight: 600, border: 0, cursor: "pointer" }}>
          Reload
        </button>
      </div>
    );
  }
}
