import { useDeviceTargets } from "@/components/fleet/device-actions";
import { BackupCoverage } from "@/components/fleet/backup-coverage";
import { Link, useLocation, useSearch } from "wouter";
import { useSearch as useRawSearch } from "wouter/use-browser-location";
import { useEffect, useRef, useState, useMemo } from "react";
import {
  useListBackups,
  useGetBackup,
  useDiffBackups,
  useDeleteBackup,
  useGetBackupSettings,
  useUpdateBackupSettings,
  getListBackupsQueryKey,
  getGetBackupQueryKey,
  getDiffBackupsQueryKey,
  getGetBackupSettingsQueryKey,
  getListGroupsQueryKey,
  getListRoutersQueryKey,
  useListRouters,
  type ConfigBackupMeta,
  type ListBackupsParams,
  type RouterGroup,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/auth-context";
import { useConfirm } from "@/components/confirm-dialog";
import { FilterSortBar } from "@/components/filter-sort-bar";
import { TargetSelector } from "@/components/fleet/target-selector";
import { RunBackupCheck } from "@/components/fleet/run-backup-check";
import { DiffViewer } from "@/components/fleet/diff-viewer";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { refusedTitle, unconfirmed, unknownTitle, useBackupRequest } from "@/hooks/use-backup-request";
import { useToast } from "@/hooks/use-toast";
import { Archive, Play, Settings2, Trash2, FileText, CheckCircle2, XCircle, ArrowRightLeft, Loader2, GitCompare } from "lucide-react";
import { formatDate } from "@/lib/utils";

export default function Backups() {
  const {user} = useAuth();
  const search = useSearch();
  const coverage = new URLSearchParams(search).get("tab") === "coverage";
  if (!user || user.scoped) return <p role="alert">Backup history unavailable.</p>;
  const scope = `${user.id}:${user.role}:${user.accessRevision}`;
  return <div className="space-y-5">
    <nav className="flex gap-2" aria-label="Backup views">
      <Button asChild variant={coverage ? "outline" : "default"}>
        <Link href="/backups" aria-current={!coverage ? "page" : undefined}>History</Link>
      </Button>
      <Button asChild variant={coverage ? "default" : "outline"}>
        <Link href="/backups?tab=coverage" aria-current={coverage ? "page" : undefined}>Coverage</Link>
      </Button>
    </nav>
    {coverage ? <BackupCoverage viewerId={user.id}/> : <BackupHistory key={scope} scope={scope} viewerId={user.id}/>}
  </div>;
}

const PAGE_SIZE = 50;
const SEARCH_LIMIT = 100;
const kinds: Record<string, string> = { manual: "Manual", scheduled: "Scheduled", pre_upgrade: "Pre Upgrade" };
const failure = (error: unknown) => (error as { status?: number } | null)?.status;
const nameOf = (b: ConfigBackupMeta) => `${b.routerName}, ${formatDate(b.createdAt)} (#${b.id})`;

// The search, filters, page and opened version live in the address, as Coverage does.
// Back therefore returns to the same results, and a reload keeps them.
function readView(search: string) {
  const query = new URLSearchParams(search);
  const id = (name: string) => {
    const value = query.get(name) ?? "";
    return /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647 ? Number(value) : null;
  };
  const kind = query.get("kind") ?? "";
  return {
    device: id("device"),
    kind: Object.hasOwn(kinds, kind) ? kind : "",
    typed: (query.get("q") ?? "").slice(0, SEARCH_LIMIT),
    page: id("page") ?? 1,
    backup: id("backup"),
  };
}

function BackupHistory({ scope, viewerId }: { scope: string; viewerId: number }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const initialIds = useDeviceTargets();
  // Wouter's own useSearch decodes twice, which changes a search such as "50%2B".
  const { device, kind, typed, page, backup: viewId } = readView(useRawSearch());
  const text = typed.trim();
  const [, navigate] = useLocation();
  const heading = useRef<HTMLHeadingElement>(null);
  const moveToResults = useRef(false);
  // Read the address when called: clearing both filters calls this twice at once.
  function address(change: Record<string, string | number | null>) {
    const query = new URLSearchParams(window.location.search);
    for (const [name, value] of Object.entries(change)) {
      if (value) query.set(name, String(value));
      else query.delete(name);
    }
    if (query.get("page") === "1") query.delete("page");
    return query.size ? `/backups?${query}` : "/backups";
  }
  // Every new search starts at the first page; a stray space is not a new one.
  // Back leaves the search as a whole, not one pause in typing at a time.
  function searchFor(next: string) {
    const [from, to] = [readView(window.location.search).typed.trim(), next.trim()];
    if (!from && !to) return;
    navigate(address({ q: to && next, ...(from !== to && { page: null }) }), { replace: !!(from && to) });
  }
  function turn(next: number) {
    moveToResults.current = true;
    navigate(address({ page: next }));
  }

  const { data: routers = [] } = useListRouters();

  const params: ListBackupsParams = {
    routerId: device ?? undefined,
    kind: (kind || undefined) as ListBackupsParams["kind"],
    q: text || undefined,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  };
  const history = useListBackups(params, {
    query: { queryKey: [...getListBackupsQueryKey(params), scope], retry: false, staleTime: 0, gcTime: 0 },
  });
  // Never leave earlier rows on screen after a failed or refused read.
  const backupPage = history.isError ? undefined : history.data;
  const total = backupPage?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // Deletions and retention can remove the page being read. An empty reply for
  // it is not an empty history, so go to the last page that still exists.
  const beyond = !!backupPage && page > pages;
  useEffect(() => {
    if (!beyond || !window.location.pathname.endsWith("/backups")) return;
    navigate(address({ page: pages }), { replace: true, state: window.history.state });
  }, [beyond, pages]);
  const loading = history.isLoading || beyond;
  const backups = backupPage?.items ?? [];
  useEffect(() => {
    if (!moveToResults.current || history.isFetching || beyond) return;
    moveToResults.current = false;
    // Only when the control that had focus is gone, not if the user moved on.
    const active = document.activeElement;
    if (active === document.body || active?.closest('[role="alertdialog"]')) heading.current?.focus();
  }, [history.isFetching, beyond]);

  const deleteMut = useDeleteBackup();

  // Keep whole rows, not IDs: the two versions can be on different pages.
  const [picked, setPicked] = useState<ConfigBackupMeta[]>([]);
  const isPicked = (id: number) => picked.some((b) => b.id === id);
  function toggle(row: ConfigBackupMeta) {
    setPicked((rows) => {
      if (rows.some((b) => b.id === row.id)) return rows.filter((b) => b.id !== row.id);
      return rows.length < 2 ? [...rows, row] : rows;
    });
  }

  // Run backup modal
  const [isRunOpen, setIsRunOpen] = useState(initialIds.length > 0 && !device && !viewId);
  const [runRouterIds, setRunRouterIds] = useState<number[]>(initialIds);
  const [runGroupIds, setRunGroupIds] = useState<number[]>([]);
  const backup = useBackupRequest("history", viewerId);
  // This window has sent its request, and the server has not refused it.
  const sent = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  function showRunWindow(open: boolean) {
    sent.current = false;
    // A refusal is settled. An unknown outcome stays until it is dismissed.
    if (backup.run?.status === "refused") backup.dismiss();
    setIsRunOpen(open);
  }

  // Settings modal
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  
  // View modal
  const opened = useRef(0);
  const closing = useRef(false);
  useEffect(() => {
    closing.current = false;
    if (viewId) opened.current = viewId;
  }, [viewId]);
  // Keep reading the closed version's data while its dialog fades out.
  const shownId = viewId ?? opened.current;
  const view = useGetBackup(shownId, {
    query: {
      enabled: !!viewId,
      queryKey: [...getGetBackupQueryKey(shownId), scope],
      // It may have been deleted since it was last opened, so always ask again.
      retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false,
    }
  });
  const isViewLoading = view.isFetching;
  const viewBackup = !view.isError && !isViewLoading ? view.data : undefined;
  function closeView() {
    if (closing.current) return;
    closing.current = true;
    // Opened from the list: go back to it. Opened from a link: there is no
    // list behind it, so show this one in its place.
    if (window.history.state?.openedFromHistory) window.history.back();
    else navigate(address({ backup: null }), { replace: true });
  }

  // Diff modal
  const [isDiffOpen, setIsDiffOpen] = useState(false);
  const compareButton = useRef<HTMLButtonElement>(null);
  // Always from the older version to the newer one, in whichever order they were picked.
  const [older, newer] = [...picked].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id,
  );
  const diffParams = { fromId: older?.id ?? 0, toId: newer?.id ?? 0 };
  const comparison = useDiffBackups(diffParams, {
    query: {
      enabled: isDiffOpen && !!newer,
      queryKey: [...getDiffBackupsQueryKey(diffParams), scope],
      retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false,
    }
  });
  const isDiffLoading = comparison.isFetching;
  const diffData = comparison.isError ? undefined : comparison.data;

  const missingTargets = useMemo(() => {
    const available = new Set(routers.map(r => r.id));
    return runRouterIds.some(id => !available.has(id));
  }, [routers, runRouterIds]);
  const handleRun = async () => {
    // The window can still be clicked while it fades out, after an answer or Cancel.
    if (!isRunOpen || sent.current || backup.sending) return;
    if (runRouterIds.length === 0 && runGroupIds.length === 0) {
      toast({ title: "Select targets", description: "Choose at least one device or group.", variant: "destructive" });
      return;
    }
    sent.current = true;
    // A reload or Back must not open this window again with the same devices.
    window.history.replaceState({ ...window.history.state, deviceTargets: undefined }, "");
    const groups = queryClient.getQueryData<RouterGroup[]>(getListGroupsQueryKey()) ?? [];
    const result = await backup.send(
      [
        ...runRouterIds.map((id) => routers.find((r) => r.id === id)?.name ?? `Device #${id}`),
        ...runGroupIds.map((id) => `${groups.find((g) => g.id === id)?.name ?? `#${id}`} (group)`),
      ],
      { routerIds: runRouterIds, groupIds: runGroupIds },
      // Only the server knows how many devices a group adds.
      (n) => runGroupIds.length ? n >= Math.max(1, runRouterIds.length) : n === runRouterIds.length,
      {
        missing: "Check your targets, then try again.",
        other: "Check that your targets include at least one device, then try again.",
      },
    );
    if (!result) return;
    if (result.status === "refused") {
      // Keep the targets. Reading both lists again marks the ones that are gone.
      sent.current = false;
      queryClient.invalidateQueries({ queryKey: getListRoutersQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListGroupsQueryKey() });
    } else {
      // Not a window that was opened again for other targets in the meantime.
      if (sent.current) setIsRunOpen(false);
      // refetch aggressively for a bit while they run
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ["/api/backups"] }), 2000);
      setTimeout(() => queryClient.invalidateQueries({ queryKey: ["/api/backups"] }), 5000);
    }
    if (result.status === "started") {
      backup.dismiss();
      toast({ title: "Backup Started", description: `Backing up ${result.targeted} device${result.targeted === 1 ? "" : "s"} in the background` });
    } else if (!mounted.current) {
      // The notice waits in History, so tell an operator who has moved on.
      toast({
        title: result.status === "refused" ? refusedTitle : unknownTitle,
        description: result.reason ?? "Open Backups, then History, before you start them again.",
        variant: "destructive",
      });
    }
  };

  const handleDelete = async (row: ConfigBackupMeta) => {
    // Name the record: the list can change while this question is open.
    if (!await confirm({ title: "Delete Backup", description: `${nameOf(row)} will be deleted. This cannot be undone.`, confirmLabel: "Delete", variant: "destructive" })) return;
    try {
      await deleteMut.mutateAsync({ id: row.id });
      toast({ title: "Backup deleted" });
    } catch (err: any) {
      if (failure(err) !== 404) {
        toast({ title: "Error", description: err.message, variant: "destructive" });
        return;
      }
      toast({ title: "Backup already deleted", description: "Someone else or the retention limit removed it first." });
    }
    setPicked((rows) => rows.filter((b) => b.id !== row.id));
    moveToResults.current = true;
    queryClient.invalidateQueries({ queryKey: ["/api/backups"] });
  };

  // History outlives the device, so a filter can name one that is not listed.
  const deviceOptions = routers.map((r) => ({ label: r.name, value: String(r.id) }));
  if (device && !routers.some((r) => r.id === device))
    deviceOptions.unshift({ label: `Device #${device}`, value: String(device) });

  // In the window while it is open, because the page behind it is covered.
  const { run } = backup;
  const problem = (run?.status === "refused" || run?.status === "unknown") && (
    <div
      ref={notice}
      tabIndex={-1}
      role="alert"
      className="space-y-2 rounded-xl border border-amber-500/60 bg-amber-500/10 p-4 text-sm [overflow-wrap:anywhere]"
    >
      <p className="font-semibold">{run.status === "refused" ? refusedTitle : unknownTitle}</p>
      <p>
        {run.status === "refused" ? run.reason : (
          <>
            {unconfirmed(run)} Before you start them again, check History for a later attempt or a later “Last
            confirmed” time, and Coverage for a backup that is waiting or running.
          </>
        )}
      </p>
      <p className="max-h-28 overflow-y-auto text-muted-foreground">{run.names.join(", ")}</p>
      {!isRunOpen && (
        <div className="flex flex-wrap gap-2">
          {run.status === "unknown" && (
            <Button size="sm" variant="outline" disabled={history.isFetching} onClick={() => void history.refetch()}>Refresh</Button>
          )}
          <Button size="sm" variant="outline" onClick={() => { backup.dismiss(); heading.current?.focus(); }}>Dismiss</Button>
        </div>
      )}
    </div>
  );

  return (
    <div className={`space-y-6 ${picked.length ? "pb-56 sm:pb-32" : ""}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-3">
            <Archive className="w-7 h-7 text-primary" />
            Config Backups
          </h1>
          <p className="text-muted-foreground mt-1">Archive of device configuration exports and historical changes.</p>
        </div>
        <div className="flex gap-2">
          {user?.role === "admin" && (
            <Button variant="outline" onClick={() => setIsSettingsOpen(true)} className="gap-2">
              <Settings2 className="w-4 h-4" /> Settings
            </Button>
          )}
          <Button onClick={() => { setRunRouterIds([]); setRunGroupIds([]); showRunWindow(true); }} className="gap-2">
            <Play className="w-4 h-4" /> Run Backup
          </Button>
        </div>
      </div>

      {!isRunOpen && problem}

      <div className="flex items-center gap-2">
        <FilterSortBar
          searchValue={typed}
          onSearchChange={searchFor}
          searchLabel="Search by device name, address or record number"
          searchMaxLength={SEARCH_LIMIT}
          searchPlaceholder="Name, IP or record #"
          filters={[
            {
              key: "routerId",
              label: "Device",
              type: "select",
              options: deviceOptions
            },
            {
              key: "kind",
              label: "Kind",
              type: "select",
              options: Object.entries(kinds).map(([value, label]) => ({ label, value }))
            }
          ]}
          activeFilters={{ routerId: device ? String(device) : "", kind }}
          onFilterChange={(k, v) =>
            navigate(address({ [k === "routerId" ? "device" : "kind"]: v as string, page: null }))
          }
        />
      </div>

      {picked.length > 0 && (
        <section
          aria-label="Versions to compare"
          className="fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-2xl flex-wrap items-center gap-3 rounded-2xl border border-primary/50 bg-card p-4 shadow-2xl animate-in slide-in-from-bottom-4"
        >
          <GitCompare aria-hidden className="hidden w-5 h-5 shrink-0 text-primary sm:block" />
          <div className="min-w-0 flex-1 basis-56 text-sm [overflow-wrap:anywhere]">
            <p role="status" className="font-medium">
              {newer ? "2 versions selected" : "1 version selected. Choose another to compare."}
            </p>
            {[newer, older].map((b) => b && <p key={b.id} className="text-xs text-muted-foreground">{nameOf(b)}</p>)}
          </div>
          <div className="flex gap-2">
            {newer && (
              <Button size="sm" ref={compareButton} onClick={() => setIsDiffOpen(true)}>
                Compare Selected
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => { setPicked([]); heading.current?.focus(); }}>
              Clear
            </Button>
          </div>
        </section>
      )}

      <Card className="glass-panel">
        <CardContent className="p-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border/50 px-4 py-3">
            <h2 ref={heading} tabIndex={-1} className="font-semibold">Saved versions and attempts</h2>
            <p role="status" className="text-sm tabular-nums text-muted-foreground">
              {loading
                ? text ? "Searching backup history…" : "Loading backup history…"
                : backupPage && total === 0 && text ? "No matching records"
                : backupPage && total > 0 &&
                  `${(params.offset! + 1).toLocaleString()}–${(params.offset! + backups.length).toLocaleString()} of ${total.toLocaleString()} ${total === 1 ? "record" : "records"}`}
            </p>
          </div>
          {loading ? (
            <div className="p-6 space-y-4" aria-hidden>
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : failure(history.error) === 403 ? (
            <p role="alert" className="p-6 text-sm">You no longer have access to backup history. Ask an administrator if you need it.</p>
          ) : history.isError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 p-6 text-sm">
              Could not load backup history. This doesn't mean it is empty.
              <Button variant="outline" size="sm" disabled={history.isFetching} onClick={() => void history.refetch()}>Retry</Button>
            </div>
          ) : backups.length === 0 ? (
            <div className="p-12 text-center">
              <Archive className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-muted-foreground [overflow-wrap:anywhere]">
                {text
                  ? `No backups match “${text}”${device || kind ? " with these filters" : ""}.`
                  : device || kind ? "No backups match these filters." : "No backups found."}
              </p>
              {text && (
                <>
                  <p className="mt-1 text-sm text-muted-foreground">Search finds part of a device name or address, or a whole record number.</p>
                  <Button variant="outline" size="sm" className="mt-4" onClick={() => { searchFor(""); heading.current?.focus(); }}>
                    Clear search
                  </Button>
                </>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs uppercase text-muted-foreground bg-black/40 [.light_&]:bg-muted border-b border-border/50">
                  <tr>
                    <th className="px-4 py-3 w-10"><span className="sr-only">Compare</span></th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-left">Device</th>
                    <th className="px-4 py-3 text-left">Kind</th>
                    <th className="px-4 py-3 text-left">Size</th>
                    <th className="px-4 py-3 text-left">Timestamp</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {backups.map((b) => (
                    <tr key={b.id} className={`hover:bg-white/[0.02] ${isPicked(b.id) ? 'bg-primary/10' : ''}`}>
                      <td className="px-4 py-3">
                        {/* A failed attempt saved nothing to compare. */}
                        <Checkbox 
                          aria-label={`Select ${nameOf(b)} to compare`}
                          checked={isPicked(b.id)}
                          disabled={b.status !== "success" || (picked.length === 2 && !isPicked(b.id))}
                          onCheckedChange={() => toggle(b)}
                        />
                      </td>
                      <td className="px-4 py-3">
                        {b.status === "success" ? (
                          <div className="flex items-center gap-1.5 text-emerald-400">
                            <CheckCircle2 className="w-4 h-4" />
                            <span className="text-xs font-medium">Success</span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 text-destructive">
                            <XCircle className="w-4 h-4" />
                            <span className="text-xs font-medium">Failed</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{b.routerName}</div>
                        <div className="flex flex-wrap gap-x-2 text-[10px] text-muted-foreground font-mono">
                          <span>{b.routerIp}</span>
                          <span>#{b.id}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="outline" className="capitalize text-[10px]">
                          {b.kind.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground font-mono text-xs">
                        {b.sizeBytes > 0 ? `${(b.sizeBytes / 1024).toFixed(1)} KB` : '—'}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground text-xs whitespace-nowrap">
                        {formatDate(b.createdAt)}
                        {b.lastSeenAt && <div>Last confirmed {formatDate(b.lastSeenAt)}</div>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="icon" aria-label={`Open backup ${b.id} for ${b.routerName}`} data-backup={b.id} className="h-7 w-7" onClick={() => navigate(address({ backup: b.id }), { state: { openedFromHistory: true } })} disabled={b.status !== "success"}>
                            <FileText className="w-4 h-4" />
                          </Button>
                          {user?.role === "admin" && (
                            <Button variant="ghost" size="icon" aria-label={`Delete backup ${b.id} for ${b.routerName}`} className="h-7 w-7 text-destructive hover:bg-destructive/10" onClick={() => handleDelete(b)}>
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!loading && backupPage && pages > 1 && (
            <nav aria-label="Backup history pages" className="flex items-center justify-between gap-2 border-t border-border/50 p-3">
              <Button variant="outline" disabled={page <= 1} onClick={() => turn(page - 1)}>Previous</Button>
              <span className="text-sm tabular-nums">Page {page.toLocaleString()} of {pages.toLocaleString()}</span>
              <Button variant="outline" disabled={page >= pages} onClick={() => turn(page + 1)}>Next</Button>
            </nav>
          )}
        </CardContent>
      </Card>

      {/* View Modal */}
      <Dialog open={!!viewId} onOpenChange={(o) => !o && closeView()}>
        <DialogContent
          className="max-w-4xl max-h-[85vh] flex flex-col"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const row = document.querySelector<HTMLElement>(`button[data-backup="${opened.current}"]:enabled`);
            (row ?? heading.current)?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-primary" />
              Backup Content
            </DialogTitle>
            <DialogDescription>
              {viewBackup ? `${viewBackup.routerName} • ${formatDate(viewBackup.createdAt)}${viewBackup.lastSeenAt ? ` • Last confirmed ${formatDate(viewBackup.lastSeenAt)}` : ""}` : isViewLoading ? "Loading..." : "Backup unavailable."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-hidden flex flex-col min-h-[400px]">
            {isViewLoading ? (
              <div className="flex-1 flex items-center justify-center">
                <Loader2 className="w-8 h-8 text-primary animate-spin" />
              </div>
            ) : viewBackup ? (
              <div className="flex-1 overflow-y-auto border border-white/10 rounded-md bg-black/60">
                <pre className="p-4 text-xs font-mono text-muted-foreground whitespace-pre-wrap word-break-all">
                  {viewBackup.status === "failed" ? viewBackup.errorMessage || "Backup failed." : viewBackup.content || "Empty content."}
                </pre>
              </div>
            ) : (
              <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
                {failure(view.error) === 404 ? "This backup no longer exists. It was deleted or removed by the retention limit."
                  : failure(view.error) === 403 ? "You no longer have access to this backup."
                  : <>Could not load this backup. It may still exist.
                      <Button variant="outline" size="sm" onClick={() => void view.refetch()}>Retry</Button></>}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Diff Modal */}
      <Dialog open={isDiffOpen} onOpenChange={setIsDiffOpen}>
        <DialogContent
          className="max-w-5xl max-h-[90vh] flex flex-col"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (compareButton.current ?? heading.current)?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitCompare className="w-5 h-5 text-primary" />
              Compare Backups
            </DialogTitle>
            <DialogDescription>
              {older && newer && `From ${nameOf(older)} to ${nameOf(newer)}. Additions are in the newer version.`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-hidden flex flex-col min-h-[500px]">
            {isDiffLoading ? (
              <div className="flex-1 flex items-center justify-center">
                <Loader2 className="w-8 h-8 text-primary animate-spin" />
              </div>
            ) : diffData ? (
              <div className="flex flex-col h-full space-y-4">
                <div className="flex gap-6 text-sm bg-card p-3 rounded-lg border border-white/5">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-emerald-500/20 border border-emerald-500/50"></div>
                    <span className="text-emerald-400 font-mono">+{diffData.addedLines} additions</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-destructive/20 border border-destructive/50"></div>
                    <span className="text-destructive font-mono">-{diffData.removedLines} removals</span>
                  </div>
                  {diffData.identical && (
                    <Badge variant="outline" className="ml-auto border-emerald-500/30 text-emerald-400 bg-emerald-500/10">
                      Configs are identical
                    </Badge>
                  )}
                </div>
                <div className="flex-1 min-h-0 relative">
                  <DiffViewer diff={diffData.diff} className="absolute inset-0" />
                </div>
              </div>
            ) : (
              <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
                {failure(comparison.error) === 404 ? (
                  <>One of these versions no longer exists, so they can't be compared.
                    <Button variant="outline" size="sm" onClick={() => { setIsDiffOpen(false); setPicked([]); void history.refetch(); }}>Clear selection</Button></>
                ) : failure(comparison.error) === 403 ? "You no longer have access to these backups." : (
                  <>Could not compare these versions.
                    <Button variant="outline" size="sm" onClick={() => void comparison.refetch()}>Retry</Button></>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Run Backup Modal */}
      <Dialog open={isRunOpen} onOpenChange={showRunWindow}>
        <DialogContent className="max-w-2xl" onCloseAutoFocus={() => notice.current?.focus()}>
          <DialogHeader>
            <DialogTitle>Run On-Demand Backup</DialogTitle>
            <DialogDescription>
              Review the targets. Start Backup will fetch their configuration exports immediately.
            </DialogDescription>
          </DialogHeader>
          <div className="min-w-0 space-y-4 py-4">
            <TargetSelector 
              selectedRouterIds={runRouterIds}
              selectedGroupIds={runGroupIds}
              onChange={(r, g) => { setRunRouterIds(r); setRunGroupIds(g); }}
            />
            <RunBackupCheck
              scope={scope}
              routerIds={runRouterIds}
              groupIds={runGroupIds}
              // Its own request must not be pointed out as an earlier one.
              active={isRunOpen && !backup.sending}
            />
          </div>
          {isRunOpen && problem}
          <DialogFooter>
            <Button variant="outline" onClick={() => showRunWindow(false)}>Cancel</Button>
            <Button onClick={handleRun} disabled={backup.sending || missingTargets || (runRouterIds.length === 0 && runGroupIds.length === 0)}>
              {backup.sending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Start Backup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Settings Modal */}
      <SettingsModal open={isSettingsOpen} onOpenChange={setIsSettingsOpen} />
    </div>
  );
}

function SettingsModal({ open, onOpenChange }: { open: boolean, onOpenChange: (open: boolean) => void }) {
  const { data: settings, isLoading } = useGetBackupSettings({
    query: { enabled: open, queryKey: getGetBackupSettingsQueryKey() }
  });
  const updateMut = useUpdateBackupSettings();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  const [enabled, setEnabled] = useState(false);
  const [timeOfDay, setTimeOfDay] = useState("02:00");
  const [retention, setRetention] = useState(30);

  // Sync state when settings load
  useMemo(() => {
    if (settings) {
      setEnabled(settings.enabled);
      setTimeOfDay(settings.timeOfDay || "02:00");
      setRetention(settings.retentionPerRouter || 30);
    }
  }, [settings]);

  const handleSave = async () => {
    try {
      await updateMut.mutateAsync({ data: { enabled, timeOfDay, retentionPerRouter: retention } });
      toast({ title: "Settings saved" });
      queryClient.invalidateQueries({ queryKey: getGetBackupSettingsQueryKey() });
      onOpenChange(false);
    } catch (err: any) {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Backup Settings</DialogTitle>
          <DialogDescription>Configure the automated daily fleet backups.</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="p-8 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
        ) : (
          <div className="space-y-6 py-4">
            <div className="flex items-center justify-between p-4 bg-card/50 rounded-lg border border-white/5">
              <div className="space-y-0.5">
                <Label className="text-base">Enable Daily Backups</Label>
                <div className="text-sm text-muted-foreground">Automatically backup all devices every day.</div>
              </div>
              <Switch checked={enabled} onCheckedChange={setEnabled} />
            </div>

            <div className="space-y-2">
              <Label>Time of Day (HH:MM)</Label>
              <Input 
                type="time" 
                value={timeOfDay} 
                onChange={(e) => setTimeOfDay(e.target.value)} 
                disabled={!enabled}
                className="w-full sm:w-[200px]"
              />
            </div>

            <div className="space-y-2">
              <Label>Retention (Versions per device)</Label>
              <Input 
                type="number" 
                min={1} 
                max={365} 
                value={retention} 
                onChange={(e) => setRetention(parseInt(e.target.value) || 30)} 
                disabled={!enabled}
                className="w-full sm:w-[200px]"
              />
              <div className="text-xs text-muted-foreground mt-1">
                Identical configs are deduplicated automatically. This limits the number of distinct versions kept.
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={updateMut.isPending}>
            {updateMut.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Save Settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
