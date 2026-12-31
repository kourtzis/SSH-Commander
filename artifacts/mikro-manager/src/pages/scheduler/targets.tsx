import { Link, useLocation, useSearch } from "wouter";
import { RefreshCw } from "lucide-react";
import {
  getListUnresolvedTargetsQueryKey,
  useListUnresolvedTargets,
  type UnresolvedTarget,
  type UnresolvedTargetPage,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { formatDate } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type View = UnresolvedTargetPage["view"];
const views: Record<View, { label: string; about: string; none: string }> = {
  removed: {
    label: "Removed devices",
    about:
      "While a job lists a removed device, its schedules skip every run, including for its other devices. The job editor opens without removed devices: choose any replacements and save.",
    none: "No saved job, schedule or active template points to a removed device.",
  },
  groups: {
    label: "Empty groups",
    about:
      "No device is missing from these. A saved group is empty or was deleted, so it adds no devices to a run. A Smart Group can fill again when readings change.",
    none: "No other saved target has an empty or deleted group. A record that also lists a removed device is under Removed devices.",
  },
  history: {
    label: "History only",
    about:
      "These runs already started, and these schedules cannot start another. The IDs are a record of what was selected and need no fix.",
    none: "No started run or ended schedule points to a removed device.",
  },
};
const kinds = { job: "Saved job", schedule: "Schedule", template: "Job template" };
const list = (ids: number[], total: number) =>
  [...ids.map((id) => `#${id}`), ...(total > ids.length ? [`${total - ids.length} more`] : [])].join(", ");
const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

function Problems({ devices, groups }: UnresolvedTarget) {
  return (
    <div className="min-w-0 space-y-1">
      {devices.missing > 0 && (
        <p>
          <span className="font-medium">
            {devices.missing} of {plural(devices.saved, "saved device")} removed:
          </span>{" "}
          {list(devices.ids, devices.missing)}
        </p>
      )}
      {!!groups?.empty && (
        <p className={devices.missing ? "text-muted-foreground" : ""}>
          {groups.empty} of {plural(groups.saved, "saved group")} empty: {groups.emptyNames.join(", ")}
          {groups.empty > groups.emptyNames.length && `, ${groups.empty - groups.emptyNames.length} more`}
        </p>
      )}
      {!!groups?.removed && (
        <p className={devices.missing ? "text-muted-foreground" : ""}>
          {groups.removed} of {plural(groups.saved, "saved group")} deleted:{" "}
          {list(groups.removedIds, groups.removed)}
        </p>
      )}
    </div>
  );
}

function Actions({ row }: { row: UnresolvedTarget }) {
  if (row.kind === "template" && !row.editable)
    return (
      <p className="text-muted-foreground">
        {row.owner
          ? `Only ${row.owner} can open and edit it.`
          : "Its owner’s account was deleted, so nobody can open it."}
      </p>
    );
  const links = [
    row.kind === "template" && { label: "Edit template", href: `/jobs/templates?edit=${row.id}` },
    row.job &&
      (row.job.editable
        ? { label: "Edit job", href: `/jobs/new?edit=${row.job.id}` }
        : { label: "View job", href: `/jobs/${row.job.id}` }),
    row.kind === "schedule" &&
      row.editable && { label: "Edit schedule", href: `/scheduler/new?edit=${row.id}` },
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 lg:justify-end">
        {links.map(
          (link) =>
            link && (
              <Button key={link.label} asChild size="sm" variant="outline">
                <Link href={link.href} aria-label={`${link.label}: ${row.name ?? kinds[row.kind]} #${row.id}`}>
                  {link.label}
                </Link>
              </Button>
            ),
        )}
      </div>
      {row.job?.status === "scheduled" && !row.job.editable && row.kind === "job" && (
        <p className="text-muted-foreground">
          A scheduled rollout keeps its reviewed targets. Schedule a new run from Job Templates.
        </p>
      )}
    </div>
  );
}

function Row({ row }: { row: UnresolvedTarget }) {
  return (
    <li className="grid items-start gap-3 p-4 text-sm [overflow-wrap:anywhere] sm:p-5 lg:grid-cols-[1fr_1fr_16rem] lg:gap-6">
      <div className="min-w-0 space-y-1">
        <p className="text-xs text-muted-foreground">
          {kinds[row.kind]} #{row.id}
        </p>
        <h2 className="text-base font-semibold">{row.name ?? "Another account’s template"}</h2>
        {row.kind === "schedule" && row.job && (
          <>
            <p className="text-muted-foreground">
              Job: {row.job.name} #{row.job.id}
            </p>
            {row.editable && (
              <p>
                {!row.enabled
                  ? "Paused"
                  : row.nextRunAt
                    ? `Next run ${formatDate(row.nextRunAt)}`
                    : "No next run"}
              </p>
            )}
          </>
        )}
        {row.kind === "job" && row.job && row.job.status !== "scheduled" && (
          <p className="capitalize text-muted-foreground">{row.job.status}</p>
        )}
      </div>
      <Problems {...row} />
      <Actions row={row} />
    </li>
  );
}

function Check({ viewer }: { viewer: string }) {
  const search = new URLSearchParams(useSearch());
  const [, navigate] = useLocation();
  const view = (Object.keys(views) as View[]).find((key) => key === search.get("view")) ?? "removed";
  const wanted = search.get("page") ?? "";
  const params = { view, page: /^[1-9]\d{0,5}$/.test(wanted) ? Number(wanted) : 1 };
  const { data, error, isError, isPaused, isFetching, isPlaceholderData, refetch } =
    useListUnresolvedTargets(params, {
      query: {
        queryKey: [...getListUnresolvedTargetsQueryKey(params), viewer],
        staleTime: 0,
        gcTime: 0,
        retry: false,
        refetchOnMount: "always",
        // Keep the pager in place, and its focus, while another page of the
        // same view loads. Never show one view's rows under another's name.
        placeholderData: (previous) => (previous?.view === view ? previous : undefined),
      },
    });
  const status = (error as { status?: number } | null)?.status;
  const open = (next: View, page = 1) =>
    navigate(`/scheduler/targets?view=${next}${page > 1 ? `&page=${page}` : ""}`);
  const turn = (label: string, next: number) => {
    const off = isPlaceholderData || next < 1 || next > data!.pages;
    return (
      <Button
        variant="outline"
        className="aria-disabled:opacity-50"
        aria-disabled={off}
        onClick={() => !off && open(view, next)}
      >
        {label}
      </Button>
    );
  };
  return (
    <div className="space-y-5 pb-16">
      <Link className="text-sm underline underline-offset-4" href="/scheduler">
        Scheduler
      </Link>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-3xl font-bold tracking-tight">Saved targets</h1>
          <p className="mt-1 text-muted-foreground">
            Jobs, schedules and job templates that no longer match your inventory. This check changes nothing
            and sends nothing to devices.
          </p>
        </div>
        <Button
          variant="outline"
          className="shrink-0 aria-disabled:opacity-50"
          aria-disabled={isFetching}
          onClick={() => !isFetching && void refetch()}
        >
          <RefreshCw aria-hidden /> Check again
        </Button>
      </div>
      <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
        {(Object.keys(views) as View[]).map((key) => (
          <Button
            key={key}
            aria-pressed={view === key}
            variant={view === key ? "secondary" : "outline"}
            className={view === key ? "border border-primary font-semibold" : ""}
            onClick={() => view !== key && open(key)}
          >
            {views[key].label}
          </Button>
        ))}
      </div>
      <p className="max-w-3xl text-sm">{views[view].about}</p>
      {/* An error hides earlier rows too: access may have been removed. */}
      {isError || isPaused ? (
        <p role="alert">
          {status === 401 || status === 403
            ? "Only signed-in administrators can check saved targets."
            : status === 429
              ? "Too many checks. Wait a minute, then check again."
              : "Could not check every saved target, so no list is shown. Check again."}
        </p>
      ) : !data ? (
        <p role="status">Checking saved targets…</p>
      ) : (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {isFetching
              ? "Checking saved targets…"
              : `${plural(data.total, "record")}. Checked ${formatDate(data.checkedAt)}.`}
          </p>
          <Card className="glass-panel" aria-busy={isFetching}>
            {data.items.length ? (
              <ul aria-label={views[view].label} className="divide-y divide-border">
                {data.items.map((row) => (
                  <Row key={`${row.kind}-${row.id}`} row={row} />
                ))}
              </ul>
            ) : (
              <p className="p-5 text-sm">{views[view].none}</p>
            )}
          </Card>
          {data.pages > 1 && (
            <nav aria-label="Saved target pages" className="flex flex-wrap items-center gap-3 text-sm">
              {turn("Previous", data.page - 1)}
              <span>
                Page {data.page} of {data.pages}
              </span>
              {turn("Next", data.page + 1)}
            </nav>
          )}
        </>
      )}
    </div>
  );
}

// Remount on any account, role or access change so that no rows carry over.
export default function SavedTargets() {
  const { user } = useAuth();
  if (user?.role !== "admin") return <p>Administrator access required.</p>;
  const viewer = `${user.id}:${user.role}:${user.accessRevision}`;
  return <Check key={viewer} viewer={viewer} />;
}
