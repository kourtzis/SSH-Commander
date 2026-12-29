import { useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { listRunbooks, useListJobTemplates, type BookVersion } from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Workflow } from "lucide-react";
import { Launch } from "./launch";
import { ChangeList } from "./calendar";
import { Editor } from "./editor";
import { RecordView } from "./record";
import { panel, muted, textLink } from "./shared";
export default function Changes() {
  const [path] = useLocation();
  const search = useSearch();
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
      {id ? <RecordView key={id} id={id} /> : <Library key={search} query={new URLSearchParams(search)} />}
    </div>
  );
}
function Library({ query }: { query: URLSearchParams }) {
  const source = Number(query.get("recover")) || undefined;
  const [page, turn] = useState(1),
    [filter, search] = useState(""),
    [editor, edit] = useState<{ book?: BookVersion; duplicate: boolean }>(),
    [selected, select] = useState<BookVersion>();
  const { user } = useAuth();
  const tab = source ? "Library" : (query.get("view") ?? "Library");
  const focus = tab === "Calendar" ? Number(query.get("focus")) || undefined : undefined;
  const { data, isError, refetch } = useQuery({
    queryKey: ["runbooks", user?.id, user?.role, user?.accessRevision, page, focus],
    queryFn: () => listRunbooks({ page, focus }),
    refetchInterval: tab === "Library" ? false : 12000,
  });
  const { data: templates = [], isError: templateError } = useListJobTemplates();
  if (isError || templateError)
    return <p role="alert">Could not load the runbook library. Refresh to retry.</p>;
  if (!data) return <p role="status">Loading runbooks…</p>;
  const match = (s: string) => s.toLowerCase().includes(filter.toLowerCase());
  const latest = data.books.filter((b, i, all) => all.findIndex((x) => x.series === b.series) === i);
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
  if (selected)
    return (
      <Launch
        key={`${user?.id}:${user?.role}:${user?.accessRevision}`}
        book={selected}
        source={source}
        template={templates.find((t) => t.id === selected.definition.templateId)}
        close={() => select(undefined)}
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
      <Input
        className="max-w-lg"
        aria-label="Filter by title or change number"
        placeholder="Filter by title or change number…"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      {tab === "Library" ? (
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
                  <p className="text-sm">{b.definition.steps.join(" → ")}</p>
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
          <ChangeList
            rows={data.changes.filter((c) => match(`#${c.id} ${c.title}`))}
            focus={focus}
            calendar={tab === "Calendar"}
          />
          {(page > 1 || data.more) && (
            <div className="flex gap-2 flex-wrap items-center">
              <Button variant="outline" disabled={page === 1} onClick={() => turn(page - 1)}>
                Newer
              </Button>
              <span>Page {page} · up to 30 records</span>
              <Button variant="outline" disabled={!data.more} onClick={() => turn(page + 1)}>
                Older
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
