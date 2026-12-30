import { useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { listRouters, createJob, listJobs, getJob, cancelJob } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/auth-context";
import { useJobExit } from "@/contexts/job-navigation";
import { useConfirm } from "@/components/confirm-dialog";
import { DeviceHealthPanel } from "@/components/fleet/device-health";
import { GovernanceSummary } from "@/components/governance/summary";
import { OperatorGuide } from "@/components/fleet/operator-guide";
import { formatDate } from "@/lib/utils";

// Scoped responses contain only device facts or task status, never raw job
// configuration. Use separate query keys from the full fleet views.
export default function ScopedFleet() {
  const { user } = useAuth(),
    [path, navigate] = useLocation(),
    query = new URLSearchParams(useSearch()),
    confirm = useConfirm();
  const [search, setSearch] = useState(""),
    [name, setName] = useState(""),
    [script, setScript] = useState(""),
    [selected, select] = useState<number[]>(() =>
      Number(query.get("device")) ? [Number(query.get("device"))] : [],
    ),
    [error, message] = useState(""),
    [busy, setBusy] = useState(false);
  const devices = useQuery({
    queryKey: ["assigned", user?.id, user?.accessRevision],
    queryFn: () => listRouters(),
    refetchInterval: 15000,
    retry: false,
  });
  const run = user?.scopeOps?.includes("run");
  const [originalTargets] = useState(selected);
  const changed = !!name || !!script || selected.length !== originalTargets.length ||
    selected.some((device, i) => device !== originalTargets[i]);
  const finish = useJobExit(path === "/jobs/new" && !!run && changed, busy);
  const id = Number(path.split("/")[2]);
  const jobs = useQuery({
    queryKey: ["myRuns", user?.id, user?.accessRevision],
    queryFn: () => listJobs(),
    refetchInterval: 15000,
    enabled: !!run && path === "/jobs",
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["myRun", user?.id, user?.accessRevision, id],
    queryFn: () => getJob(id),
    enabled: !!run && !!id && path.startsWith("/jobs/"),
    refetchInterval: 5000,
    retry: false,
  });
  const rows = (devices.data ?? []) as Array<{
    name: string;
    id: number;
    operations?: string[];
    ipAddress: string;
    model?: string;
    osVersion?: string;
  }>;
  const unavailable = (
    <p role="alert">
      This page or device is not available for your current access.{" "}
      <Link href="/" className="underline">
        My fleet
      </Link>
    </p>
  );
  if (devices.isError) return unavailable;
  if (!devices.data) return <p role="status">Loading assigned devices…</p>;
  const allowed = rows.filter((d) => d.operations?.includes("run"));
  async function submit() {
    if (
      !(await confirm({
        title: user?.reviewJobs ? "Submit for approval?" : "Run this job?",
        description: `${selected.length} selected devices. ${user?.reviewJobs ? "Another reviewer must approve before release." : "This sends the entered commands to live devices."}`,
        confirmLabel: user?.reviewJobs ? "Request approval" : "Run job",
      }))
    )
      return;
    setBusy(true);
    try {
      const job = await createJob({
        name,
        scriptCode: script,
        targetRouterIds: selected,
        targetGroupIds: [],
        autoConfirm: true,
      });
      if (finish()) navigate(job.status === "pending" ? "/governance" : `/jobs/${job.id}`);
    } catch {
      message("Could not submit this job. Check permissions and targets.");
    } finally {
      setBusy(false);
    }
  }
  if (path === "/jobs/new" && run)
    return (
      <div className="grid gap-4" inert={busy}>
        <h1 className="text-2xl font-semibold">New assigned job</h1>
        <label>
          Job name
          <Input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Commands
          <Textarea
            className="font-mono min-h-40"
            value={script}
            onChange={(e) => setScript(e.target.value)}
          />
        </label>
        <fieldset className="space-y-2">
          <legend>Permitted devices</legend>
          {allowed.map((d) => (
            <label key={d.id} className="flex gap-2">
              <input
                type="checkbox"
                checked={selected.includes(d.id)}
                onChange={(e) =>
                  select(e.target.checked ? [...selected, d.id] : selected.filter((i) => i !== d.id))
                }
              />
              {d.name} · {d.ipAddress}
            </label>
          ))}
        </fieldset>
        <p className="text-sm text-muted-foreground">
          Use commands that do not require input. Yes/no prompts are confirmed automatically. Other prompts
          require cancellation.
        </p>
        {error && <p role="alert">{error}</p>}
        <Button
          disabled={
            busy ||
            !selected.length ||
            !name.trim() ||
            !script.trim() ||
            !selected.every((i) => allowed.some((d) => d.id === i))
          }
          onClick={submit}
        >
          {user?.reviewJobs ? "Request approval" : "Run job"}
        </Button>
      </div>
    );
  if (path === "/jobs" && run)
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">My assigned jobs</h1>
        <Button asChild>
          <Link href="/jobs/new">New job</Link>
        </Button>
        {jobs.isError ? (
          unavailable
        ) : !jobs.data?.length ? (
          <p>No visible jobs.</p>
        ) : (
          jobs.data.map((j) => (
            <Link
              className="block rounded-xl p-4 border hover:border-primary"
              key={j.id}
              href={`/jobs/${j.id}`}
            >
              {j.name} · {j.status} · {formatDate(j.createdAt)}
            </Link>
          ))
        )}
      </div>
    );
  if (path.startsWith("/jobs/") && run && id) {
    const j = detail.data;
    if (detail.isError) return unavailable;
    if (!j) return <p>Loading job…</p>;
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">
          {j.name} · {j.status}
        </h1>
        {j.status === "pending" && (
          <Link className="underline" href="/governance">
            Open approval request
          </Link>
        )}
        {j.tasks.map((t) => (
          <p key={t.id}>
            {t.routerName} · {t.status}
          </p>
        ))}
        {"canExport" in j && !!j.canExport && (
          <a className="underline" href={`${import.meta.env.BASE_URL}api/jobs/${id}/export?format=csv`}>
            Export results
          </a>
        )}
        {j.status === "running" && (
          <Button
            variant="outline"
            onClick={async () => {
              if (
                await confirm({
                  title: "Stop job?",
                  description: "Pending devices will not start.",
                  confirmLabel: "Stop job",
                })
              ) {
                try {
                  await cancelJob(id);
                  await detail.refetch();
                } catch {
                  message("Could not stop job.");
                }
              }
            }}
          >
            Stop job
          </Button>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    );
  }
  if (path.startsWith("/routers/")) {
    const d = rows.find((x) => x.id === id);
    if (!d) return unavailable;
    const can = (k: string) => d.operations?.includes(k);
    return (
      <div className="space-y-4">
        <Link className="underline" href="/routers">
          Assigned devices
        </Link>
        <h1 className="text-2xl font-semibold">{d.name}</h1>
        <p>{[d.ipAddress, d.model, d.osVersion].filter(Boolean).join(" · ")}</p>
        <div className="flex gap-2 flex-wrap">
          {can("run") && (
            <Button asChild>
              <Link href={`/jobs/new?device=${id}`}>New job</Link>
            </Button>
          )}
          {can("terminal") && (
            <Button asChild variant="outline">
              <Link href={`/routers/${id}/terminal`}>Open terminal</Link>
            </Button>
          )}
        </div>
        {can("compliance") && <GovernanceSummary device={id} />}
        {can("health") && <DeviceHealthPanel id={id} />}
      </div>
    );
  }
  if (!["/", "/routers"].includes(path)) return unavailable;
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto font-bold text-3xl">My fleet</h1>
        <OperatorGuide noDevices={!rows.length} />
      </header>
      <GovernanceSummary />
      <p>{rows.length} assigned devices</p>
      {!!rows.length && (
        <Input
          type="search"
          placeholder="Search assigned devices"
          aria-label="Search assigned devices"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {rows
          .filter((d) => `${d.name} ${d.ipAddress}`.toLowerCase().includes(search.toLowerCase()))
          .map((d) => (
            <Link key={d.id} href={`/routers/${d.id}`}>
              <Card className="glass-panel p-4 hover:border-primary">
                <strong>{d.name}</strong>
                <p>{d.ipAddress}</p>
                <p className="text-sm text-muted-foreground">{d.operations?.join(" · ")}</p>
              </Card>
            </Link>
          ))}
      </div>
    </div>
  );
}
