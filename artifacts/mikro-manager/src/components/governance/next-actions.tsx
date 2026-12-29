import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ClipboardCheck, Clock, PauseCircle, ShieldCheck, TriangleAlert } from "lucide-react";
import { Link } from "wouter";
import { getMyNextActions, type PersonalAction, type PersonalActionPage } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth-context";

const labels = {
  review: { icon: ClipboardCheck, label: "Review request" },
  release: { icon: ShieldCheck, label: "Check approved request for release" },
  held: { icon: TriangleAlert, label: "Check held change" },
  paused: { icon: PauseCircle, label: "Inspect paused change" },
};

function ActionLink({ item }: { item: PersonalAction }) {
  const { icon: Icon, label } = labels[item.action];
  const approval = item.action === "review" || item.action === "release";
  const subject = item.subject === "upgrade" ? "Firmware upgrade" : "Script job";
  return (
    <li>
      <Link
        href={approval ? `/governance?tab=approvals&review=${item.id}` : `/changes/${item.id}`}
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
  if (!user) return null;
  const scope = `${user.id}:${user.role}:${user.accessRevision}:${!!user.scoped}`;
  return <ActionPanel key={scope} scope={scope} />;
}

function ActionPanel({ scope }: { scope: string }) {
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const query = useQuery({
    queryKey: ["my-next-actions", scope, page],
    queryFn: ({ signal }) => getMyNextActions({ page }, { signal }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 30000,
    refetchOnWindowFocus: "always",
  });
  const data = !query.isError && Array.isArray(query.data?.items) ? query.data : undefined;
  const now = useDeadlines(data, query.refetch);
  const items = data?.items.filter(
    (item) => item.action === "paused" || item.action === "held" || Date.parse(item.expiresAt ?? "") > now,
  );
  const expired = data && (data.items.length !== items?.length || Date.parse(data.nextExpiry ?? "") <= now);
  function turn(next: number) {
    heading.current?.focus();
    setPage(next);
  }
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
      {query.isLoading ? (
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
            <p role="status" className="pt-1 text-muted-foreground">
              No actions need your attention right now.
            </p>
          )}
          {!!items?.length && (
            <ul className="mt-2 divide-y border-t">
              {items.map((item) => (
                <ActionLink key={`${item.action}:${item.id}`} item={item} />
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
