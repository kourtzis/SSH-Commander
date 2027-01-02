import { Link } from "wouter";
import { recordParam, useDeviceTargets } from "@/components/fleet/device-actions";
import { useEffect, useRef, useState, useMemo } from "react";
import {
  useListRouters,
  useListUpgradeRuns,
  useGetUpgradeRun,
  useCancelUpgradeRun,
  useDeleteUpgradeRun,
  getListGroupsQueryKey,
  getListRoutersQueryKey,
  getListUpgradeRunsQueryKey,
  getGetUpgradeRunQueryKey,
  type RouterGroup
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/auth-context";
import { useConfirm } from "@/components/confirm-dialog";
import { TargetSelector } from "@/components/fleet/target-selector";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { unconfirmed } from "@/hooks/use-single-request";
import { refusedTitle, unknownTitle, useUpgradeRequest } from "@/hooks/use-upgrade-request";
import { useToast } from "@/hooks/use-toast";
import { 
  Rocket, Plus, Play, StopCircle, Trash2, CheckCircle2, 
  XCircle, AlertTriangle, Loader2, ArrowRight, Server, FileText, Activity
} from "lucide-react";
import { formatDate } from "@/lib/utils";

export default function Upgrades() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const runList = useListUpgradeRuns();
  const { data: runs = [], isLoading: isRunsLoading } = runList;

  const fromDevices = useDeviceTargets();
  const [selectedRunId, setSelectedRunId] = useState(() => recordParam("run"));
  // Each opening is a new window. A closed one stays until then, to fade out.
  const [draft, setDraft] = useState<{ key: number; ids: number[]; open: boolean } | null>(
    user?.role === "admin" && fromDevices.length ? { key: 0, ids: fromDevices, open: true } : null,
  );
  const request = useUpgradeRequest(user?.id ?? 0);
  const notice = useRef<HTMLDivElement>(null);
  const runsHeading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // A refusal is settled when its window closes or another one opens. An
  // unknown outcome stays until it is dismissed.
  function settleRefusal() {
    if (request.run?.status === "refused") request.dismiss();
  }
  const closeDraft = (key: number) => setDraft((d) => (d?.key === key ? { ...d, open: false } : d));

  const { data: selectedRun, isLoading: isRunLoading } = useGetUpgradeRun(selectedRunId || 0, {
    query: { 
      enabled: !!selectedRunId, 
      queryKey: getGetUpgradeRunQueryKey(selectedRunId || 0),
      refetchInterval: (query: any) => query.state.data?.status === "running" ? 2500 : false
    }
  });

  const cancelMut = useCancelUpgradeRun();
  const deleteMut = useDeleteUpgradeRun();

  const handleCancel = async (id: number) => {
    if (!await confirm({ title: "Cancel Upgrade Run", description: "In-flight devices will finish. Pending devices will be skipped. Continue?", variant: "destructive" })) return;
    try {
      await cancelMut.mutateAsync({ id });
      toast({ title: "Run cancelled" });
      queryClient.invalidateQueries({ queryKey: getGetUpgradeRunQueryKey(id) });
      queryClient.invalidateQueries({ queryKey: getListUpgradeRunsQueryKey() });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  const handleDelete = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!await confirm({ title: "Delete Upgrade Run", description: "Remove this run from history? This cannot be undone.", variant: "destructive" })) return;
    try {
      await deleteMut.mutateAsync({ id });
      toast({ title: "Run deleted" });
      if (selectedRunId === id) setSelectedRunId(null);
      queryClient.invalidateQueries({ queryKey: getListUpgradeRunsQueryKey() });
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "completed": return "text-emerald-400";
      case "failed": return "text-destructive";
      case "running": return "text-primary";
      case "cancelled": return "text-amber-400";
      default: return "text-muted-foreground";
    }
  };

  const getTaskStatusBadge = (status: string) => {
    switch (status) {
      case "pending": return <Badge variant="outline" className="text-muted-foreground bg-white/5 border-white/10">Pending</Badge>;
      case "backing_up": return <Badge variant="outline" className="text-primary bg-primary/10 border-primary/30">Backing Up...</Badge>;
      case "upgrading": return <Badge variant="outline" className="text-primary bg-primary/10 border-primary/30">Upgrading...</Badge>;
      case "rebooting": return <Badge variant="outline" className="text-amber-400 bg-amber-400/10 border-amber-400/30">Rebooting...</Badge>;
      case "verifying": return <Badge variant="outline" className="text-primary bg-primary/10 border-primary/30">Verifying...</Badge>;
      case "success": return <Badge variant="outline" className="text-emerald-400 bg-emerald-500/10 border-emerald-500/30">Success</Badge>;
      case "failed": return <Badge variant="outline" className="text-destructive bg-destructive/10 border-destructive/30">Failed</Badge>;
      case "skipped": return <Badge variant="outline" className="text-muted-foreground bg-white/5 border-white/10">Skipped</Badge>;
      default: return <Badge variant="outline">{status}</Badge>;
    }
  };

  // In the window while it is open, because the page behind it is covered.
  const { run: sent } = request;
  const problem = (sent?.status === "refused" || sent?.status === "unknown") && (
    <div
      ref={notice}
      tabIndex={-1}
      role="alert"
      className="space-y-2 rounded-xl border border-amber-500/60 bg-amber-500/10 p-4 text-sm [overflow-wrap:anywhere]"
    >
      <p className="font-semibold">{sent.status === "refused" ? refusedTitle : unknownTitle}</p>
      <p>
        {sent.status === "refused" ? sent.reason : (
          <>
            {unconfirmed(sent)} Before you start it again, check Runs for a new run. If upgrades need approval, also
            check <Link href="/governance" className="underline">Approvals & compliance</Link> for a new request.
          </>
        )}
      </p>
      <p className="max-h-28 overflow-y-auto text-muted-foreground">{sent.names.join(", ")}</p>
      {!draft?.open && (
        <div className="flex flex-wrap gap-2">
          {sent.status === "unknown" && (
            <Button size="sm" variant="outline" disabled={runList.isFetching} onClick={() => void runList.refetch()}>Refresh runs</Button>
          )}
          <Button size="sm" variant="outline" onClick={() => { request.dismiss(); runsHeading.current?.focus(); }}>Dismiss</Button>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col lg:h-[calc(100vh-6rem)] -m-2 sm:-m-4 md:-m-6 lg:-m-8">
      {/* Header */}
      <div className="px-6 py-5 border-b border-border/50 bg-background/50 backdrop-blur-sm z-10 flex-none flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-3">
            <Rocket className="w-6 h-6 text-primary" />
            Upgrade Orchestrator
          </h1>
          <p className="text-muted-foreground text-sm mt-1">Deploy RouterOS firmware updates across the fleet with pre-flight snapshots.</p>
        </div>
        {user?.role === "admin" && <Button onClick={() => { settleRefusal(); setDraft((d) => ({ key: (d?.key ?? 0) + 1, ids: [], open: true })); }} className="gap-2">
          <Plus className="w-4 h-4" /> Start Upgrade Run
        </Button>}
      </div>

      {!draft?.open && problem && <div className="flex-none px-6 pt-4">{problem}</div>}

      <div className="flex flex-1 min-h-0">
        <div className="w-full flex flex-col lg:flex-row">
          <div className="w-full max-lg:max-h-72 lg:w-1/3 border-r border-border/50 flex flex-col bg-card/10">
            <div className="p-4 border-b border-border/50">
              <div className="flex flex-wrap gap-2 items-center justify-between">
                <h2 ref={runsHeading} tabIndex={-1} className="font-semibold">Runs</h2>
                <Button asChild variant="outline" size="sm">
                  <Link href="/firmware">Firmware inventory</Link>
                </Button>
              </div>
            </div>
              <div className="flex-1 min-h-0 mt-0 flex flex-col">
                <div className="flex-1 overflow-y-auto">
                  {/* A missing run must not look like one that never started. */}
                  {runList.isError && (
                    <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
                      {runs.length ? "Could not refresh this list. A newer run may be missing." : "Could not load upgrade runs. This doesn't mean there are none."}
                      <Button size="sm" variant="outline" disabled={runList.isFetching} onClick={() => void runList.refetch()}>Retry</Button>
                    </div>
                  )}
                  {isRunsLoading ? (
                    <div className="p-4 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
                  ) : runs.length === 0 ? !runList.isError && (
                  <div className="p-8 text-center text-muted-foreground text-sm">
                    No upgrade runs yet.
                  </div>
                ) : (
                  <div className="p-2 space-y-1">
                    {runs.map((run: any) => {
                      const isSelected = selectedRunId === run.id;
                      return (
                        <div
                          key={run.id}
                          className={`relative w-full text-left p-3 rounded-lg border transition-all ${
                            isSelected 
                              ? "bg-primary/10 border-primary/30" 
                              : "bg-transparent border-transparent hover:bg-white/5 hover:border-white/10"
                          }`}
                        >
                          <div className="flex justify-between items-start mb-1">
                            <button aria-pressed={isSelected} onClick={() => setSelectedRunId(run.id)} className="font-medium truncate pr-2 after:absolute after:inset-0">{run.name}</button>
                            {user?.role === "admin" && run.status !== "running" && (
                              <Button variant="ghost" size="icon" aria-label={`Delete ${run.name}`} className="relative w-8 h-8 rounded-md hover:bg-destructive/10 shrink-0" onClick={(e) => handleDelete(run.id, e)}>
                                <Trash2 className="w-3 h-3 text-destructive" />
                              </Button>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mb-2">
                            <span className={`text-xs font-semibold capitalize ${getStatusColor(run.status)}`}>
                              {run.status}
                            </span>
                            <span className="text-[10px] text-muted-foreground">•</span>
                            <span className="text-xs text-muted-foreground">{formatDate(run.createdAt)}</span>
                          </div>
                          <div className="flex items-center gap-3 text-xs">
                            <span className="text-muted-foreground">{run.totalTasks} devices</span>
                            {run.failedTasks > 0 && <span className="text-destructive">{run.failedTasks} failed</span>}
                            {run.status === "running" && <span className="text-primary">{run.completedTasks} done</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                </div>
              </div>
          </div>

          <div className="w-full min-w-0 lg:w-2/3 flex flex-col bg-background relative">
            {selectedRun ? (
              <>
                <div className="p-6 flex-none border-b border-border/50 bg-card/20">
                  <div className="flex flex-wrap gap-3 justify-between items-start">
                    <div>
                      <h2 className="text-xl font-bold flex flex-wrap items-center gap-3">
                        {selectedRun.name}
                        <Badge variant="outline" className={`capitalize ${getStatusColor(selectedRun.status)} border-current bg-current/10`}>
                          {selectedRun.status === "running" && <Loader2 className="w-3 h-3 mr-1 animate-spin inline-block" />}
                          {selectedRun.status}
                        </Badge>
                      </h2>
                      <p className="text-sm text-muted-foreground mt-1">
                        Started at {formatDate(selectedRun.createdAt)} {selectedRun.completedAt ? `• Finished at ${formatDate(selectedRun.completedAt)}` : ''}
                      </p>
                    </div>
                    {user?.role === "admin" && selectedRun.status === "running" && (
                      <Button variant="destructive" onClick={() => handleCancel(selectedRun.id)} className="gap-2">
                        <StopCircle className="w-4 h-4" /> Cancel Run
                      </Button>
                    )}
                  </div>
                  
                  {/* Progress Bar */}
                  <div className="mt-6">
                    <div className="flex justify-between text-xs mb-1.5 font-medium">
                      <span className="text-muted-foreground">Overall Progress</span>
                      <span className="text-primary">{selectedRun.completedTasks + selectedRun.failedTasks} / {selectedRun.totalTasks}</span>
                    </div>
                    <div className="h-2 bg-black/60 rounded-full overflow-hidden flex">
                      {selectedRun.totalTasks > 0 && (
                        <>
                          <div 
                            className="h-full bg-emerald-500 transition-all duration-500"
                            style={{ width: `${(selectedRun.completedTasks / selectedRun.totalTasks) * 100}%` }}
                          />
                          <div 
                            className="h-full bg-destructive transition-all duration-500"
                            style={{ width: `${(selectedRun.failedTasks / selectedRun.totalTasks) * 100}%` }}
                          />
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto">
                  <div className="p-6">
                    <div className="space-y-4">
                      {selectedRun.tasks.map((task: any) => (
                        <div key={task.id} className="border border-white/5 rounded-lg bg-black/20 overflow-hidden group">
                          <div className="px-4 py-3 flex flex-wrap gap-3 items-center justify-between bg-black/20 group-hover:bg-white/[0.02] transition-colors">
                            <div className="flex items-center gap-4">
                              <div className="w-10 flex justify-center">
                                {task.status === "success" ? <CheckCircle2 className="w-5 h-5 text-emerald-400" /> :
                                 task.status === "failed" ? <XCircle className="w-5 h-5 text-destructive" /> :
                                 task.status === "skipped" ? <StopCircle className="w-5 h-5 text-muted-foreground" /> :
                                 task.status === "pending" ? <Activity className="w-5 h-5 text-muted-foreground/30" /> :
                                 <Loader2 className="w-5 h-5 text-primary animate-spin" />}
                              </div>
                              <div>
                                <div className="font-medium text-sm">{task.routerName}</div>
                                <div className="text-xs text-muted-foreground font-mono">{task.routerIp}</div>
                              </div>
                            </div>
                            
                            <div className="flex items-center gap-6">
                              {(task.oldVersion || task.newVersion) && (
                                <div className="flex items-center gap-2 text-xs font-mono">
                                  <span className="text-muted-foreground">{task.oldVersion || "?"}</span>
                                  <ArrowRight className="w-3 h-3 text-muted-foreground" />
                                  <span className="text-primary">{task.newVersion || "?"}</span>
                                </div>
                              )}
                              <div className="w-28 flex justify-end">
                                {getTaskStatusBadge(task.status)}
                              </div>
                            </div>
                          </div>
                          
                          {(task.errorMessage || task.log) && (
                            <div className="px-4 py-3 border-t border-white/5 bg-black/40">
                              {task.errorMessage && (
                                <div className="text-xs text-destructive mb-2 flex items-start gap-1.5 bg-destructive/10 p-2 rounded">
                                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                  <span className="font-mono">{task.errorMessage}</span>
                                </div>
                              )}
                              {task.log && (
                                <details className="text-xs font-mono text-muted-foreground/70">
                                  <summary className="cursor-pointer hover:text-muted-foreground py-1">View deployment log</summary>
                                  <pre className="mt-2 p-2 bg-black/60 rounded border border-white/5 whitespace-pre-wrap">
                                    {task.log}
                                  </pre>
                                </details>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-8 text-center">
                <Rocket className="w-16 h-16 text-muted-foreground/20 mb-4" />
                <p className="text-lg font-medium text-foreground mb-1">Select an Upgrade Run</p>
                <p className="max-w-sm">Choose a run from the list to view per-device pipeline progress and logs.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {draft && user?.role === "admin" && (
        <CreateRunModal
          key={draft.key}
          initialIds={draft.ids}
          open={draft.open}
          request={request}
          onCancel={() => { settleRefusal(); closeDraft(draft.key); }}
          onSent={() => closeDraft(draft.key)}
          onClosed={() => notice.current?.focus()}
          isPageOpen={() => mounted.current}
        >
          {draft.open && problem}
        </CreateRunModal>
      )}
    </div>
  );
}

function CreateRunModal({ initialIds, open, request, onCancel, onSent, onClosed, isPageOpen, children }: {
  initialIds: number[];
  open: boolean;
  request: ReturnType<typeof useUpgradeRequest>;
  onCancel: () => void;
  onSent: () => void;
  onClosed: () => void;
  isPageOpen: () => boolean;
  children: React.ReactNode;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  // This window has sent its request, and the server has not refused it.
  const sent = useRef(false);

  const [name, setName] = useState("");
  const [routerIds, setRouterIds] = useState<number[]>(initialIds);
  const [groupIds, setGroupIds] = useState<number[]>([]);
  const [preBackup, setPreBackup] = useState(true);

  const { data: routers = [] } = useListRouters();
  const missingTargets = useMemo(() => {
    const available = new Set(routers.map(r => r.id));
    return routerIds.some(id => !available.has(id));
  }, [routers, routerIds]);

  const review=useAuth().user?.reviewUpgrades;
  const handleStart = async () => {
    // The window can still be clicked while it fades out, after an answer or Cancel.
    if (!open || sent.current || request.sending) return;
    if (routerIds.length === 0 && groupIds.length === 0) {
      toast({ title: "Select targets", description: "Choose at least one device or group to upgrade.", variant: "destructive" });
      return;
    }

    sent.current = true;
    // A reload or Back must not open this window again with the same devices.
    window.history.replaceState({ ...window.history.state, deviceTargets: undefined }, "");
    const runName = name.trim();
    const groups = queryClient.getQueryData<RouterGroup[]>(getListGroupsQueryKey()) ?? [];
    const result = await request.send(
      [
        ...(runName ? [`“${runName}”`] : []),
        ...routerIds.map((id) => routers.find((r) => r.id === id)?.name ?? `Device #${id}`),
        ...groupIds.map((id) => `${groups.find((g) => g.id === id)?.name ?? `#${id}`} (group)`),
      ],
      { name: runName || undefined, routerIds, groupIds, preBackup },
    );
    if (!result) return;
    if (result.status === "refused") {
      // Keep the targets. Reading both lists again marks the ones that are gone.
      sent.current = false;
      queryClient.invalidateQueries({ queryKey: getListRoutersQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListGroupsQueryKey() });
    } else {
      onSent();
      queryClient.invalidateQueries({ queryKey: getListUpgradeRunsQueryKey() });
    }
    if (result.status === "started") {
      request.dismiss();
      toast({ title: result.held ? "Submitted for approval. Open Approvals & compliance." : "Upgrade run started" });
    } else if (!isPageOpen()) {
      // The notice waits on the page, so tell an administrator who has moved on.
      toast({
        title: result.status === "refused" ? refusedTitle : unknownTitle,
        description: result.reason ?? "Open Upgrades before you start it again.",
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col" onCloseAutoFocus={onClosed}>
        <DialogHeader>
          <DialogTitle>Start Upgrade Run</DialogTitle>
          <DialogDescription>
            {review?'An independent administrator must approve before you can release this update.':'Review targets for an immediate RouterOS update.'} Devices may reboot during installation.
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 min-h-40 overflow-y-auto space-y-6 py-4 pr-1">
          <div className="space-y-2">
            <Label>Run Name (Optional)</Label>
            <Input 
              value={name} 
              onChange={(e) => setName(e.target.value)} 
              placeholder="e.g. Core Routers Q3 Update" 
            />
          </div>

          <div className="space-y-2">
            <Label>Target Devices</Label>
            <TargetSelector 
              selectedRouterIds={routerIds}
              selectedGroupIds={groupIds}
              onChange={(r, g) => { setRouterIds(r); setGroupIds(g); }}
            />
          </div>

          <div className="flex items-center justify-between p-4 bg-card/50 rounded-lg border border-white/5">
            <div className="space-y-0.5">
              <Label className="text-base flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary" /> Pre-Flight Backup
              </Label>
              <div className="text-sm text-muted-foreground">Snapshot configuration exports before attempting upgrade.</div>
            </div>
            <Switch checked={preBackup} onCheckedChange={setPreBackup} />
          </div>

          <div className="bg-amber-500/10 border border-amber-500/20 p-4 rounded-lg flex gap-3 text-amber-500/90 text-sm">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium mb-1">High-Stakes Operation</p>
              <p>Devices will lose connectivity during the reboot phase of the upgrade. Proceed with caution on production networks.</p>
            </div>
          </div>
        </div>
        {children}
        <DialogFooter className="pt-4">
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button onClick={handleStart} disabled={request.sending || missingTargets || (routerIds.length === 0 && groupIds.length === 0)}>
            {request.sending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {review?'Request approval':'Confirm & Start Upgrades'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
