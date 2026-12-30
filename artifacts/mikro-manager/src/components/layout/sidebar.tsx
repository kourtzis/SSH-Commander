import { type RefObject, useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { useIsMobile } from "@/hooks/use-mobile";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarNav, SecurityLink, WaitingBadge } from "./sidebar-nav";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/auth-context";
import { useJobAwareSignOut } from "@/contexts/job-navigation";
import { playAttentionSound } from "@/lib/attention-sound";
import { LogOut, Menu, Moon, Search, Sun } from "lucide-react";
import { APP_VERSION } from "@/lib/version";
import { ChangelogDialog } from "@/components/changelog-dialog";
import { useTheme } from "@/contexts/theme-context";
import { MakerCredit } from "@/components/maker-credit";

export function AppSidebar({ opener, onSearch }: {
  // Receives the control that stays visible while the page switcher is open.
  opener: RefObject<HTMLButtonElement | null>;
  onSearch: () => void;
}) {
  const [location] = useLocation();
  const { user } = useAuth();
  const logout = useJobAwareSignOut();
  const [mobileOpen, setMobileOpen] = useState(false);

  const mobile = useIsMobile();
  useEffect(() => setMobileOpen(false), [location, mobile]);
  // Two modal dialogs must not overlap. The switcher opens once the menu has
  // closed and handed focus back to its button.
  const searchAfterClose = useRef(false);
  function search() {
    if (!mobile) return onSearch();
    searchAfterClose.current = true;
    setMobileOpen(false);
  }
  const apple = /^(mac|iphone|ipad)/i.test(navigator.platform);

  const { theme, toggle: toggleTheme } = useTheme();

  // Global parked-tasks badge. Polled every 10s; the API endpoint is in
  // memory and effectively free to query. Plays a beep on the rising
  // edge so an operator working in another tab gets pulled back here.
  const baseUrl = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
  const lastParkedRef = useRef(0);
  const { data: parkedAll = [] } = useQuery({
    queryKey: ["global-parked-tasks"],
    queryFn: async () => {
      const r = await fetch(`${baseUrl}/api/tasks/parked`, { credentials: "include" });
      if (!r.ok) return [] as Array<{ taskId: number }>;
      return r.json() as Promise<Array<{ taskId: number }>>;
    },
    enabled: !!user && !user.scoped,
    refetchInterval: 10_000,
  });
  useEffect(() => {
    const prev = lastParkedRef.current;
    const next = parkedAll.length;
    if (next > prev) playAttentionSound();
    lastParkedRef.current = next;
  }, [parkedAll.length]);
  const parkedCount = parkedAll.length;
  const sidebarContent = (
    <div className="flex h-full flex-col overflow-y-auto bg-sidebar text-sidebar-foreground [&_:focus-visible]:outline-2 [&_:focus-visible]:-outline-offset-2 [&_:focus-visible]:outline-ring">
      <div className="flex items-center gap-3 px-5 py-4">
        <img src={`${import.meta.env.BASE_URL}logo.png`} alt="" className="size-9 rounded-lg bg-primary/10 p-1" />
        <div>
          <div className="font-display text-lg font-bold tracking-tight">SSH Commander</div>
          <ChangelogDialog>
            <button className="block text-xs text-muted-foreground hover:underline" aria-label={`View changelog for version ${APP_VERSION}`}>v{APP_VERSION}</button>
          </ChangelogDialog>
        </div>
      </div>
      <div className="px-3 pb-3">
        <button type="button" ref={mobile ? undefined : opener} onClick={search} aria-haspopup="dialog" aria-keyshortcuts={mobile ? undefined : apple ? "Meta+K" : "Control+K"}
          className="flex min-h-11 w-full items-center gap-3 rounded-lg border border-sidebar-border px-3 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground md:min-h-9">
          <Search aria-hidden className="size-[18px] shrink-0" />
          <span className="flex-1 text-left">Search pages</span>
          {/* The shortcut does nothing while the phone menu is open. */}
          {!mobile && <kbd aria-hidden className="rounded border border-sidebar-border bg-sidebar-accent px-1.5 font-sans text-xs">{apple ? "⌘K" : "Ctrl K"}</kbd>}
        </button>
      </div>
      <SidebarNav admin={user?.role === "admin"} count={parkedCount} />
      <div className="border-t border-sidebar-border p-3">
        <div className="mb-1 flex items-center gap-3 px-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 font-semibold" aria-hidden>
            {user?.username?.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{user?.username}</div>
            <div className="text-xs capitalize text-muted-foreground">{user?.role}</div>
          </div>
          <button type="button" onClick={toggleTheme} data-testid="theme-toggle" className="rounded-lg p-3 hover:bg-sidebar-accent"
            aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"} title={theme === "dark" ? "Use light theme" : "Use dark theme"}>
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
        <SecurityLink />
        <button onClick={() => logout()} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-red-400 hover:bg-red-500/10 [.light_&]:text-red-700 md:min-h-9">
          <LogOut className="size-[18px]" /> Sign Out
        </button>
        <MakerCredit compact />
      </div>
    </div>
  );

  if (!mobile) return (
    <aside className="fixed inset-y-0 left-0 z-50 hidden w-64 border-r border-sidebar-border md:block">
      {sidebarContent}
    </aside>
  );

  return (
    <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
      <SheetTrigger ref={opener} aria-label={parkedCount ? `Open menu, ${parkedCount} waiting for input` : "Open menu"}
        className="fixed left-3 top-3 z-40 flex min-h-11 items-center gap-2 rounded-xl border border-sidebar-border bg-sidebar px-3 text-sidebar-foreground shadow-lg">
        <Menu className="size-5" />
        <WaitingBadge count={parkedCount} />
      </SheetTrigger>
      <SheetContent side="left" aria-describedby={undefined} className="w-72 max-w-[95vw] gap-0 p-0 motion-reduce:animate-none [&>button]:-m-2 [&>button]:p-3"
        onCloseAutoFocus={() => {
          if (!searchAfterClose.current) return;
          searchAfterClose.current = false;
          onSearch();
        }}
        onClick={event => {
          if (event.target instanceof Element && event.target.closest("a[href]")) setMobileOpen(false);
        }}>
        <SheetTitle className="sr-only">Main navigation</SheetTitle>
        {sidebarContent}
      </SheetContent>
    </Sheet>
  );
}
