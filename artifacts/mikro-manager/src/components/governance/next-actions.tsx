import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ClipboardCheck, Clock, PauseCircle, ShieldCheck, TriangleAlert } from "lucide-react";
import { Link } from "wouter";
import { getMyNextActions, type PersonalAction, type PersonalActionPage } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth-context";
import { isReturning } from "@/components/fleet/setup-return";

const labels = {
  review: { icon: ClipboardCheck, label: "Review request" },
  release: { icon: ShieldCheck, label: "Check approved request for release" },
  held: { icon: TriangleAlert, label: "Check held change" },
  paused: { icon: PauseCircle, label: "Inspect paused change" },
};

const isApproval = (item: PersonalAction) => item.action === "review" || item.action === "release";
const linkTo = (item: PersonalAction) =>
  isApproval(item) ? `/governance?tab=approvals&review=${item.id}` : `/changes/${item.id}`;

// The place in the list belongs to one visit and one account. Keep it in that
// visit's own history entry. Actions are not kept: a return loads them again.
type Place = { page: number; opened?: { href: string; index: number } };
function savedPlace(scope: string): Place | undefined {
  const saved = window.history.state?.nextActions;
  if (saved?.scope !== scope || !Number.isSafeInteger(saved.page) || saved.page < 1) return undefined;
  const { href, index } = saved.opened ?? {};
  const valid = typeof href === "string" && Number.isSafeInteger(index) && index >= 0;
  return { page: saved.page, opened: valid ? { href, index } : undefined };
}

function ActionLink({ item, onOpen }: { item: PersonalAction; onOpen: () => void }) {
  const { icon: Icon, label } = labels[item.action];
  const approval = isApproval(item);
  const subject = item.subject === "upgrade" ? "Firmware upgrade" : "Script job";
  return (
    <li>
      <Link
        href={linkTo(item)}
        onClick={onOpen}
        className="group flex min-h-12 items-center gap-3 rounded-md py-2.5 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Icon
          aria-hidden
          className={`size-5 shrink-0 ${approval ? "text-primary" : "text-amber-700 dark:text-amber-400"}`}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
          <span className="font-medium group-hover:underline">{label}</span>
          <span className="text-muted-foreground">
            {approval ? `${subject} · Request #${item.id}` : `Change #${item.id}`}
          </span>
          {item.expiresAt && (
            <time dateTime={item.expiresAt} className="flex items-center gap-1.5 text-xs sm:ml-auto">
              <Clock aria-hidden className="size-3.5 shrink-0" />
              Expires{" "}
              {new Date(item.expiresAt).toLocaleString(undefined, {
                day: "numeric",
                month: "short",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZoneName: "short",
              })}
            </time>
          )}
        </div>
        <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
      </Link>
    </li>
  );
}

// Refresh when a deadline on any page passes, without turning a clock
// difference into an endless request loop. Only the server can close a review.
function useDeadlines(data: PersonalActionPage | undefined, refetch: () => Promise<unknown>) {
  const [asOf, setAsOf] = useState(Date.now);
  const notified = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    const deadlines = [data.nextExpiry, ...data.items.map((item) => item.expiresAt)]
      .map((d) => Date.parse(d ?? ""))
      .filter(Number.isFinite);
    let timer: number | undefined;
    function check() {
      window.clearTimeout(timer);
      const now = Date.now();
      setAsOf(now);
      const passed = Math.max(...deadlines.filter((d) => d <= now));
      if (Number.isFinite(passed) && passed !== notified.current) {
        notified.current = passed;
        void refetch();
      }
      const next = Math.min(...deadlines.filter((d) => d > now));
      if (Number.isFinite(next)) timer = window.setTimeout(check, Math.min(next - now, 2_147_483_647));
    }
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [data, refetch]);
  return Math.max(asOf, Date.now());
}

export function NextActions() {
  const { user } = useAuth();
  const [visit, revisit] = useState(0);
  // Back and Forward can move between two visits without leaving this page.
  useEffect(() => {
    const next = () => revisit((n) => n + 1);
    window.addEventListener("popstate", next);
    return () => window.removeEventListener("popstate", next);
  }, []);
  if (!user) return null;
  const scope = `${user.id}:${user.role}:${user.accessRevision}:${!!user.scoped}`;
  return <ActionPanel key={`${visit}:${scope}`} scope={scope} toSetup={isReturning(user.id)} />;
}

function ActionPanel({ scope, toSetup }: { scope: string; toSetup: boolean }) {
  const [entry] = useState(() => ({ href: window.location.href, place: savedPlace(scope) }));
  const [page, setPage] = useState(entry.place?.page ?? 1);
  const opened = useRef(entry.place?.opened);
  // Leaving for a setup page came after opening a row, so focus belongs there.
  const returning = useRef(!!opened.current && !toSetup);
  const heading = useRef<HTMLHeadingElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const query = useQuery({
    queryKey: ["my-next-actions", scope, page],
    queryFn: ({ signal }) => getMyNextActions({ page }, { signal }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 30000,
    refetchOnWindowFocus: "always",
  });
  // Moving between two visits can find the last answer still in memory. Wait
  // for the one this visit asked for.
  const loading = query.isLoading || (!query.isFetchedAfterMount && query.isFetching);
  const data =
    !loading && !query.isError && Array.isArray(query.data?.items) ? query.data : undefined;
  const now = useDeadlines(data, query.refetch);
  const items = data?.items.filter(
    (item) => item.action === "paused" || item.action === "held" || Date.parse(item.expiresAt ?? "") > now,
  );
  const expired = data && (data.items.length !== items?.length || Date.parse(data.nextExpiry ?? "") <= now);
  function turn(next: number) {
    heading.current?.focus();
    opened.current = undefined;
    setPage(next);
  }
  function save() {
    // This page can stay mounted briefly while the next one loads. Never write
    // to another page's entry, and keep whatever else this entry holds.
    if (window.location.href !== entry.href) return;
    const nextActions = { scope, page, opened: opened.current };
    window.history.replaceState({ ...window.history.state, nextActions }, "");
  }
  useEffect(() => {
    // Safari rejects more than 100 history updates in 30 seconds.
    const timer = setTimeout(save, 400);
    // Choosing Dashboard again starts another entry, same page of actions.
    window.addEventListener("pushState", save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pushState", save);
    };
  }, [page]);
  const ready = !!data;
  useEffect(() => {
    const place = opened.current;
    if (!data || !items || !place || !returning.current) return;
    returning.current = false;
    // Leave focus alone if the user moved on while the actions loaded. Page
    // search parks it on main, which is not a control.
    if (!document.activeElement?.matches("body, main")) return;
    const rows = list.current?.querySelectorAll<HTMLElement>("a") ?? [];
    // The same request or change if it is still here. Otherwise the row that
    // took its position, or the last one when the list or page got shorter.
    const same = items.findIndex((item) => linkTo(item) === place.href);
    const nearest = data.page < page ? rows.length - 1 : Math.min(place.index, rows.length - 1);
    (rows[same < 0 ? nearest : same] ?? summary.current ?? heading.current)?.focus();
  }, [ready]);
  return (
    <section
      aria-labelledby="next-actions-title"
      className="min-w-0 rounded-xl border bg-card px-4 py-3 text-sm sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 tabIndex={-1} ref={heading} id="next-actions-title" className="text-lg font-semibold">
          My next actions{data && !expired ? ` (${data.total})` : ""}
        </h2>
        {!!data?.checked && (
          <Link className="py-2 underline underline-offset-4" href="/governance?tab=findings">
            Policy findings: {data.attention} need attention · {data.checked} checked
          </Link>
        )}
      </div>
      {loading ? (
        <p role="status" className="py-2 text-muted-foreground">
          Loading your actions…
        </p>
      ) : !data ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 pt-2">
          Could not load your actions and policy findings.
          <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          {expired && (
            <p role="status" className="py-2 text-muted-foreground">
              A deadline has passed. Waiting for updated actions.
            </p>
          )}
          {!data.total && (
            <p role="status" ref={summary} tabIndex={-1} className="pt-1 text-muted-foreground">
              No actions need your attention right now.
            </p>
          )}
          {!!items?.length && (
            <ul ref={list} className="mt-2 divide-y border-t">
              {items.map((item, index) => (
                <ActionLink
                  key={`${item.action}:${item.id}`}
                  item={item}
                  onOpen={() => {
                    opened.current = { href: linkTo(item), index };
                    save();
                  }}
                />
              ))}
            </ul>
          )}
          {data.pages > 1 && !expired && (
            <nav
              aria-label="Action pages"
              className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
            >
              <span role="status">
                Page {data.page} of {data.pages}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  aria-label="Previous actions"
                  disabled={data.page <= 1}
                  onClick={() => turn(data.page - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  aria-label="Next actions"
                  disabled={data.page >= data.pages}
                  onClick={() => turn(data.page + 1)}
                >
                  Next
                </Button>
              </div>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
