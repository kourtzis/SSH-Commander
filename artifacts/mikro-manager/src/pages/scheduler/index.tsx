import {windowLabel} from "../jobs/rollout-settings";
import { useState, useMemo } from "react";
import { useListSchedules, useListJobs, getListJobsQueryKey, getListSchedulesQueryKey } from "@workspace/api-client-react";
import { useSchedulesMutations } from "@/hooks/use-mutations";
import { useConfirm } from "@/components/confirm-dialog";
import { useAuth } from "@/contexts/auth-context";
import { Link, useSearch } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Plus, Clock, Calendar, Repeat, Trash2, CalendarClock, CalendarDays, Pencil, List } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { FilterSortBar, ActiveSort, applySort } from "@/components/filter-sort-bar";
import ScheduleCalendarView from "./calendar";
import ScheduleHistoryButton, { LinkedOccurrence } from "./history";

// Persist the selected view across navigations within the session so the
// user lands on whichever view they were last using when they come back.
type SchedulerView = "list" | "calendar";
const VIEW_STORAGE_KEY = "scheduler.view";
function readInitialView(): SchedulerView {
  if (typeof window === "undefined") return "list";
  const v = window.localStorage.getItem(VIEW_STORAGE_KEY);
  return v === "calendar" ? "calendar" : "list";
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const NTH_LABELS = ["1st", "2nd", "3rd", "4th", "5th"];

function formatScheduleType(type: string, schedule: any) {
  if (type === "once") {
    return schedule.scheduledAt
      ? `Once at ${new Date(schedule.scheduledAt).toLocaleString()}`
      : "Once (no time set)";
  }
  if (type === "interval") {
    const mins = schedule.intervalMinutes ?? 0;
    if (mins >= 60) return `Every ${Math.floor(mins / 60)}h ${mins % 60 ? `${mins % 60}m` : ""}`;
    return `Every ${mins}m`;
  }
  if (type === "daily") {
    return `Daily at ${schedule.timeOfDay ?? "00:00"}`;
  }
  if (type === "weekly") {
    const days = (schedule.daysOfWeek ?? []).map((d: number) => DAY_NAMES[d]).join(", ");
    return `${days} at ${schedule.timeOfDay ?? "00:00"}`;
  }
  if (type === "monthly") {
    if (schedule.monthlyMode === "dayOfMonth") {
      const d = schedule.dayOfMonth ?? 1;
      const suffix = d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th";
      return `${d}${suffix} of each month at ${schedule.timeOfDay ?? "00:00"}`;
    }
    if (schedule.monthlyMode === "nthWeekday") {
      const nth = NTH_LABELS[(schedule.nthWeek ?? 1) - 1] ?? `${schedule.nthWeek}th`;
      const day = WEEKDAY_NAMES[schedule.nthWeekday ?? 0] ?? "day";
      return `${nth} ${day} of each month at ${schedule.timeOfDay ?? "00:00"}`;
    }
    return "Monthly";
  }
  return type;
}

function typeIcon(type: string) {
  if (type === "once") return <Clock className="w-4 h-4" />;
  if (type === "interval") return <Repeat className="w-4 h-4" />;
  if (type === "daily") return <CalendarClock className="w-4 h-4" />;
  if (type === "monthly") return <CalendarDays className="w-4 h-4" />;
  return <Calendar className="w-4 h-4" />;
}

export default function SchedulerList() {
  const params = new URLSearchParams(useSearch());
  if (params.has("history")) return <LinkedOccurrence params={params} />;
  return <ScheduleBrowser />;
}

function ScheduleBrowser() {
  const { user } = useAuth();
  const [view, setView] = useState<SchedulerView>(readInitialView);
  const { data: schedules = [], isLoading } = useListSchedules({
    query: { queryKey: getListSchedulesQueryKey(), enabled: view === "list" },
  });
  const { data: jobs = [] } = useListJobs({
    query: { queryKey: getListJobsQueryKey(), enabled: view === "list" },
  });
  const { updateSchedule, deleteSchedule } = useSchedulesMutations();
  const { toast } = useToast();
  const confirmDialog = useConfirm();

  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("");
  const [filterEnabled, setFilterEnabled] = useState("");
  const [sort, setSort] = useState<ActiveSort>({ key: "name", dir: "asc" });

  const switchView = (next: SchedulerView) => {
    setView(next);
    if (typeof window !== "undefined") window.localStorage.setItem(VIEW_STORAGE_KEY, next);
  };

  const jobMap = new Map(jobs.map((j) => [j.id, j]));

  const filteredSchedules = useMemo(() => {
    let result = schedules.filter(s => {
      const matchesSearch = !search ||
        s.name.toLowerCase().includes(search.toLowerCase());
      const matchesType = !filterType || s.type === filterType;
      const matchesEnabled = !filterEnabled ||
        (filterEnabled === "active" ? s.enabled : !s.enabled);
      return matchesSearch && matchesType && matchesEnabled;
    });
    return applySort(result, sort, {
      name: (s) => s.name,
      type: (s) => s.type,
      nextRun: (s) => s.nextRunAt ? new Date(s.nextRunAt) : new Date(0),
    });
  }, [schedules, search, filterType, filterEnabled, sort]);

  const handleToggle = async (id: number, enabled: boolean) => {
    try {
      await updateSchedule.mutateAsync({ id, data: { enabled } });
    } catch {
      toast({ title: "Failed to update schedule", variant: "destructive" });
    }
  };

  const handleDelete = async (id: number) => {
    const ok = await confirmDialog({ title: "Delete Schedule", description: "Delete this schedule and its recorded occurrence history? This cannot be undone.", confirmLabel: "Delete", variant: "destructive" });
    if (!ok) return;
    try {
      await deleteSchedule.mutateAsync({ id });
      toast({ title: "Schedule deleted" });
    } catch {
      toast({ title: "Failed to delete schedule", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Scheduler</h1>
          <p className="text-muted-foreground mt-1">
            {view === "calendar"
              ? "Projected schedule runs for the selected month."
              : "Manage scheduled and recurring jobs."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* List ↔ Calendar toggle. Single button that flips to the other
              view; the icon and label always describe the destination, not
              the current state, so the user can predict what clicking it
              will do. */}
          <Button
            variant="outline"
            className="gap-2"
            onClick={() => switchView(view === "list" ? "calendar" : "list")}
            data-testid="scheduler-view-toggle"
            aria-pressed={view === "calendar"}
          >
            {view === "list"
              ? (<><CalendarDays className="w-4 h-4" /> Calendar</>)
              : (<><List className="w-4 h-4" /> List</>)}
          </Button>
          {user?.role === "admin" && (
            <Button asChild variant="outline">
              <Link href="/scheduler/targets">Check saved targets</Link>
            </Button>
          )}
          <Link href="/scheduler/new">
            <Button className="gap-2">
              <Plus className="w-4 h-4" /> New Schedule
            </Button>
          </Link>
        </div>
      </div>

      {view === "calendar" ? (
        <ScheduleCalendarView />
      ) : (
        renderList()
      )}
    </div>
  );

  // ─── List view (extracted as a closure to keep the toggle/header simple)
  function renderList() {
    return (
      <>
      <FilterSortBar
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search schedules..."
        filters={[
          {
            key: "type",
            label: "Type",
            type: "select",
            options: [
              { value: "once", label: "Once" },
              { value: "interval", label: "Interval" },
              { value: "daily", label: "Daily" },
              { value: "weekly", label: "Weekly" },
              { value: "monthly", label: "Monthly" },
            ],
          },
          {
            key: "enabled",
            label: "Status",
            type: "select",
            options: [
              { value: "active", label: "Active" },
              { value: "paused", label: "Paused" },
            ],
          },
        ]}
        activeFilters={{ type: filterType, enabled: filterEnabled }}
        onFilterChange={(key, value) => {
          if (key === "type") setFilterType(value as string);
          if (key === "enabled") setFilterEnabled(value as string);
        }}
        sortOptions={[
          { key: "name", label: "Name" },
          { key: "type", label: "Type" },
          { key: "nextRun", label: "Next Run" },
        ]}
        activeSort={sort}
        onSortChange={setSort}
      />

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i} className="glass-panel">
              <CardContent className="py-4">
                <div className="flex items-center gap-4">
                  <Skeleton className="h-5 w-5 rounded" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="h-3 w-64" />
                  </div>
                  <Skeleton className="h-5 w-14 rounded-full" />
                  <Skeleton className="h-5 w-10 rounded-full" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filteredSchedules.length === 0 ? (
        <Card className="glass-panel">
          <CardContent className="py-16 text-center text-muted-foreground">
            <Clock className="w-12 h-12 mx-auto mb-4 opacity-40" />
            <p className="text-lg font-medium">No schedules found</p>
            <p className="text-sm mt-1">
              {search || filterType || filterEnabled
                ? "Try adjusting your filters."
                : "Create a batch job and schedule it, or create a schedule directly."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredSchedules.map((s) => {
            const job = jobMap.get(s.jobId);
            return (
              <Card key={s.id} className="glass-panel">
                <CardContent className="py-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0 flex-1 basis-64">
                      <div className="text-primary">{typeIcon(s.type)}</div>
                      <div className="min-w-0">
                        <div className="font-medium truncate">{s.name}</div>
                        <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-2 mt-0.5">
                          <span>{formatScheduleType(s.type, s)}</span>
                          <span className="text-white/20">|</span>
                          <span>Job: {job?.name ?? `#${s.jobId}`}</span>
                          {s.runCount > 0 && (
                            <>
                              <span className="text-white/20">|</span>
                              <span>Runs: {s.runCount}</span>
                            </>
                          )}
                        </div>
                        {job?.rollout&&<p className="text-sm mt-1">{windowLabel(job.rollout.settings.window)}</p>}
                        {s.lastOutcome&&<p className="text-sm mt-1">{s.lastOutcome}</p>}
                        {s.nextRunAt && (
                          <div className="text-xs text-primary/70 mt-0.5">
                            Next: {new Date(s.nextRunAt).toLocaleString()}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <ScheduleHistoryButton id={s.id} name={s.name} />
                      <Badge variant={s.enabled ? "default" : "secondary"}>
                        {s.enabled ? "Active" : "Paused"}
                      </Badge>
                      <Switch
                        aria-label={`Enable ${s.name}`}
                        checked={s.enabled}
                        onCheckedChange={(val) => handleToggle(s.id, val)}
                      />
                      <Link href={`/scheduler/new?edit=${s.id}`}>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="text-muted-foreground hover:text-primary"
                          title="Edit schedule"
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                      </Link>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="text-destructive/60 hover:text-destructive"
                        aria-label={`Delete ${s.name}`}
                        onClick={() => handleDelete(s.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      </>
    );
  }
}
