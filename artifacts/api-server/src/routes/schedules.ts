import { Router, type IRouter, type Request } from "express";
import rateLimit from "express-rate-limit";
import { GetScheduleCalendarQueryParams, GetScheduleCalendarResponse, type MaintenanceWindow } from "@workspace/api-zod";
import { nameSearch, scheduleCalendar } from "../lib/schedule-calendar.js";
import { GetScheduleHistoryParams, GetScheduleHistoryQueryParams, GetScheduleHistoryResponse } from "@workspace/api-zod";
import { scheduleHistory } from "../lib/schedule-history.js";
import { childLogger } from "../lib/logger.js";
import { logAudit } from "../lib/audit.js";
import { db, schedulesTable, batchJobsTable } from "@workspace/db";
import { eq, sql, and, gt, lt } from "drizzle-orm";
import { requireAuth, requireAdminAuth, getCurrentUser } from "../lib/auth.js";
import { parsePagination } from "../lib/pagination.js";

const router: IRouter = Router();

// 1.14.0 IDOR fix: schedules are scoped per-user just like jobs. Operators
// only see/modify their own; admins see everything. Throws 403 if the
// caller is logged in but doesn't own the schedule (and isn't admin),
// 404 if the schedule doesn't exist at all.
async function requireScheduleAccess(req: Request, scheduleId: number) {
  requireAuth(req);
  const user = await getCurrentUser(req);
  if (!user) { const e: any = new Error("Unauthorized"); e.status = 401; throw e; }
  const [schedule] = await db
    .select()
    .from(schedulesTable)
    .where(eq(schedulesTable.id, scheduleId))
    .limit(1);
  if (!schedule) {
    const e: any = new Error("Schedule not found");
    e.status = 404;
    throw e;
  }
  if (user.role !== "admin" && schedule.createdBy !== user.id) {
    const e: any = new Error("Forbidden");
    e.status = 403;
    throw e;
  }
  return { user, schedule };
}

router.get("/schedules", async (req, res) => {
  requireAuth(req);
  const user = await getCurrentUser(req);
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  // 1.14.0 IDOR fix: operators only see their own schedules. Admins see all.
  const isAdmin = user.role === "admin";
  const where = isAdmin ? undefined : eq(schedulesTable.createdBy, user.id);
  const page = parsePagination(req);
  if (page) {
    const [items, totalRow] = await Promise.all([
      db.select().from(schedulesTable).where(where as any).orderBy(schedulesTable.createdAt).limit(page.limit).offset(page.offset),
      db.select({ n: sql<number>`count(*)::int` }).from(schedulesTable).where(where as any),
    ]);
    res.json({ items, total: totalRow[0]?.n ?? 0, limit: page.limit, offset: page.offset });
    return;
  }
  const schedules = await db.select().from(schedulesTable).where(where as any).orderBy(schedulesTable.createdAt);
  res.json(schedules);
});

router.get("/schedules/:id", async (req, res, next) => {
  if(req.params.id==="calendar"){next();return;}
  const id = parseInt(req.params.id);
  const { schedule } = await requireScheduleAccess(req, id);
  res.json(schedule);
});

function computeNextWeeklyRun(daysOfWeek: number[], timeOfDay: string): Date {
  const [hours, minutes] = timeOfDay.split(":").map(Number);
  const now = new Date();
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(now);
    candidate.setDate(candidate.getDate() + offset);
    candidate.setHours(hours, minutes, 0, 0);
    if (candidate > now && daysOfWeek.includes(candidate.getDay())) {
      return candidate;
    }
  }
  const fallback = new Date(now);
  fallback.setDate(fallback.getDate() + 7);
  fallback.setHours(hours, minutes, 0, 0);
  return fallback;
}

function computeNextDailyRun(timeOfDay: string): Date {
  const [hours, minutes] = timeOfDay.split(":").map(Number);
  const now = new Date();
  const today = new Date(now);
  today.setHours(hours, minutes, 0, 0);
  if (today > now) return today;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(hours, minutes, 0, 0);
  return tomorrow;
}

function computeNextMonthlyRun(
  monthlyMode: string,
  dayOfMonth?: number | null,
  nthWeek?: number | null,
  nthWeekday?: number | null,
  timeOfDay?: string | null,
): Date {
  const [hours, minutes] = (timeOfDay ?? "00:00").split(":").map(Number);
  const now = new Date();

  if (monthlyMode === "dayOfMonth" && dayOfMonth) {
    for (let monthOffset = 0; monthOffset <= 12; monthOffset++) {
      const candidate = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
      const lastDay = new Date(candidate.getFullYear(), candidate.getMonth() + 1, 0).getDate();
      const day = Math.min(dayOfMonth, lastDay);
      candidate.setDate(day);
      candidate.setHours(hours, minutes, 0, 0);
      if (candidate > now) return candidate;
    }
  }

  if (monthlyMode === "nthWeekday" && nthWeek && nthWeekday !== null && nthWeekday !== undefined) {
    for (let monthOffset = 0; monthOffset <= 12; monthOffset++) {
      const candidate = getNthWeekdayOfMonth(
        now.getFullYear(),
        now.getMonth() + monthOffset,
        nthWeek,
        nthWeekday,
      );
      if (candidate) {
        candidate.setHours(hours, minutes, 0, 0);
        if (candidate > now) return candidate;
      }
    }
  }

  const fallback = new Date(now);
  fallback.setMonth(fallback.getMonth() + 1);
  fallback.setHours(hours, minutes, 0, 0);
  return fallback;
}

function getNthWeekdayOfMonth(year: number, month: number, nth: number, weekday: number): Date | null {
  const firstDay = new Date(year, month, 1);
  let firstOccurrence = firstDay.getDate() + ((weekday - firstDay.getDay() + 7) % 7);
  const target = firstOccurrence + (nth - 1) * 7;
  const lastDay = new Date(year, month + 1, 0).getDate();
  if (target > lastDay) return null;
  return new Date(year, month, target);
}

router.post("/schedules", async (req, res) => {
  const user = await requireAdminAuth(req);
  const { name, jobId, type, scheduledAt, intervalMinutes, daysOfWeek, timeOfDay, dayOfMonth, monthlyMode, nthWeek, nthWeekday } = req.body;

  if (!name || !jobId || !type) {
    res.status(400).json({ error: "name, jobId, and type are required" });
    return;
  }

  const [job] = await db.select().from(batchJobsTable).where(eq(batchJobsTable.id, jobId)).limit(1);
  if (!job) {
    res.status(404).json({ error: "Job not found" });
    return;
  }

  if (job.rollout || job.status !== "scheduled") {
    res.status(400).json({ error: "Only jobs saved with 'Schedule' mode can be used as templates" });
    return;
  }

  let nextRunAt: Date | null = null;

  if (type === "once") {
    if (!scheduledAt) {
      res.status(400).json({ error: "scheduledAt is required for one-time schedules" });
      return;
    }
    nextRunAt = new Date(scheduledAt);
  } else if (type === "interval") {
    if (!intervalMinutes || intervalMinutes < 1) {
      res.status(400).json({ error: "intervalMinutes must be at least 1" });
      return;
    }
    nextRunAt = new Date(Date.now() + intervalMinutes * 60 * 1000);
  } else if (type === "daily") {
    if (!timeOfDay) {
      res.status(400).json({ error: "timeOfDay is required for daily schedules" });
      return;
    }
    nextRunAt = computeNextDailyRun(timeOfDay);
  } else if (type === "weekly") {
    if (!daysOfWeek || !Array.isArray(daysOfWeek) || daysOfWeek.length === 0 || !timeOfDay) {
      res.status(400).json({ error: "daysOfWeek and timeOfDay are required for weekly schedules" });
      return;
    }
    nextRunAt = computeNextWeeklyRun(daysOfWeek, timeOfDay);
  } else if (type === "monthly") {
    if (!monthlyMode || !timeOfDay) {
      res.status(400).json({ error: "monthlyMode and timeOfDay are required for monthly schedules" });
      return;
    }
    if (monthlyMode === "dayOfMonth" && !dayOfMonth) {
      res.status(400).json({ error: "dayOfMonth is required for day-of-month mode" });
      return;
    }
    if (monthlyMode === "nthWeekday" && (nthWeek == null || nthWeekday == null)) {
      res.status(400).json({ error: "nthWeek and nthWeekday are required for nth-weekday mode" });
      return;
    }
    nextRunAt = computeNextMonthlyRun(monthlyMode, dayOfMonth, nthWeek, nthWeekday, timeOfDay);
  }

  const [schedule] = await db.insert(schedulesTable).values({
    name,
    jobId,
    type,
    scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
    intervalMinutes: intervalMinutes || null,
    daysOfWeek: daysOfWeek || null,
    timeOfDay: timeOfDay || null,
    dayOfMonth: dayOfMonth || null,
    monthlyMode: monthlyMode || null,
    nthWeek: nthWeek ?? null,
    nthWeekday: nthWeekday ?? null,
    nextRunAt,
    enabled: true,
    runCount: 0,
    createdBy: user.id,
  }).returning();

  void logAudit(req, "schedule.create", { resourceType: "schedule", resourceId: schedule.id, resourceName: name });
  res.status(201).json(schedule);
});

router.put("/schedules/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  // 1.14.0: ownership-checked. Admin overrides via the requireScheduleAccess helper.
  const { user } = await requireScheduleAccess(req, id);
  const {
    name,
    enabled,
    jobId,
    type,
    scheduledAt,
    intervalMinutes,
    daysOfWeek,
    timeOfDay,
    dayOfMonth,
    monthlyMode,
    nthWeek,
    nthWeekday,
  } = req.body ?? {};

  // Load existing so we can validate and recompute nextRunAt with merged fields
  const [existing] = await db
    .select()
    .from(schedulesTable)
    .where(eq(schedulesTable.id, id))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Schedule not found" });
    return;
  }

  if(jobId!==undefined && jobId!==existing.jobId){
    const [snapshot]=await db.select({rollout:batchJobsTable.rollout}).from(batchJobsTable).where(eq(batchJobsTable.id,existing.jobId));
    if(user.role!=="admin" || snapshot?.rollout){res.status(409).json({error:"Create a new rollout schedule to change the job"});return;}
  }
  // If a new job is provided, ensure it exists and is a scheduled-template job
  if (jobId !== undefined && jobId !== existing.jobId) {
    const [job] = await db.select().from(batchJobsTable).where(eq(batchJobsTable.id, jobId)).limit(1);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    if (job.rollout || job.status !== "scheduled") {
      res.status(400).json({ error: "Only jobs saved with 'Schedule' mode can be used as templates" });
      return;
    }
  }

  const updates: Record<string, any> = {};
  if (name !== undefined) updates.name = name;
  if (enabled !== undefined) updates.enabled = enabled;
  if (jobId !== undefined) updates.jobId = jobId;

  // Merged values used for nextRunAt recomputation
  const mergedType = type ?? existing.type;
  const mergedTimeOfDay = timeOfDay ?? existing.timeOfDay;
  const mergedInterval = intervalMinutes ?? existing.intervalMinutes;
  const mergedDays = daysOfWeek ?? existing.daysOfWeek;
  const mergedDayOfMonth = dayOfMonth ?? existing.dayOfMonth;
  const mergedMonthlyMode = monthlyMode ?? existing.monthlyMode;
  const mergedNthWeek = nthWeek ?? existing.nthWeek;
  const mergedNthWeekday = nthWeekday ?? existing.nthWeekday;
  const mergedScheduledAt = scheduledAt !== undefined ? scheduledAt : existing.scheduledAt;

  // Whether timing-related fields changed (need to recompute nextRunAt)
  const timingChanged =
    type !== undefined ||
    scheduledAt !== undefined ||
    intervalMinutes !== undefined ||
    daysOfWeek !== undefined ||
    timeOfDay !== undefined ||
    dayOfMonth !== undefined ||
    monthlyMode !== undefined ||
    nthWeek !== undefined ||
    nthWeekday !== undefined;

  if (type !== undefined) updates.type = type;
  if (scheduledAt !== undefined) updates.scheduledAt = scheduledAt ? new Date(scheduledAt) : null;
  if (intervalMinutes !== undefined) updates.intervalMinutes = intervalMinutes;
  if (daysOfWeek !== undefined) updates.daysOfWeek = daysOfWeek;
  if (timeOfDay !== undefined) updates.timeOfDay = timeOfDay;
  if (dayOfMonth !== undefined) updates.dayOfMonth = dayOfMonth;
  if (monthlyMode !== undefined) updates.monthlyMode = monthlyMode;
  if (nthWeek !== undefined) updates.nthWeek = nthWeek;
  if (nthWeekday !== undefined) updates.nthWeekday = nthWeekday;

  if (timingChanged) {
    // Validate per-type required fields and recompute nextRunAt
    let nextRunAt: Date | null = null;
    if (mergedType === "once") {
      if (!mergedScheduledAt) {
        res.status(400).json({ error: "scheduledAt is required for one-time schedules" });
        return;
      }
      nextRunAt = new Date(mergedScheduledAt);
    } else if (mergedType === "interval") {
      if (!mergedInterval || mergedInterval < 1) {
        res.status(400).json({ error: "intervalMinutes must be at least 1" });
        return;
      }
      nextRunAt = new Date(Date.now() + mergedInterval * 60 * 1000);
    } else if (mergedType === "daily") {
      if (!mergedTimeOfDay) {
        res.status(400).json({ error: "timeOfDay is required for daily schedules" });
        return;
      }
      nextRunAt = computeNextDailyRun(mergedTimeOfDay);
    } else if (mergedType === "weekly") {
      if (!mergedDays || !Array.isArray(mergedDays) || mergedDays.length === 0 || !mergedTimeOfDay) {
        res.status(400).json({ error: "daysOfWeek and timeOfDay are required for weekly schedules" });
        return;
      }
      nextRunAt = computeNextWeeklyRun(mergedDays, mergedTimeOfDay);
    } else if (mergedType === "monthly") {
      if (!mergedMonthlyMode || !mergedTimeOfDay) {
        res.status(400).json({ error: "monthlyMode and timeOfDay are required for monthly schedules" });
        return;
      }
      if (mergedMonthlyMode === "dayOfMonth" && !mergedDayOfMonth) {
        res.status(400).json({ error: "dayOfMonth is required for day-of-month mode" });
        return;
      }
      if (mergedMonthlyMode === "nthWeekday" && (mergedNthWeek == null || mergedNthWeekday == null)) {
        res.status(400).json({ error: "nthWeek and nthWeekday are required for nth-weekday mode" });
        return;
      }
      nextRunAt = computeNextMonthlyRun(
        mergedMonthlyMode,
        mergedDayOfMonth,
        mergedNthWeek,
        mergedNthWeekday,
        mergedTimeOfDay,
      );
    }
    updates.nextRunAt = nextRunAt;
  }

  // Resuming may leave the old due cursor in place. It is still processed
  // normally, but the time spent paused is not evidence of missed starts.
  if (timingChanged || enabled !== undefined) {
    updates.recordingSince = timingChanged
      ? new Date()
      : sql`case when ${schedulesTable.enabled} is distinct from ${enabled}::boolean
                then ${new Date().toISOString()}::timestamptz else ${schedulesTable.recordingSince} end`;
  }
  const [updated] = await db.update(schedulesTable).set(updates).where(eq(schedulesTable.id, id)).returning();
  void logAudit(req, "schedule.update", { resourceType: "schedule", resourceId: id, resourceName: updated.name });
  res.json(updated);
});

router.delete("/schedules/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid schedule id" }); return; }
  // 1.14.0: ownership-checked. Admin overrides via the requireScheduleAccess helper.
  await requireScheduleAccess(req, id);
  await db.delete(schedulesTable).where(eq(schedulesTable.id, id));
  void logAudit(req, "schedule.delete", { resourceType: "schedule", resourceId: id });
  res.json({ message: "Schedule deleted" });
});

// Scope both sides of the join before computing any count. Do not load job
// scripts, task results or the rest of the rollout snapshot for a calendar.
const calendarLog = childLogger("schedule-calendar");
const calendarLimit = rateLimit({
  windowMs: 60_000, limit: 120,
  keyGenerator: async req => String((await getCurrentUser(req))?.id ?? "guest"),
  message: { error: "Wait a minute and try loading the calendar again." },
});
const historyLog = childLogger("schedule-history");
const historyLimit = rateLimit({
  windowMs: 60_000, limit: 90,
  keyGenerator: async req => String((await getCurrentUser(req))?.id ?? "guest"),
  message: { error: "Wait a minute before refreshing schedule history." },
});
router.get("/schedules/:id/history", historyLimit, async (req, res) => {
  requireAuth(req);
  res.set("Cache-Control", "private, no-store");
  const user = await getCurrentUser(req);
  if (!user) { res.status(401).json({error:"Unauthorized"}); return; }
  const valid = Object.values(req.query).every(v => typeof v === "string");
  const route = typeof req.params.id === "string" && /^[1-9]\d{0,9}$/.test(req.params.id) && GetScheduleHistoryParams.safeParse(req.params);
  const parsed = valid && GetScheduleHistoryQueryParams.strict().safeParse(req.query);
  if (!route || !route.success || !parsed || !parsed.success ||
      (req.query.page !== undefined && !/^[1-9]\d{0,9}$/.test(String(req.query.page)))) {
    res.status(400).json({error:"Invalid schedule or history filters."}); return;
  }
  const {from, to, zone = "UTC"} = parsed.data;
  let day: Intl.DateTimeFormat;
  try {
    if ((from && to && from > to) || !/^[A-Za-z][\w.+/-]*$/.test(zone)) throw Error();
    for (const d of [from,to]) {
      if (d && (d.startsWith("0000") || new Date(d).toISOString().slice(0,10) !== d)) throw Error();
    }
    day = new Intl.DateTimeFormat("sv-SE", {timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"});
  } catch {
    res.status(400).json({error:"Check the planned dates and display zone."}); return;
  }
  try {
    const data = await scheduleHistory(user,route.data.id,parsed.data,day);
    if (!data) { res.status(404).json({error:"Schedule unavailable."}); return; }
    res.json(GetScheduleHistoryResponse.parse(data));
  } catch (error) {
    historyLog.warn({scheduleId:route.data.id, errorType:error instanceof Error ? error.name : "Unknown"}, "History read failed");
    res.status(503).json({error:"Schedule history is unavailable. Try again."});
  }
});
const validCalendar = GetScheduleCalendarQueryParams.strict().refine(({ year, month, day, page, zone, q, time }) => {
  // A time chooses its own page.
  if (time && (!day || page)) return false;
  if (q && /\p{Cc}/u.test(q)) return false;
  if ((page && !day) || (day && day > new Date(Date.UTC(year, month, 0)).getUTCDate())) return false;
  if (zone === undefined) return true;
  if (!/^[a-zA-Z][\w.+/-]*$/.test(zone)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; }
  catch { return false; }
});
router.get("/schedules/calendar", calendarLimit, async (req, res) => {
  requireAuth(req);
  res.set("Cache-Control", "private, no-store");
  const actor = await getCurrentUser(req);
  if (!actor) { res.status(401).json({ error: "Unauthorized" }); return; }
  // Reject repeated fields, fractions and non-decimal inputs before coercion.
  const valid = Object.entries(req.query).every(([key,value]) =>
    typeof value === "string" && (["zone", "q", "time"].includes(key) || /^\d{1,10}$/.test(value)));
  const parsed = valid && validCalendar.safeParse(req.query);
  if (!parsed || !parsed.success) {
    res.status(400).json({error:"Choose a valid calendar month, time zone, day, page, search and time."});
    return;
  }
  const s = schedulesTable, j = batchJobsTable;
  const owner = actor.role === "admin" ? undefined : and(eq(s.createdBy, actor.id), eq(j.createdBy, actor.id));
  try {
    const projection = scheduleCalendar(parsed.data);
    const matches = nameSearch(parsed.data.q);
    // Use one consistent snapshot for all batches. A timeout fails the
    // request instead of silently returning an incomplete month.
    await db.transaction(async tx => {
      await tx.execute(sql`set local statement_timeout = '4s'`);
      let last = 0;
      const deadline = Date.now() + 8000;
      for (;;) {
        const rows = await tx.select({
          schedule: s, jobName:j.name,
          window:sql<MaintenanceWindow|null>`${j.rollout}->'settings'->'window'`,
        }).from(s).innerJoin(j,eq(j.id,s.jobId))
          .where(and(owner,eq(s.enabled,true),gt(s.id,last),lt(s.nextRunAt,new Date(projection.end))))
          .orderBy(s.id).limit(500);
        for (const {schedule, jobName, window} of rows) {
          if (Date.now() > deadline || req.destroyed && !req.complete) throw Error("Calendar read stopped");
          last = schedule.id;
          // Only authorized rows get here. Counts, pages and entries all
          // come from what is added, so they always agree.
          if (matches(schedule.name, jobName)) projection.add({...schedule, jobName, window});
        }
        if (rows.length < 500) break;
      }
    }, { isolationLevel:"repeatable read", accessMode:"read only" });
    res.json(GetScheduleCalendarResponse.parse(projection.result()));
  } catch {
    calendarLog.warn("Schedule projection unavailable");
    res.status(503).json({error:"Could not load the complete calendar. Try again."});
  }
});

export default router;
export { computeNextWeeklyRun, computeNextDailyRun, computeNextMonthlyRun };
