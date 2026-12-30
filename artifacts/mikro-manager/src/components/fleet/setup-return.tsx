import { useEffect } from "react";
import { Link } from "wouter";
import { useLocationProperty } from "wouter/use-browser-location";
import { useAuth } from "@/contexts/auth-context";

// Setup marks browser history entries, never the address. "fromSetup" is on a
// page the checklist opened, and "toSetup" is on the Dashboard entry to return
// to. Both hold the viewer's ID, so a mark left by another account is ignored.
export const isReturning = (viewerId: number) => window.history.state?.toSetup === viewerId;
export function markReturn(viewerId?: number) {
  window.history.replaceState({ ...window.history.state, toSetup: viewerId }, "");
}

export function BackToSetup() {
  const { user } = useAuth();
  const viewerId = user?.role === "admin" ? user.id : undefined;
  const address = useLocationProperty(() => window.location.href);
  const shown = useLocationProperty(
    () => viewerId !== undefined && window.history.state?.fromSetup === viewerId,
  );
  useEffect(() => {
    if (!shown) return;
    const { pathname } = new URL(address);
    // Tabs, filters and pages of results add entries with a new address to the
    // same visit, so the mark follows them. Opening the same address again, as
    // the menu does, starts an ordinary visit.
    function carry() {
      const { location, history } = window;
      if (location.pathname !== pathname || location.href === address || history.state?.fromSetup) return;
      history.replaceState({ ...history.state, fromSetup: viewerId }, "");
    }
    window.addEventListener("pushState", carry);
    window.addEventListener("replaceState", carry);
    return () => {
      window.removeEventListener("pushState", carry);
      window.removeEventListener("replaceState", carry);
    };
  }, [shown, address, viewerId]);
  if (!shown) return null;
  return (
    <Link
      href="/"
      state={{ toSetup: viewerId }}
      className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium hover:text-primary md:mb-3 md:min-h-6"
    >
      <span aria-hidden>←</span> <span className="underline underline-offset-4">Back to setup</span>
    </Link>
  );
}
