import { useId, useState } from "react";
import { Link } from "wouter";
import { CircleHelp } from "lucide-react";
import type { User } from "@workspace/api-client-react";
import { sidebarDestinations } from "@/components/layout/sidebar-nav";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/auth-context";

// What each page is for. This only describes links that the sidebar already
// gives the account; it never adds one. Limited accounts can hold a permission
// on some of their devices and not on others, so their wording allows for that.
const fullAccess: Record<string, (user: User) => string> = {
  "/alerts": () => "See current problems and recent notifications.",
  "/governance": () => "Follow and release your own requests, and see policy findings.",
  "/routers": (user) =>
    `Find a device and see its details.${user.canTerminal ? " You can also open a terminal." : ""}`,
  "/topology": () => "See documented connections between devices, as a map or a list.",
  "/groups": () => "See how devices are grouped. Administrators make the changes.",
  "/firmware": () => "Check the recorded firmware version of each device.",
  "/jobs": (user) =>
    `${user.reviewJobs ? "Submit commands for approval" : "Run commands on one or more devices"}, then follow the results.`,
  "/changes": () => "Plan a device change from a template. Another person has to approve it.",
  "/scheduler": () => "See your scheduled jobs and when they run next.",
  "/snippets": () => "Keep commands you use again and again.",
  "/backups": () => "Back up devices and compare saved configurations.",
  "/drift": () => "See where devices differ from their reference configuration.",
  "/upgrades": () => "Follow firmware upgrades. Administrators start them.",
};
const limited: Record<string, (can: (op: string) => boolean, user: User) => string> = {
  "/routers": (can, user) =>
    `Open a device assigned to you to see its details${can("health") ? " and health" : ""}.${
      can("terminal") && user.canTerminal ? " Some devices may also offer a terminal." : ""
    }`,
  "/topology": () => "See documented connections between your devices, as a map or a list.",
  "/firmware": () => "Check the recorded firmware version of your devices.",
  "/jobs": (can, user) =>
    `${user.reviewJobs ? "Submit commands for approval" : "Run commands"} on devices where you have that permission, then follow your own jobs.${
      can("export") ? " You can export some results." : ""
    }`,
  "/governance": (can) =>
    [
      can("run") && "Follow and release your own requests.",
      can("review") && "Review other people’s requests for your devices.",
      can("compliance") && "See policy findings for your devices.",
    ]
      .filter(Boolean)
      .join(" "),
};
function purpose(href: string, user: User) {
  if (href === "/security") return "Set up two-factor sign-in and manage your API tokens.";
  return user.scoped
    ? limited[href]?.((op) => !!user.scopeOps?.includes(op), user)
    : fullAccess[href]?.(user);
}

// Open or closed belongs to one visit and one account, so Back from a linked
// page finds the guide as it was. Nothing else is remembered, and nothing is
// sent. The next account on this browser never matches the scope.
function savedOpen(scope: string): boolean | undefined {
  const saved = window.history.state?.operatorGuide;
  return saved?.scope === scope && typeof saved.open === "boolean" ? saved.open : undefined;
}

// For operators only; administrators have their own setup checklist. It loads
// nothing itself. My fleet says when the list it already shows is empty: a
// grant outlives its deleted device, so the account can still hold permissions.
export function OperatorGuide({ noDevices = false }: { noDevices?: boolean }) {
  const { user } = useAuth();
  if (!user || user.role === "admin") return null;
  const unassigned = !!user.scoped && (noDevices || !user.scopeOps?.length);
  const scope = `${user.id}:${user.role}:${user.accessRevision}:${unassigned ? "none" : "some"}`;
  return <Guide key={scope} scope={scope} user={user} unassigned={unassigned} />;
}

function Guide({ scope, user, unassigned }: { scope: string; user: User; unassigned: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(() => savedOpen(scope) ?? unassigned);
  function remember(open: boolean) {
    window.history.replaceState({ ...window.history.state, operatorGuide: { scope, open } }, "");
  }
  const pages = sidebarDestinations(false, user).filter((page) => page.href !== "/");
  const ask = (
    <div className="space-y-1.5">
      <h3 className="font-semibold">{unassigned ? "How to ask for access" : "Need something else?"}</h3>
      <p>
        Tell an administrator your username, <strong className="break-words">{user.username}</strong>
        {user.scoped
          ? ", which devices or groups you work with, and what you need to do with them, such as view details, run commands or review changes. They can assign this in Users, with the Access button beside your name."
          : ", and what you need to do. They manage access in Users."}
      </p>
      {user.scoped && (
        <p className="text-muted-foreground">Once they save it, this page updates by itself.</p>
      )}
    </div>
  );
  return (
    <>
      <Button
        variant="outline"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setOpen(!open);
          remember(!open);
        }}
      >
        <CircleHelp className="size-4" aria-hidden />
        What can I do here?
      </Button>
      {open && (
        <Card id={id} className="glass-panel min-w-0 basis-full">
          <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4 p-4 text-sm sm:p-5">
            <div className="space-y-1.5">
              <h2 id={`${id}-title`} className="text-lg font-semibold">
                {unassigned ? "No devices are assigned to you" : "Pages you can open"}
              </h2>
              <p className="text-muted-foreground">
                {unassigned
                  ? "An administrator decides which devices you see and what you can do with them. Until some are assigned, most pages have nothing to show or are missing from your menu."
                  : user.scoped
                    ? "This list follows your current access. You see only the devices assigned to you, and what you can do may differ from one device to the next."
                    : "This list follows your current access. Administration pages are for administrators only."}
              </p>
            </div>
            {unassigned && (
              <>
                {ask}
                <h3 className="font-semibold">What you can open now</h3>
              </>
            )}
            <ul className="grid gap-x-6 border-t sm:grid-cols-2 xl:grid-cols-3">
              {pages.map(({ href, name, icon: Icon }) => (
                <li key={href} className="min-w-0 border-b">
                  <Link
                    href={href}
                    onClick={() => remember(true)}
                    className="group flex h-full min-h-11 items-start gap-3 rounded-md py-3 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  >
                    <Icon aria-hidden className="mt-0.5 size-[18px] shrink-0 text-primary" />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-semibold group-hover:underline">{name}</span>
                      <span className="text-muted-foreground">{purpose(href, user)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {!unassigned && ask}
          </section>
        </Card>
      )}
    </>
  );
}
