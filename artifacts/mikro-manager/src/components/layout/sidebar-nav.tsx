import { useAuth } from "@/contexts/auth-context";
import type { SidebarPage, User } from "@workspace/api-client-react";
import { PinEditor, usePersonalPins } from "./sidebar-pins";
import { useSectionChoices, type SectionId } from "./sidebar-sections";
import { useInbox } from "@/components/fleet/health-lists";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link, useLocation } from "wouter";
import {
  MapPinned,
  Workflow,
  Activity,
  Archive,
  Bell,
  ChevronDown,
  Clock,
  Code2,
  GitCompare,
  KeyRound,
  LayoutDashboard,
  Network,
  PlaySquare,
  Rocket,
  RotateCcw,
  ScrollText,
  Server,
  Cpu,
  ShieldCheck,
  Terminal,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Destination = {
  name: string;
  href: string;
  icon: LucideIcon;
  pageId?: SidebarPage;
  // Other words people search for. Never shown, and never grant access. Avoid
  // words from another page's name, which would compete with that page.
  aliases?: string[];
};
export type Pinnable = Destination & { pageId: SidebarPage };
type Section = { id: SectionId; name: string; adminOnly?: boolean; items: Pinnable[] };
const fixed = [
  { name: "Dashboard", href: "/", icon: LayoutDashboard, aliases: ["home", "overview"] },
  { name: "Alerts", href: "/alerts", icon: Bell, aliases: ["notifications", "inbox"] },
  {
    name: "Approvals & compliance", href: "/governance", icon: ShieldCheck,
    aliases: ["governance", "policies"],
  },
];
const security = {
  name: "Account & Security", href: "/security", icon: ShieldCheck,
  aliases: ["2FA", "two-factor", "API tokens"],
};
const firmware: Pinnable = {
  pageId: "firmware", name: "Firmware inventory", href: "/firmware", icon: Cpu,
  aliases: ["versions"],
};
const sections: Section[] = [
  {
    id: "fleet",
    name: "Fleet",
    items: [
      {
        pageId: "devices", name: "Devices", href: "/routers", icon: Server,
        aliases: ["routers", "switches"],
      },
      { pageId: "topology", name: "Topology", href: "/topology", icon: MapPinned, aliases: ["network map"] },
      { pageId: "groups", name: "Groups", href: "/groups", icon: Network, aliases: ["smart groups"] },
      firmware,
    ],
  },
  {
    id: "automation",
    name: "Automation",
    items: [
      { pageId: "jobs", name: "Batch Jobs", href: "/jobs", icon: PlaySquare, aliases: ["tasks", "runs"] },
      {
        pageId: "changes", name: "Runbooks & changes", href: "/changes", icon: Workflow,
        aliases: ["playbooks", "workflows"],
      },
      {
        pageId: "scheduler", name: "Scheduler", href: "/scheduler", icon: Clock,
        aliases: ["schedules", "calendar", "recurring"],
      },
      {
        pageId: "snippets", name: "Snippets", href: "/snippets", icon: Code2,
        aliases: ["scripts", "commands"],
      },
    ],
  },
  {
    id: "maintenance",
    name: "Maintenance",
    items: [
      { pageId: "backups", name: "Backups", href: "/backups", icon: Archive, aliases: ["exports"] },
      {
        pageId: "drift", name: "Configuration Drift", href: "/drift", icon: GitCompare,
        aliases: ["baselines", "golden configs"],
      },
      { pageId: "upgrades", name: "Upgrades", href: "/upgrades", icon: Rocket, aliases: ["updates"] },
    ],
  },
  {
    id: "administration",
    name: "Administration",
    adminOnly: true,
    items: [
      {
        pageId: "operations", name: "Operations", href: "/admin/operations", icon: Activity,
        aliases: ["queue", "health"],
      },
      {
        pageId: "credentials", name: "Credentials", href: "/credentials", icon: KeyRound,
        aliases: ["passwords", "jump hosts"],
      },
      {
        pageId: "terminals", name: "Terminals", href: "/admin/terminals", icon: Terminal,
        aliases: ["SSH sessions", "console"],
      },
      { pageId: "users", name: "Users", href: "/users", icon: Users, aliases: ["operators", "permissions"] },
      {
        pageId: "audit", name: "Audit Log", href: "/audit", icon: ScrollText,
        aliases: ["history", "activity"],
      },
    ],
  },
];

function visibleSections(admin: boolean) {
  return sections.filter((section) => admin || !section.adminOnly);
}

export function sidebarDestinations(admin: boolean, user?: User | null): Destination[] {
  if (user?.scoped) {
    const ops = user.scopeOps ?? [];
    return [
      fixed[0],
      ...(ops.includes("view") ? [sections[0].items[0], sections[0].items[1], firmware] : []),
      ...(ops.includes("run") ? [sections[1].items[0]] : []),
      ...(ops.some((op) => ["run", "compliance", "review"].includes(op)) ? [fixed[2]] : []),
      security,
    ];
  }
  return [...fixed, ...visibleSections(admin).flatMap((section) => section.items), security];
}

export function WaitingBadge({ count }: { count: number }) {
  if (!count) return null;
  const label = `${count} device${count === 1 ? "" : "s"} waiting for input`;
  return (
    <span
      title={label}
      className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1.5 text-xs font-bold tracking-normal text-black"
    >
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function matches(path: string, href: string) {
  return path === href || (href !== "/" && path.startsWith(`${href}/`));
}

export function SidebarLink({
  name,
  href,
  icon: Icon,
  count = 0,
  unread = 0,
}: Destination & { count?: number; unread?: number }) {
  const [path] = useLocation();
  const active = matches(path, href);
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active, path]);
  return (
    <Link
      ref={ref}
      href={href}
      aria-current={active ? (path === href ? "page" : "location") : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm md:min-h-9 hover:bg-sidebar-accent",
        active
          ? "bg-primary/10 font-semibold text-sidebar-foreground ring-1 ring-inset ring-primary/40"
          : "text-muted-foreground hover:text-sidebar-foreground",
      )}
    >
      <Icon aria-hidden className={cn("size-[18px] shrink-0", active && "text-primary")} />
      <span className="flex-1">{name}</span>
      {unread > 0 && (
        <span className="rounded-full bg-primary/15 px-2 text-xs font-semibold text-primary">
          {unread}
          <span className="sr-only"> unread notifications</span>
        </span>
      )}
      <WaitingBadge count={count} />
    </Link>
  );
}

function NavSection({
  section,
  count,
  active,
  open,
  toggle,
}: {
  section: Section;
  count: number;
  active: boolean;
  open: boolean;
  toggle: () => void;
}) {
  const id = `nav-${section.name}`;

  return (
    <section>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={toggle}
          className={cn(
            "flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-[11px] font-semibold uppercase tracking-widest hover:bg-sidebar-accent md:min-h-9",
            active ? "text-sidebar-foreground" : "text-muted-foreground",
          )}
        >
          {active && (
            <span className="size-1.5 rounded-full bg-primary">
              <span className="sr-only">Current section:</span>
            </span>
          )}
          {section.name}
          <span className="ml-auto" />
          {!open && <WaitingBadge count={count} />}
          <ChevronDown
            aria-hidden
            className={cn("size-4 motion-safe:transition-transform", !open && "-rotate-90")}
          />
        </button>
      </h2>
      <div id={id} hidden={!open}>
        {section.items.map((item) => (
          <SidebarLink key={item.href} {...item} count={item.href === "/jobs" ? count : 0} />
        ))}
      </div>
    </section>
  );
}

export function SidebarNav({ admin, count }: { admin: boolean; count: number }) {
  const { user } = useAuth();
  const [path] = useLocation();
  const { data: inbox } = useInbox({}, !user?.scoped);
  const destinations = sidebarDestinations(admin, user);
  const pages = destinations.filter((d): d is Pinnable => !!d.pageId);
  const personal = usePersonalPins(user, pages);
  const { choices, change, failed } = useSectionChoices(user, path);
  // The section holding this page is open on arrival whatever the saved choice.
  // Closing it here lasts until another page opens.
  const [closedOn, setClosedOn] = useState<string | null>(null);
  const [wasReset, setWasReset] = useState(false);
  useEffect(() => setClosedOn(null), [path]);
  const shortcuts = pages.length > 0 && (
    <section aria-label="Personal shortcuts" className="border-b border-sidebar-border pb-1">
      <PinEditor key={personal.identity} personal={personal} />
      {personal.pinned.map((item) => (
        <SidebarLink key={item.pageId} {...item} count={item.pageId === "jobs" ? count : 0} />
      ))}
    </section>
  );
  // A pinned link moves rather than being copied. The unmodified destination
  // list continues to drive the keyboard switcher and permission filtering.
  const remaining = destinations.filter(
    (d) => d !== security && !personal.pinned.some((p) => p.href === d.href),
  );
  if (user?.scoped)
    return (
      <nav aria-label="Main" className="flex-1 px-3">
        <SidebarLink {...remaining[0]} />
        {shortcuts}
        {remaining.slice(1).map((d) => (
          <SidebarLink key={d.href} {...d} />
        ))}
      </nav>
    );
  const shown = visibleSections(admin);
  const changed = shown.some((s) => (choices[s.id] ?? !s.adminOnly) !== !s.adminOnly);
  function reset(event: MouseEvent<HTMLButtonElement>) {
    // This button is about to go, so hand focus to the first section.
    event.currentTarget.closest("nav")?.querySelector<HTMLElement>("h2 > button")?.focus();
    setClosedOn(null);
    setWasReset(true);
    change(Object.fromEntries(shown.map((s) => [s.id, null])));
  }
  return (
    <nav aria-label="Main" className="flex min-h-64 flex-1 flex-col px-3">
      <div className="border-b border-sidebar-border pb-2">
        {fixed.map((item) => (
          <SidebarLink key={item.href} {...item} unread={item.href === "/alerts" ? inbox?.unread : 0} />
        ))}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain py-2">
        {shortcuts}
        {shown.map((section) => {
          const items = section.items.filter((d) => remaining.includes(d));
          const active = items.some((item) => matches(path, item.href));
          const open = active ? closedOn !== path : (choices[section.id] ?? !section.adminOnly);
          return (
            items.length > 0 && (
              <NavSection
                key={section.id}
                section={{ ...section, items }}
                count={items.some((d) => d.pageId === "jobs") ? count : 0}
                active={active}
                open={open}
                toggle={() => {
                  if (active) setClosedOn(open ? path : null);
                  setWasReset(false);
                  change({ [section.id]: !open });
                }}
              />
            )
          );
        })}
        {changed && (
          <button
            type="button"
            onClick={reset}
            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground md:min-h-9"
          >
            <RotateCcw aria-hidden className="size-4" />
            Reset menu sections
          </button>
        )}
        <p role="status" className={failed ? "px-3 text-xs" : "sr-only"}>
          {failed
            ? "Menu sections not saved yet. Opening another page tries again."
            : wasReset && "Menu sections reset."}
        </p>
      </div>
    </nav>
  );
}

export function SecurityLink() {
  return <SidebarLink {...security} />;
}
