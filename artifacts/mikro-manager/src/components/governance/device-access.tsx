import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { ArrowUpRight, RefreshCw, UsersRound } from "lucide-react";
import { z } from "zod/v4";
import {
  DeviceAccessAccountOperationsItem,
  DeviceAccessSourceKind,
  type DeviceAccessAccount,
  type DeviceAccessSource,
  getGetDeviceAccessReviewQueryKey,
  useGetDeviceAccessReview,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { operationLabels } from "./access-editor";

const id = z.number().int().positive();
const ops = z.array(z.enum(DeviceAccessAccountOperationsItem));
const pageSchema = z.object({
  deviceId: id,
  page: id,
  pages: id,
  total: z.number().int().nonnegative(),
  accounts: z
    .array(
      z.object({
        id,
        username: z.string(),
        role: z.enum(["admin", "operator"]),
        operations: ops.refine((v) => v.includes("view")),
        sources: z
          .array(
            z.object({
              kind: z.enum(DeviceAccessSourceKind),
              groupName: z.string().optional(),
              operations: ops,
            }),
          )
          .min(1),
        restrictions: z.array(z.string()),
      }),
    )
    .max(10),
});

function sourceName(source: DeviceAccessSource) {
  switch (source.kind) {
    case "administrator":
      return "Administrator role";
    case "legacy":
      return "Legacy operator access";
    case "direct":
      return "Direct grant";
    case "group":
      return `Via group: ${source.groupName}`;
    case "nested":
      return `Via nested membership: ${source.groupName}`;
    case "smart":
      return `Via Smart Group: ${source.groupName}`;
  }
}

function Account({ account }: { account: DeviceAccessAccount }) {
  const roleBased = account.sources[0].kind === "legacy" || account.sources[0].kind === "administrator";
  return (
    <li className="grid min-w-0 gap-3 p-4 text-sm [overflow-wrap:anywhere] md:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)] md:p-5">
      <div className="min-w-0">
        <h3 className="font-semibold">{account.username}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {account.role === "admin" ? "Administrator" : "Operator"}
        </p>
        {account.role === "operator" && (
          <Link
            href={`/users?access=${account.id}`}
            aria-label={`Open access editor for ${account.username}`}
            className="mt-1 inline-flex min-h-10 items-center gap-1 rounded text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring hover:text-primary"
          >
            Access editor <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
      <div className="min-w-0 space-y-2">
        <ul className="flex flex-wrap gap-1.5" aria-label={`Effective permissions for ${account.username}`}>
          {account.operations.map((op) => (
            <li key={op} className="rounded-md border bg-muted/50 px-2 py-1 text-xs font-medium">
              {op === "export" && account.role === "admin" ? "Export runs" : operationLabels[op]}
            </li>
          ))}
        </ul>
        {roleBased ? (
          <p>{sourceName(account.sources[0])} · Fleet-wide</p>
        ) : (
          <details className="group">
            <summary className="cursor-pointer rounded py-1.5 focus-visible:ring-2 focus-visible:ring-ring">
              {account.sources.map(sourceName).join(" · ")}
            </summary>
            <div className="space-y-2 rounded-lg border p-3 text-xs leading-relaxed">
              <p className="font-medium">Assigned before restrictions</p>
              {account.sources.map((source, i) => (
                <p key={i}>
                  {sourceName(source)} — {source.operations.map((op) => operationLabels[op]).join(", ")}
                </p>
              ))}
            </div>
          </details>
        )}
        {account.restrictions.length > 0 && (
          <p className="text-xs leading-relaxed text-muted-foreground">{account.restrictions.join(" ")}</p>
        )}
      </div>
    </li>
  );
}

function Review({ deviceId, viewerId, revision }: { deviceId: number; viewerId: number; revision?: string }) {
  const [draft, setDraft] = useState("");
  const [filter, setFilter] = useState({ q: "", page: 1 });
  const params = { deviceId, ...filter };
  const report = useGetDeviceAccessReview(params, {
    query: {
      queryKey: [...getGetDeviceAccessReviewQueryKey(params), viewerId, revision],
      gcTime: 0,
      staleTime: 0,
      retry: false,
      refetchOnMount: "always",
      refetchOnWindowFocus: "always",
    },
  });
  const result =
    report.isSuccess && !report.isPlaceholderData && !report.isFetching
      ? pageSchema.safeParse(report.data)
      : null;
  const data = result?.success ? result.data : null;
  const status = (report.error as { status?: number } | null)?.status;
  const blocked = status === 403 || status === 401;
  const valid =
    data &&
    data.deviceId === deviceId &&
    data.pages === Math.max(1, Math.ceil(data.total / 10)) &&
    data.page === Math.min(data.pages, filter.page) &&
    data.accounts.length === Math.min(10, data.total - 10 * (data.page - 1));
  const reset = (q: string) => {
    if (q === filter.q && filter.page === 1) void report.refetch();
    else setFilter({ q, page: 1 });
  };
  return (
    <>
      <form
        className="flex flex-wrap items-end gap-2 border-t p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          reset(draft.trim());
        }}
      >
        <label className="grid min-w-0 flex-1 basis-52 gap-1.5 text-sm font-medium">
          Search by username
          <Input
            type="search"
            autoComplete="off"
            maxLength={100}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <Button type="submit" variant="secondary">
          Search
        </Button>
        {(draft || filter.q) && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setDraft("");
              reset("");
            }}
          >
            Clear
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={report.isFetching}
          onClick={() => void report.refetch()}
        >
          <RefreshCw aria-hidden className="size-4" />
          Refresh access
        </Button>
      </form>
      {report.isFetching ? (
        <p className="px-5 pb-5 text-sm" role="status">
          Checking current permissions…
        </p>
      ) : blocked ? (
        <p role="alert" className="px-5 pb-5 text-sm">
          An administrator session is required to review access.
        </p>
      ) : !data || !valid ? (
        <p role="alert" className="px-5 pb-5 text-sm">
          {status === 404
            ? "This device is no longer available."
            : status === 429
              ? "Too many requests. Wait a minute, then refresh access."
              : "Could not verify access. Narrow your search or refresh access."}
        </p>
      ) : (
        <>
          <div className="space-y-1 border-y bg-muted/30 px-4 py-3 sm:px-5">
            <p className="text-sm font-medium [overflow-wrap:anywhere]" role="status">
              {data.total === 0
                ? "No matching accounts"
                : `${data.total} ${data.total === 1 ? "account" : "accounts"} with access`}
              {filter.q && ` matching “${filter.q}”`} · Page {data.page} of {data.pages}
            </p>
            {!!data.total && (
              <p className="text-xs leading-relaxed text-muted-foreground">
                Effective permissions apply to this device. Actions across devices require access to every
                target. Reviewers cannot approve their own requests.
              </p>
            )}
          </div>
          <ul className="divide-y" aria-label="Accounts with device access">
            {data.accounts.map((account) => (
              <Account account={account} key={account.id} />
            ))}
          </ul>
          {data.pages > 1 && (
            <nav
              aria-label="Device access pages"
              className="flex items-center justify-between gap-2 border-t p-4"
            >
              <Button
                variant="outline"
                disabled={data.page === 1}
                onClick={() => setFilter({ ...filter, page: data.page - 1 })}
              >
                Previous
              </Button>
              <span className="text-xs text-muted-foreground">
                Page {data.page} of {data.pages}
              </span>
              <Button
                variant="outline"
                disabled={data.page === data.pages}
                onClick={() => setFilter({ ...filter, page: data.page + 1 })}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </>
  );
}

export function DeviceAccess({ deviceId }: { deviceId: number }) {
  const { user } = useAuth();
  const search = new URLSearchParams(useSearch());
  const [path, navigate] = useLocation();
  const open = search.get("access") === "1";
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open]);
  if (user?.role !== "admin")
    return open ? <p role="alert">Only administrators can review device access.</p> : null;
  function toggle() {
    if (open) search.delete("access");
    else search.set("access", "1");
    navigate(`${path}${search.size ? `?${search}` : ""}`, { replace: true });
  }
  return (
    <Card className="glass-panel">
      <section aria-labelledby="device-access-heading">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="space-y-1">
            <h2
              id="device-access-heading"
              className="flex items-center gap-2 text-lg font-semibold outline-none"
              tabIndex={-1}
              ref={heading}
            >
              <UsersRound aria-hidden className="size-5 text-primary" />
              Device access
            </h2>
            <p className="text-sm text-muted-foreground">
              See who has access and where their permissions come from.
            </p>
          </div>
          <Button
            variant="outline"
            aria-expanded={open}
            aria-controls="device-access-report"
            onClick={toggle}
          >
            {open ? "Hide access" : "Review access"}
          </Button>
        </div>
        <div id="device-access-report" hidden={!open}>
          {open && (
            <Review
              key={`${user.id}:${user.accessRevision}`}
              deviceId={deviceId}
              viewerId={user.id}
              revision={user.accessRevision}
            />
          )}
        </div>
      </section>
    </Card>
  );
}
