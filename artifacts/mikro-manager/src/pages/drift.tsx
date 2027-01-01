import { useAuth } from "@/contexts/auth-context";
import { recordParam } from "@/components/fleet/device-actions";
import { useState, useMemo } from "react";
import {
  useListGoldenConfigs,
  type DriftResult,
  getGetGovernanceQueryKey,
  getGetExceptionDeadlinesQueryKey,
  useCheckGoldenConfig,
  useGetGoldenConfigResults,
  getListGoldenConfigsQueryKey,
  getGetGoldenConfigResultsQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { BaselineHistory } from "@/components/fleet/baseline-history";
import { BaselineEditor, type EditorSelection } from "@/components/fleet/baseline-editor";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  ShieldCheck,
  Plus,
  CheckCircle2,
  AlertTriangle,
  History,
  Archive,
  Search,
  Edit2,
  Loader2,
  GitCompare,
  RefreshCcw,
} from "lucide-react";
import { DiffViewer } from "@/components/fleet/diff-viewer";
import { formatDate } from "@/lib/utils";

export default function Drift() {
  const admin = useAuth().user?.role === "admin";
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const list = useListGoldenConfigs();
  const { data: configs = [], isLoading: isConfigsLoading } = list;

  const [selectedId, setSelectedId] = useState(() => recordParam("baseline"));

  const [editor, setEditor] = useState<EditorSelection>();
  const [history, setHistory] = useState<{ baselineId?: number }>();
  const [search, setSearch] = useState("");
  const matching = configs.filter((c) =>
    `${c.name} ${c.groupName}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const selectedConfig = useMemo(() => configs.find((c) => c.id === selectedId), [configs, selectedId]);

  // Results for selected
  const {
    data: results = [],
    isLoading: isResultsLoading,
    isError: resultsError,
  } = useGetGoldenConfigResults(selectedId || 0, {
    query: { enabled: !!selectedConfig, queryKey: getGetGoldenConfigResultsQueryKey(selectedId || 0) },
  });

  const checkMut = useCheckGoldenConfig();

  const handleCheck = async (id: number) => {
    try {
      const res = await checkMut.mutateAsync({ id });
      toast({
        title: "Check complete",
        description: `Checked ${res.checked} devices. ${res.drifted} drifted, ${res.skipped} skipped.`,
      });
      queryClient.invalidateQueries({ queryKey: getListGoldenConfigsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetGoldenConfigResultsQueryKey(id) });
    } catch (err: any) {
      toast({ title: "Check failed", description: err.message, variant: "destructive" });
    }
  };

  const saved = (id: number, retired: boolean) => {
    setEditor(undefined);
    setSearch("");
    if (!retired || selectedId === id) setSelectedId(retired ? null : id);
    toast({
      title: retired ? "Baseline retired" : "Baseline revision saved",
      description: retired ? "Results remain in revision history." : "Run a new check to see current drift.",
    });
    for (const queryKey of [
      getListGoldenConfigsQueryKey(),
      getGetGoldenConfigResultsQueryKey(id),
      getGetGovernanceQueryKey(),
      getGetExceptionDeadlinesQueryKey(),
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
  const [diffResult, setDiffResult] = useState<DriftResult | null>(null);

  return (
    <div className="flex flex-col lg:h-[calc(100vh-6rem)] -m-2 sm:-m-4 md:-m-6 lg:-m-8">
      {/* Header */}
      <div className="px-6 py-5 border-b border-border/50 bg-background/50 backdrop-blur-sm z-10 flex-none flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-3">
            <ShieldCheck className="w-6 h-6 text-primary" />
            Golden Config Drift
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Monitor compliance against baseline configurations per group.
          </p>
        </div>
        {admin && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setHistory({})}>
              <History className="w-4 h-4 mr-2" />
              Revision history
            </Button>
            <Button onClick={() => setEditor({})} className="gap-2">
              <Plus className="w-4 h-4" /> New Golden Config
            </Button>
          </div>
        )}
      </div>
      {list.isError && (
        <p role="alert" className="p-4">
          Current baselines unavailable.{" "}
          <Button variant="outline" onClick={() => list.refetch()}>
            Retry
          </Button>
        </p>
      )}

      {/* Main split */}
      <div className="flex flex-col lg:flex-row flex-1 min-h-0">
        {/* Left List */}
        <div className="w-full max-lg:max-h-72 lg:w-1/3 border-r border-border/50 flex flex-col bg-card/10">
          <div className="p-4 border-b border-border/50">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Search baselines"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search baselines..."
                className="pl-9 bg-background"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {isConfigsLoading ? (
              <div className="p-4 flex justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : matching.length === 0 ? (
              <div className="p-8 text-center text-muted-foreground text-sm">
                {configs.length ? "No matching baselines." : "No active baselines."}
              </div>
            ) : (
              <div className="p-2 space-y-1">
                {matching.map((c) => {
                  const isSelected = selectedId === c.id;
                  const isDrifted = c.driftedCount > 0;
                  return (
                    <div
                      key={c.id}
                      className={`relative w-full text-left p-3 rounded-lg border transition-all ${
                        isSelected
                          ? "bg-primary/10 border-primary/30"
                          : "bg-transparent border-transparent hover:bg-white/5 hover:border-white/10"
                      }`}
                    >
                      <div className="flex justify-between items-start mb-1">
                        <button
                          aria-pressed={isSelected}
                          onClick={() => setSelectedId(c.id)}
                          className="font-medium truncate pr-2 after:absolute after:inset-0"
                        >
                          {c.name}
                        </button>
                        {admin && (
                          <div className="relative flex items-center gap-1 shrink-0">
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Edit baseline"
                              aria-label={`Edit ${c.name}`}
                              className="w-9 h-9 rounded-md hover:bg-white/10"
                              onClick={() => setEditor({ baseline: c })}
                            >
                              <Edit2 className="w-3 h-3 text-muted-foreground" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Retire baseline"
                              aria-label={`Retire ${c.name}`}
                              className="w-9 h-9 rounded-md hover:bg-destructive/10"
                              onClick={() => setEditor({ baseline: c, retire: true })}
                            >
                              <Archive className="w-4 h-4 text-muted-foreground" />
                            </Button>
                          </div>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground mb-3 flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-muted border truncate">{c.groupName}</span>
                        <span className="shrink-0">Rev. {c.revision}</span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span className="text-muted-foreground">{c.routerCount} devices</span>
                          {c.routerCount > 0 &&
                            (isDrifted ? (
                              <span className="text-destructive flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" /> {c.driftedCount} drifted
                              </span>
                            ) : c.inSyncCount === c.routerCount ? (
                              <span className="text-emerald-400 [.light_&]:text-emerald-800 flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" /> In sync
                              </span>
                            ) : (
                              <span>Check needed</span>
                            ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Detail */}
        <div className="w-full min-w-0 lg:w-2/3 flex flex-col bg-background relative">
          {selectedConfig ? (
            <>
              <div className="p-6 flex-none border-b border-border/50 bg-card/20">
                <div className="flex flex-wrap gap-3 justify-between items-start">
                  <div className="min-w-0 break-words">
                    <h2 className="text-xl font-bold">
                      {selectedConfig.name} · Revision {selectedConfig.revision}
                    </h2>
                    <p className="text-sm text-muted-foreground mt-1">
                      Tracking group{" "}
                      <span className="font-mono text-foreground">{selectedConfig.groupName}</span> • Last
                      checked:{" "}
                      {selectedConfig.lastCheckedAt ? formatDate(selectedConfig.lastCheckedAt) : "Never"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {admin && (
                      <Button variant="outline" onClick={() => setHistory({ baselineId: selectedConfig.id })}>
                        View revisions
                      </Button>
                    )}
                    <Button
                      onClick={() => handleCheck(selectedConfig.id)}
                      disabled={checkMut.isPending}
                      className="gap-2"
                    >
                      {checkMut.isPending ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCcw className="w-4 h-4" />
                      )}
                      Check Now
                    </Button>
                  </div>
                </div>

                {/* Stats row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
                  <div className="bg-muted/40 border p-3 rounded-lg flex flex-col">
                    <span className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">
                      Devices
                    </span>
                    <span className="text-2xl font-light">{selectedConfig.routerCount}</span>
                  </div>
                  <div className="bg-muted/40 border p-3 rounded-lg flex flex-col">
                    <span className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">
                      In Sync
                    </span>
                    <span className="text-2xl font-light text-emerald-400 [.light_&]:text-emerald-800">
                      {selectedConfig.inSyncCount}
                    </span>
                  </div>
                  <div className="bg-muted/40 border p-3 rounded-lg flex flex-col">
                    <span className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">
                      Drifted
                    </span>
                    <span
                      className={`text-2xl font-light ${selectedConfig.driftedCount > 0 ? "text-destructive" : "text-muted-foreground"}`}
                    >
                      {selectedConfig.driftedCount}
                    </span>
                  </div>
                  <div className="bg-muted/40 border p-3 rounded-lg flex flex-col">
                    <span className="text-xs text-muted-foreground mb-1 uppercase tracking-wider">
                      Ignores
                    </span>
                    <span className="text-2xl font-light">{selectedConfig.ruleCount} rules</span>
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto">
                {resultsError ? (
                  <p role="alert" className="p-6">
                    Results unavailable. Refresh and try again.
                  </p>
                ) : isResultsLoading ? (
                  <div className="p-12 flex justify-center">
                    <Loader2 className="w-8 h-8 animate-spin text-primary" />
                  </div>
                ) : results.length === 0 ? (
                  <div className="p-12 text-center text-muted-foreground">
                    <ShieldCheck className="w-12 h-12 text-muted-foreground/30 mx-auto mb-4" />
                    <p>No results yet.</p>
                    <p className="text-sm mt-1">
                      Click "Check Now" to evaluate devices against the baseline.
                    </p>
                  </div>
                ) : (
                  <div className="p-6">
                    <div className="border border-border/50 rounded-lg overflow-x-auto bg-card/20">
                      <table className="w-full text-sm">
                        <thead className="text-xs uppercase text-muted-foreground bg-muted border-b border-border/50">
                          <tr>
                            <th className="px-4 py-3 text-left">Device</th>
                            <th className="px-4 py-3 text-left">Status</th>
                            <th className="px-4 py-3 text-left">Diff</th>
                            <th className="px-4 py-3 text-left">Last Checked</th>
                            <th className="px-4 py-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/50">
                          {results.map((r) => (
                            <tr key={r.id} className="hover:bg-white/[0.02]">
                              <td className="px-4 py-3">
                                <div className="font-medium">{r.routerName}</div>
                                <div className="text-[10px] font-mono text-muted-foreground">
                                  {r.routerIp}
                                </div>
                              </td>
                              <td className="px-4 py-3">
                                {r.baselineRevision !== selectedConfig.revision ? (
                                  <span className="text-sm text-muted-foreground">
                                    {r.inSync ? "Previously in sync" : "Previously drifted"}
                                  </span>
                                ) : r.inSync ? (
                                  <Badge
                                    variant="outline"
                                    className="whitespace-nowrap text-emerald-400 [.light_&]:text-emerald-800 border-emerald-500/30 bg-emerald-500/10"
                                  >
                                    In Sync
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="text-destructive border-destructive/30 bg-destructive/10"
                                  >
                                    Drifted
                                  </Badge>
                                )}
                                <div className="text-xs mt-1 whitespace-nowrap">
                                  {r.baselineRevision ? `Revision ${r.baselineRevision}` : "Revision unknown"}
                                </div>
                                {r.baselineRevision !== selectedConfig.revision && (
                                  <div className="text-xs">Not current · recheck</div>
                                )}
                                {r.backupId && (
                                  <div className="text-xs text-muted-foreground">Backup #{r.backupId}</div>
                                )}
                              </td>
                              <td className="px-4 py-3 font-mono text-xs">
                                {!r.inSync && (
                                  <div className="flex gap-2">
                                    <span className="text-emerald-400 [.light_&]:text-emerald-800">+{r.addedLines}</span>
                                    <span className="text-destructive">-{r.removedLines}</span>
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-muted-foreground text-xs">
                                {formatDate(r.checkedAt)}
                                {/* A server that does not send the field yet has not said that the start is missing. */}
                                {!r.inSync && r.driftStartedAt !== undefined && (
                                  <div className="mt-1 text-foreground">
                                    {r.driftStartedAt
                                      ? `Drift started ${formatDate(r.driftStartedAt)}`
                                      : "Drift start not recorded"}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right">
                                {!r.inSync && r.diff && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="gap-2 text-xs h-8"
                                    onClick={() => setDiffResult(r)}
                                  >
                                    <GitCompare className="w-3.5 h-3.5" /> View Diff
                                  </Button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {results.some((r) => !r.inSync && r.driftStartedAt !== undefined) && (
                      <p className="text-xs text-muted-foreground mt-3">
                        The start is the first check that found the current difference. It is set again when the
                        difference or the baseline changes.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-8 text-center">
              <ShieldCheck className="w-16 h-16 text-muted-foreground/20 mb-4" />
              <p className="text-lg font-medium text-foreground mb-1">Select a Golden Config</p>
              <p className="max-w-sm">
                Choose a baseline from the left to view compliance results, or create a new one.
              </p>
            </div>
          )}
        </div>
      </div>

      {admin && editor && (
        <BaselineEditor
          {...editor}
          saved={saved}
          close={() => {
            setEditor(undefined);
            void list.refetch();
          }}
        />
      )}
      {admin && history && <BaselineHistory {...history} close={() => setHistory(undefined)} />}

      <Dialog open={!!diffResult} onOpenChange={(o) => !o && setDiffResult(null)}>
        <DialogContent className="max-w-5xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Drift Diff: {diffResult?.routerName}</DialogTitle>
            <DialogDescription>
              {diffResult?.baselineRevision ? `Revision ${diffResult.baselineRevision}` : "Revision unknown"}{" "}
              · Minus (−) shows the baseline, plus (+) the device. Known sections, commands and setting names are shown; values are hidden.
            </DialogDescription>
          </DialogHeader>
          {diffResult?.diff && (
            <DiffViewer diff={diffResult.diff} className="min-h-0 max-h-[65dvh] bg-muted/40" />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
