import { useRef, useState } from "react";
import {
  getGetTemplateImpactQueryKey,
  useGetTemplateImpact,
  type TemplateImpact as Impact,
  type TemplateImpactVersion,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";

type Props = {
  templateId: number;
  revision: number;
  action: "save" | "retire";
  onReload?: () => void;
};
const muted = "text-sm text-muted-foreground";
const versions = (n: number) => `${n} runbook ${n === 1 ? "version" : "versions"}`;

function summary({ affected, outdated, unknown, revision }: Impact, action: Props["action"]) {
  const blocked = outdated + unknown;
  if (!affected && !blocked) return "No saved runbooks use this template.";
  const effect =
    action === "save"
      ? `Saving creates revision ${revision + 1}. To preview these runbooks again, edit each one and bind the new revision.`
      : "Retiring stops their previews. To use these runbooks again, edit each one and choose another template.";
  return [
    affected
      ? `${versions(affected)} ${affected === 1 ? "uses" : "use"} revision ${revision}. ${effect} Open change requests made from ${affected === 1 ? "it" : "them"} will also fail their next check.`
      : `No runbook versions use revision ${revision}.`,
    blocked && `${versions(blocked)} already can’t be previewed.`,
  ]
    .filter(Boolean)
    .join(" ");
}

function Row({ row }: { row: TemplateImpactVersion }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm [overflow-wrap:anywhere]">
      {/* A native link: opening a runbook must not discard the template edit. */}
      <a
        className="min-w-0 font-medium underline underline-offset-4 hover:text-primary"
        href={`${import.meta.env.BASE_URL}changes?view=Library&preview=${row.id}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        {row.title ?? "Untitled runbook"} · v{row.version}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      <span className="text-muted-foreground">
        {row.templateRevision ? `Template revision ${row.templateRevision}` : "No template revision saved"} ·{" "}
        {row.latest ? "Latest version" : "Earlier version"}
      </span>
    </li>
  );
}

function List({ data }: { data: Impact }) {
  const groups = [
    { state: "affected", title: "Affected by this change", count: data.affected },
    { state: "outdated", title: "Already outdated", count: data.outdated },
    { state: "unknown", title: "Revision not recorded", count: data.unknown },
  ] as const;
  return groups.map(({ state, title, count }) => {
    const rows = data.items.filter((row) => row.state === state);
    if (!rows.length) return null;
    return (
      <section key={state} aria-label={title}>
        <h3
          className={
            "border-l-2 pl-3 text-sm font-semibold " +
            (state === "affected" ? "border-amber-500" : "border-border")
          }
        >
          {title} ({count})
        </h3>
        <ul className="divide-y">
          {rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </ul>
      </section>
    );
  });
}

function Check({ templateId, revision, action, onReload, viewer }: Props & { viewer: string }) {
  const [page, setPage] = useState(1);
  const panel = useRef<HTMLElement>(null);
  const params = { templateId, revision, page };
  const { data, error, isError, isPaused, isPlaceholderData, refetch } = useGetTemplateImpact(params, {
    query: {
      queryKey: [...getGetTemplateImpactQueryKey(params), viewer],
      staleTime: 0,
      gcTime: 0,
      retry: false,
      refetchOnMount: "always",
      // Keep the pager in place, and its focus, while the next page loads.
      placeholderData: (previous) => previous,
    },
  });
  const status = (error as { status?: number } | null)?.status;
  // The buttons stay focusable at each end so a keyboard user keeps their place.
  const turn = (label: string, next: number) => {
    const end = next < 1 || next > data!.pages;
    return (
      <Button
        type="button"
        variant="outline"
        className="aria-disabled:opacity-50"
        aria-disabled={end || isPlaceholderData}
        onClick={() => !end && !isPlaceholderData && setPage(next)}
      >
        {label}
      </Button>
    );
  };
  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-labelledby="template-impact"
      className="glass-panel min-w-0 space-y-4 rounded-xl border p-4 sm:p-6"
    >
      <div>
        <h2 id="template-impact" className="text-lg font-semibold">
          Runbooks using this template
        </h2>
        <p className={muted}>For information only. This check changes no runbooks, requests or approvals.</p>
      </div>
      {/* An error hides earlier rows too: access may have been removed. */}
      {isError || isPaused ? (
        <div role="alert" className="space-y-3 text-sm">
          <p>
            {status === 401 || status === 403
              ? "You no longer have access to this check. Sign in again or ask an administrator."
              : status === 404
                ? "This template is no longer available. It may have been retired."
                : status === 409
                  ? `Revision ${revision} is no longer current. ${onReload ? "Reload the template to check its latest revision." : "Saving will be rejected. Reopen the template to edit its latest revision."}`
                  : "Could not check which runbooks use this template. The effect of this change is unknown."}
          </p>
          {status === 409
            ? onReload && (
                <Button type="button" size="sm" variant="outline" onClick={onReload}>
                  Reload template
                </Button>
              )
            : ![401, 403, 404].includes(status ?? 0) && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    panel.current?.focus();
                    void refetch();
                  }}
                >
                  Check again
                </Button>
              )}
        </div>
      ) : !data ? (
        <p role="status" className="text-sm">
          Checking runbooks…
        </p>
      ) : (
        <>
          <p role="status" className="text-sm">
            {summary(data, action)}
          </p>
          <div className="space-y-4" aria-busy={isPlaceholderData}>
            <List data={data} />
          </div>
          {data.pages > 1 && (
            <nav aria-label="Runbook pages" className="flex flex-wrap items-center gap-3 text-sm">
              {turn("Previous", data.page - 1)}
              <span role="status">
                Page {data.page} of {data.pages}
              </span>
              {turn("Next", data.page + 1)}
            </nav>
          )}
        </>
      )}
    </section>
  );
}

// Remount on any account, access or revision change so that placeholder rows
// can never carry over from an earlier check.
export function TemplateImpact(props: Props) {
  const { user } = useAuth();
  const viewer = `${user?.id}:${user?.role}:${user?.accessRevision}`;
  return <Check key={`${viewer}:${props.templateId}:${props.revision}`} viewer={viewer} {...props} />;
}
