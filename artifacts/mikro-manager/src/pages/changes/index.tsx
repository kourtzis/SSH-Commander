import { useEffect, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  getListJobTemplatesQueryKey,
  listRunbooks,
  useListJobTemplates,
  type BookVersion,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Workflow } from "lucide-react";
import { Launch } from "./launch";
import { Calendar, ChangeList } from "./calendar";
import { Editor } from "./editor";
import { RecordView } from "./record";
import { CompareVersions } from "./compare";
import { panel, muted, textLink } from "./shared";
export default function Changes() {
  const [path] = useLocation();
  const query = new URLSearchParams(useSearch());
  const { user } = useAuth();
  const scope = `${user?.id}:${user?.role}:${user?.accessRevision}`;
  const id = Number(path.split("/")[2]);
  return (
    <div className="space-y-5 min-w-0 break-words">
      <header>
        <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl">
          <Workflow className="size-7 shrink-0 text-primary" />
          Runbooks & changes
        </h1>
        <p className={muted + " mt-1"}>Plan a fleet change, review the evidence and track each batch.</p>
      </header>
      {id ? (
        <RecordView key={id} id={id} />
      ) : (
        <Library key={`${scope}:${query.get("recover")}`} query={query} />
      )}
    </div>
  );
}
function Library({ query }: { query: URLSearchParams }) {
  const [, go] = useLocation();
  const source = Number(query.get("recover")) || undefined;
  const [{ q, page }, showHistory] = useState({ q: "", page: 1 }),
    [bookFilter, filterBooks] = useState(""),
    [historyFilter, filterHistory] = useState(""),
    [editor, edit] = useState<{ book?: BookVersion; duplicate: boolean }>(),
    [selected, select] = useState<BookVersion>();
  const { user } = useAuth();
  const view = query.get("view");
  const tab = !source && (view === "Calendar" || view === "History") ? view : "Library";
  const preview = !source && tab === "Library" ? query.get("preview") : null;
  const filter = tab === "History" ? historyFilter : bookFilter;
  // The server searches every visible change. Only a different search starts
  // again at page one; stray spaces keep the page.
  const typed = historyFilter.trim();
  useEffect(() => {
    const timer = setTimeout(() => showHistory((now) => (now.q === typed ? now : { q: typed, page: 1 })), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const pending = tab === "History" && typed !== q;
  const params = tab === "History" ? { page, q: q || undefined } : { page: 1 };
  const { data, isError, refetch } = useQuery({
    queryKey: ["runbooks", user?.id, user?.role, user?.accessRevision, params],
    queryFn: ({ signal }) => listRunbooks(params, { signal }),
    enabled: tab !== "Calendar" && !pending,
    // Hide old rows as soon as a check fails; the next one is seconds away.
    ...(tab === "History" && { refetchInterval: 12000, retry: false }),
  });
  const needsTemplates = tab === "Library" || !!editor || !!selected;
  const {
    data: templates = [],
    isError: templateError,
    isLoading: loadingTemplates,
  } = useListJobTemplates({
    query: { queryKey: getListJobTemplatesQueryKey(), enabled: needsTemplates },
  });
  const match = (s: string) => s.toLowerCase().includes(bookFilter.toLowerCase());
  const latest = data?.books.filter((b, i, all) => all.findIndex((x) => x.series === b.series) === i) ?? [];
  const actions = (book: BookVersion, old = false) => (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => select(book)}>{source ? "Plan recovery" : "Open preview"}</Button>
      {!source && (
        <>
          {!old && (
            <Button variant="outline" onClick={() => edit({ book, duplicate: false })}>
              Edit
            </Button>
          )}
          <Button variant="outline" onClick={() => edit({ book, duplicate: true })}>
            Duplicate
          </Button>
        </>
      )}
    </div>
  );
  // A comparison link only selects a version in this account's library.
  // It never calls preview or submit, or supplies launch values.
  const linked = preview !== null && !isError ? data?.books.find((b) => String(b.id) === preview) : undefined;
  const open = linked ?? selected;
  if (preview !== null && !linked && (data || isError))
    return (
      <p role="alert">
        This version is unavailable.{" "}
        <Link className={textLink} href="/changes">
          Back to library
        </Link>
      </p>
    );
  if ((editor || open) && templateError)
    return <p role="alert">Could not load job templates. Refresh to retry.</p>;
  if ((editor || open) && loadingTemplates) return <p role="status">Loading job templates…</p>;
  if (editor)
    return (
      <Editor
        {...editor}
        templates={templates}
        onSave={(r) => {
          void refetch();
          edit(undefined);
          select(r);
        }}
        close={() => edit(undefined)}
      />
    );
  if (open)
    return (
      <Launch
        key={`${user?.id}:${user?.role}:${user?.accessRevision}:${open.id}`}
        book={open}
        source={source}
        template={templates.find((t) => t.id === open.definition.templateId)}
        close={() => (linked ? go("/changes?view=Library") : select(undefined))}
      />
    );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <nav aria-label="Change views" className="flex flex-wrap gap-1 rounded-lg border bg-muted/50 p-1">
          {["Library", "Calendar", "History"].map((t) => (
            <Link
              className={
                "px-3 py-2 text-sm rounded-md " +
                (tab === t ? "bg-background shadow-sm font-medium" : "text-muted-foreground")
              }
              aria-current={tab === t ? "page" : undefined}
              key={t}
              href={"/changes?view=" + t}
            >
              {t}
            </Link>
          ))}
        </nav>
        <Button onClick={() => edit({ duplicate: false })}>
          <Plus aria-hidden className="size-4 mr-1" />
          New runbook
        </Button>
      </div>
      {source && (
        <div role="status" className={panel}>
          Recovery for{" "}
          <Link href={`/changes/${source}`} className={textLink}>
            change #{source}
          </Link>
          . Choose a corrective runbook or create one for the affected devices. A new approval is required.
        </div>
      )}
      {tab !== "Calendar" && (
        <Input
          className="max-w-lg"
          aria-label="Filter by title or change number"
          placeholder="Filter by title or change number…"
          maxLength={tab === "History" ? 100 : undefined}
          value={filter}
          onChange={(e) => (tab === "History" ? filterHistory(e.target.value) : filterBooks(e.target.value))}
        />
      )}
      {tab === "Calendar" ? (
        <Calendar key={query.get("focus")} focus={query.get("focus")} />
      ) : pending ? (
        <p role="status">Searching change history…</p>
      ) : tab === "History" && isError ? (
        <div className="space-y-3">
          <p role="alert">Could not load change history. Try again.</p>
          <Button variant="outline" onClick={() => void refetch()}>
            Retry
          </Button>
        </div>
      ) : isError || (needsTemplates && templateError) ? (
        <p role="alert">Could not load the runbook library. Refresh to retry.</p>
      ) : !data ? (
        <p role="status">
          {tab === "Library" ? "Loading runbooks…" : q ? "Searching change history…" : "Loading change history…"}
        </p>
      ) : tab === "Library" ? (
        <>
          <p className={muted}>
            Use{" "}
            <Link href="/jobs/templates" className={textLink}>
              Job Templates
            </Link>{" "}
            for configuration and rollout settings. Revisions stay linked to their original template version.
          </p>
          {!latest.length && (
            <div className={panel}>
              <h2 className="text-lg font-semibold">Create your first runbook</h2>
              <p>
                Start with a saved template. Add checks and backups, then preview the proposal without
                contacting any devices.
              </p>
            </div>
          )}
          {latest.length > 0 && !latest.some((b) => match(b.definition.title)) && (
            <p>No matching runbooks.</p>
          )}
          {latest
            .filter((b) => match(b.definition.title))
            .map((b) => {
              const history = data.books.filter((x) => x.series === b.series && x.id !== b.id);
              return (
                <article key={b.id} className={panel}>
                  <div className="flex flex-wrap justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-semibold">
                        {b.definition.title} · v{b.version}
                      </h2>
                      <p className={muted}>
                        Template #{b.definition.templateId} r{b.definition.revision} ·{" "}
                        {new Date(b.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    {actions(b)}
                  </div>
                  <p className="text-sm">{b.definition.steps?.join(" → ") ?? "Step order unavailable"}</p>
                  {!source && history.length > 0 && (
                    <CompareVersions
                      versions={[b, ...history].map(({ id, version, createdAt }) => ({
                        id,
                        version,
                        createdAt,
                      }))}
                    />
                  )}
                  {history.length > 0 && (
                    <details>
                      <summary className="cursor-pointer text-sm">
                        Earlier versions ({history.length})
                      </summary>
                      {history.map((v) => (
                        <div key={v.id} className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {v.definition.title} v{v.version} · {new Date(v.createdAt).toLocaleDateString()}
                          </span>
                          {actions(v, true)}
                        </div>
                      ))}
                    </details>
                  )}
                </article>
              );
            })}
        </>
      ) : (
        <>
          <section className={panel}>
            {q && page === 1 && !data.changes.length ? (
              <p role="status" className={muted}>
                No matching changes. Try a different title or change number.
              </p>
            ) : (
              <ChangeList rows={data.changes} />
            )}
          </section>
          {(page > 1 || data.more) && (
            <div className="flex gap-2 flex-wrap items-center">
              <Button variant="outline" disabled={page === 1} onClick={() => showHistory({ q, page: page - 1 })}>
                Newer
              </Button>
              <span>Page {page} · up to 30 records</span>
              <Button variant="outline" disabled={!data.more} onClick={() => showHistory({ q, page: page + 1 })}>
                Older
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
