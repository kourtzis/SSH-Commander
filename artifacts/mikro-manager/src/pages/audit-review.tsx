import { useEffect, useRef, useState } from "react";
import { Download, Loader2, Search, ShieldCheck } from "lucide-react";
import {
  downloadAuditCsv,
  previewAuditExport,
  type AuditExportPreview,
  type AuditSelection,
  useListAuditActions,
  getListAuditActionsQueryKey,
  useListAuditResources,
  getListAuditResourcesQueryKey,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const initial = { q: "", userId: "", action: "", resourceType: "", from: "", to: "" };
type Fields = typeof initial;
const stamp = (s: string) => s.replace("T", " ").slice(0, 19);
const minute = (ms: number) => new Date(ms).toISOString().slice(0, 16);
export function utcTime(value: string) {
  return stamp(new Date(value).toISOString());
}
function dateError({ from, to, userId, q }: Fields) {
  if (q.length > 200) return "Shorten the search to 200 characters.";
  if (userId && (!/^[1-9]\d{0,9}$/.test(userId) || Number(userId) > 2147483647))
    return "Enter a positive actor ID as shown in the User column.";
  if (from && to && from > to) return "Start must not be later than the last minute.";
  return "";
}

function message(e: unknown) {
  switch ((e as { status?: number })?.status) {
    case 400:
      return "Check your filters and preview again.";
    case 401:
    case 403:
      return "Administrator access is required. Sign in again.";
    case 409:
      return "The selection changed. Preview again before downloading.";
    case 413:
      return "Too many events. Narrow your filters and preview again.";
    case 429:
      return "Too many requests. Wait a minute, then preview again.";
    default:
      return "The export could not be confirmed. Preview again to retry.";
  }
}

export function useAuditReview(firstPage: () => void) {
  const [fields, set] = useState(() => ({
    ...initial,
    q: new URLSearchParams(window.location.search).get("q") ?? "",
  }));
  const [preview, setPreview] = useState<AuditExportPreview>();
  const [busy, setBusy] = useState<"preview" | "download">();
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const pending = useRef<AbortController | null>(null);
  // Never download after switching accounts, signing out or leaving this page.
  useEffect(() => () => pending.current?.abort(), []);

  const invalid = dateError(fields);
  const filters = {
    q: fields.q.trim() || undefined,
    action: fields.action || undefined,
    resourceType: fields.resourceType || undefined,
    userId: fields.userId ? Number(fields.userId) : undefined,
    from: fields.from ? fields.from + ":00Z" : undefined,
    to: fields.to ? fields.to + ":59.999999Z" : undefined,
  };
  const selection: AuditSelection | undefined =
    !invalid && filters.from && filters.to ? { ...filters, from: filters.from, to: filters.to } : undefined;
  function edit(patch: Partial<Fields>) {
    pending.current?.abort();
    pending.current = null;
    setBusy(undefined);
    setPreview(undefined);
    setError("");
    setSent(false);
    set((previous) => ({ ...previous, ...patch }));
    firstPage();
  }
  async function request(mode: "preview" | "download") {
    if (pending.current || !selection || (mode === "download" && !preview?.revision)) return;
    const controller = (pending.current = new AbortController());
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    const options = { signal: controller.signal, cache: "no-store" as const };
    setBusy(mode);
    setError("");
    setSent(false);
    try {
      if (mode === "preview") {
        setPreview(undefined);
        const snapshot = await previewAuditExport(selection, options);
        if (controller.signal.aborted) return;
        if (!Number.isInteger(snapshot?.total) || !snapshot.asOf) throw Error("No preview");
        setPreview(snapshot);
        firstPage();
      } else if (preview?.revision) {
        const { asOf, cutoff, revision } = preview;
        // customFetch otherwise detects text/csv as text, despite the generated Blob type.
        const blobOptions = { ...options, responseType: "blob" as const };
        const blob = await downloadAuditCsv({ filters: selection, asOf, cutoff, revision }, blobOptions);
        if (controller.signal.aborted) return;
        if (!blob?.size || !/^text\/csv(?:;|$)/i.test(blob.type)) throw Error("No CSV");
        const url = URL.createObjectURL(blob);
        try {
          const link = document.createElement("a");
          link.href = url;
          link.download = `ssh-commander-audit-${asOf.slice(0, 10)}.csv`;
          document.body.appendChild(link);
          try {
            link.click();
          } finally {
            link.remove();
          }
          setSent(true);
        } finally {
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }
    } catch (err) {
      if (pending.current === controller && !controller.signal.aborted) {
        setError(message(err));
        setPreview(undefined);
      }
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setBusy(undefined);
        if (controller.signal.aborted) {
          setError("Request timed out. Preview again to retry.");
          setPreview(undefined);
        }
      }
    }
  }
  return { fields, filters, selection, preview, error, invalid, sent, busy, edit, request };
}

const selectClass =
  "h-10 w-full rounded-xl border border-input bg-background px-3 text-sm font-normal text-foreground focus-visible:ring-2 focus-visible:ring-ring";
type Review = ReturnType<typeof useAuditReview>;
export function AuditReview({ review, changed }: { review: Review; changed: boolean }) {
  const { fields, preview, busy, request, edit, error, invalid, selection, sent } = review;
  const actions = useListAuditActions({ query: { queryKey: getListAuditActionsQueryKey(), retry: false } });
  const resources = useListAuditResources({
    query: { queryKey: getListAuditResourcesQueryKey(), retry: false },
  });
  function recent(days: number) {
    const now = Date.now();
    edit({ from: minute(now - days * 86400000 + 60000), to: minute(now) });
  }
  const tooMany = !!preview && preview.total > preview.limit;
  const allowed = !!preview?.revision && !changed && !tooMany && preview.total > 0;

  return (
    <section aria-label="Audit filters and CSV" className="glass-panel rounded-2xl border border-border">
      <fieldset
        disabled={busy === "download"}
        className="min-w-0 p-4 sm:p-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-12 text-sm [&_label]:grid [&_label]:gap-1.5 [&_label]:min-w-0 [&_input]:min-w-0"
      >
        <label className="xl:col-span-4">
          Search
          <Input
            type="search"
            value={fields.q}
            maxLength={200}
            placeholder="User, action or resource"
            onChange={(e) => edit({ q: e.target.value })}
          />
        </label>
        <label className="xl:col-span-2">
          Actor ID
          <Input
            inputMode="numeric"
            value={fields.userId}
            maxLength={10}
            placeholder="All actors"
            onChange={(e) => edit({ userId: e.target.value })}
          />
        </label>
        {(
          [
            ["action", "Action", actions],
            ["resourceType", "Resource type", resources],
          ] as const
        ).map(([key, title, options]) => (
          <label className="xl:col-span-3" key={key}>
            {title}
            <select
              className={selectClass}
              value={fields[key]}
              onChange={(e) => edit({ [key]: e.target.value })}
            >
              <option value="">{key === "action" ? "All actions" : "All resources"}</option>
              {options.data?.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        ))}
        {(actions.isError || resources.isError) && (
          <div role="alert" className="col-span-full">
            Some filter choices did not load.{" "}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void actions.refetch();
                void resources.refetch();
              }}
            >
              Retry choices
            </Button>
          </div>
        )}
        {(["from", "to"] as const).map((key) => (
          <label className="xl:col-span-4" key={key}>
            {key === "from" ? "From (UTC)" : "Through (UTC)"}
            <Input
              type="datetime-local"
              className="block max-w-full [color-scheme:dark] [.light_&]:[color-scheme:light]"
              value={fields[key]}
              onChange={(e) => edit({ [key]: e.target.value })}
            />
          </label>
        ))}
        <div className="sm:col-span-2 xl:col-span-4 flex items-end flex-wrap gap-2">
          <Button variant="outline" onClick={() => recent(1)}>
            Last 24h
          </Button>
          <Button variant="outline" onClick={() => recent(7)}>
            Last 7 days
          </Button>
          <Button variant="ghost" onClick={() => edit(initial)}>
            Reset
          </Button>
        </div>
      </fieldset>
      <div className="flex flex-col xl:flex-row xl:items-center gap-4 justify-between border-t border-border p-4 sm:p-5">
        <div className="space-y-1 text-sm">
          <h2 className="flex gap-2 items-center font-semibold">
            <ShieldCheck aria-hidden className="w-4 h-4 text-primary" />
            Redacted CSV
          </h2>
          <p className="text-muted-foreground">
            Up to 5,000 events across all pages. Includes actor names and IDs. No IPs, resource names or
            details.
          </p>
          <div role="status" aria-live="polite">
            {invalid ||
              error ||
              (busy === "preview"
                ? "Counting matching events…"
                : busy === "download"
                  ? "Preparing your download…"
                  : !preview
                    ? selection
                      ? "Both minutes included. Preview to lock the results."
                      : "Select both UTC times or a preset. Both minutes are included."
                    : changed
                      ? "Results changed. Preview again."
                      : !preview.total
                        ? "No events matched. Change the time window or filters."
                        : tooMany
                          ? `${preview.total.toLocaleString()} matches exceed the limit. Narrow the time window or filters.`
                          : `${preview.total.toLocaleString()} ${preview.total === 1 ? "event" : "events"} as of ${utcTime(preview.asOf)} UTC. ${sent ? "Download requested." : "New arrivals excluded."}`)}
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 shrink-0">
          <Button variant="outline" disabled={!selection || !!busy} onClick={() => request("preview")}>
            {busy === "preview" ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" />
            ) : (
              <Search />
            )}
            {preview ? "Refresh preview" : "Preview CSV"}
          </Button>
          <Button
            className="[.light_&]:bg-teal-700 [.light_&]:hover:bg-teal-800"
            disabled={!allowed || !!busy}
            onClick={() => request("download")}
          >
            {busy === "download" ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" />
            ) : (
              <Download />
            )}
            Download CSV
          </Button>
        </div>
      </div>
    </section>
  );
}
