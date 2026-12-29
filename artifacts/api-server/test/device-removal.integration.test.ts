import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";

// No app server, scheduler, connection probes or production database. Exercise
// the actual HTTP guards, PostgreSQL foreign keys and reservation transactions.
it.skipIf(!process.env.REMOVAL_TEST_DB)(
  "reviews and atomically removes only the confirmed idle inventory",
  async () => {
    const url = new URL(process.env.REMOVAL_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/removal_test" ||
      !/^\/tmp\/removal\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Use a disposable socket-only removal_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable,
      routersTable,
      workQueue,
      batchJobsTable,
      schedulesTable,
      changes,
      routerGroupsTable,
      groupRoutersTable,
      groupSubgroupsTable,
      auditLogTable,
    } = await import("@workspace/db");
    const { reserveTerminal, releaseTerminal } = await import("../src/lib/operations/claims.js");
    const { mutex } = await import("../src/lib/operations/queue.js");
    const [admin, op, other] = await db
      .insert(usersTable)
      .values([
        { username: "admin-fixture", role: "admin", passwordHash: "unused" },
        { username: "operator-fixture", role: "operator", passwordHash: "unused" },
        { username: "second-fixture", role: "admin", passwordHash: "unused" },
      ])
      .returning();
    const [a, b, c, d] = await db
      .insert(routersTable)
      .values(
        ["Edge", "Branch", "Spare", "West"].map((name, i) => ({
          name,
          model: name,
          sshUsername: "fixture",
          ipAddress: `192.0.2.${i + 1}`,
          sshPassword: "private-password",
        })),
      )
      .returning();
    const [group, parent, smart] = await db
      .insert(routerGroupsTable)
      .values([
        { name: "Leaf" },
        { name: "Parent" },
        { name: "Dynamic", smartRules: { match: "all", rules: [{ field: "model", value: "Edge" }] } },
      ])
      .returning();
    await db.insert(groupRoutersTable).values({ routerId: a.id, groupId: group.id });
    await db.insert(groupSubgroupsTable).values({ parentGroupId: parent.id, childGroupId: group.id });
    const [direct, nested] = await db
      .insert(batchJobsTable)
      .values([
        {
          name: "Saved target",
          scriptCode: "private-command",
          targetRouterIds: [a.id],
          createdBy: admin.id,
          status: "scheduled",
        },
        {
          name: "Dynamic target",
          scriptCode: "private-command",
          targetGroupIds: [parent.id, smart.id],
          createdBy: admin.id,
          status: "scheduled",
        },
      ])
      .returning();
    await db.insert(schedulesTable).values(
      [direct, nested].map((job) => ({
        jobId: job.id,
        name: `Schedule ${job.id}`,
        type: "daily" as const,
        createdBy: admin.id,
      })),
    );
    const [change] = await db
      .insert(changes)
      .values({
        owner: admin.id,
        bookId: 1,
        state: "completed",
        requestKey: "fixture",
        history: [],
        snapshots: [],
        plan: { preview: { devices: [{ id: a.id, after: "private-command" }] } },
      })
      .returning();
    await db.execute(
      sql`insert into health_monitors(router_id,enabled,interval_minutes) values(${a.id},true,15)`,
    );
    await db.execute(sql`insert into health_samples(router_id,status) values(${a.id},'ok')`);
    await db.execute(sql`insert into device_reachability(router_id,day) values(${a.id},current_date)`);
    await db.execute(sql`insert into device_outages(router_id,started_at) values(${a.id},now())`);
    await db.execute(sql`insert into device_links(a,b,label) values(${a.id},${b.id},'Fiber')`);
    await db.execute(sql`insert into device_sites(router_id,name) values(${a.id},'Site')`);
    await db.execute(sql`insert into config_backups(router_id,router_name,router_ip,content)
    values(${a.id},'Edge','192.0.2.1','private-config')`);
    await db.execute(sql`insert into job_tasks(job_id,router_id,router_name,router_ip,status,output)
    values(${direct.id},${a.id},'Edge','192.0.2.1','success','private-output')`);
    let who = op.id;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).session = { userId: who };
      next();
    });
    app.use((await import("../src/routes/routers.js")).default);
    app.use(((e: any, _req, res, _next) =>
      res.status(e.status ?? 500).json({ error: "Denied" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const api = async (path: string, body?: object, method = "POST") => {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/routers/${path}`,
        { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      );
      const data = (await response.json()) as any;
      expect(JSON.stringify(data)).not.toMatch(/private-|sshPassword|sshUsername|digest|endpoint/);
      return { status: response.status, ...data };
    };
    const preview = (routerIds: number[]) => api("delete-preview", { routerIds });
    const commit = (routerIds: number[], revision: string) => api("delete-confirm", { routerIds, revision });
    const count = async () => (await db.select({ id: routersTable.id }).from(routersTable)).length;
    try {
      expect((await preview([a.id])).status).toBe(403);
      who = admin.id;
      for (const ids of [[], [a.id, a.id], [1.25], Array.from({ length: 51 }, (_, i) => 1 + i)])
        expect((await preview(ids)).status).toBe(400);
      expect((await api(String(a.id), undefined, "DELETE")).status).toBe(400);
      const single = await preview([a.id]);
      expect(single.status).toBe(200);
      const device = single.devices[0];
      expect(device.status).toBe("ready");
      const related = JSON.stringify(device.effects);
      for (const value of [
        "Leaf",
        "Parent",
        "Dynamic",
        "Saved target",
        "Schedule",
        "Health samples",
        "Outage periods",
        "Daily reachability",
        "Health monitor",
        "Fiber",
        "Site",
        "Configuration backup",
        "Job task",
        "Change records",
      ])
        expect(related).toContain(value);
      expect(device.effects.filter((item: any) => item.effect === "removed")).toHaveLength(7);
      // A preview/cancel, a stale actor or a demotion cannot delete or audit.
      expect(await count()).toBe(4);
      who = other.id;
      expect((await commit([a.id], single.revision)).status).toBe(409);
      // A pinned approval also reserves a target before any queue ticket exists.
      await db.execute(sql`insert into change_reviews(requester,kind,scope,digest,state,expires_at)
        values(${other.id},'upgrade',${JSON.stringify({ ids: [d.id] })}::jsonb,'fixture','pending',now()+interval '1 hour')`);
      const reserved = await preview([d.id]);
      expect(reserved.devices[0].status).toBe("blocked");
      expect((await api(String(d.id), { revision: reserved.revision }, "DELETE")).status).toBe(409);
      await db.execute(sql`update change_reviews set state='withdrawn' where requester=${other.id}`);
      // Fail the final audit insert after the DELETE. The inventory entry
      // and all its FK children must be restored by the same transaction.
      const rollback = await preview([a.id]);
      await db.execute(
        sql`alter table audit_log add constraint test_audit_failure check (action <> 'router.delete')`,
      );
      expect((await commit([a.id], rollback.revision)).status).toBe(503);
      await db.execute(sql`alter table audit_log drop constraint test_audit_failure`);
      expect((await preview([a.id])).revision).toBe(rollback.revision);
      who = admin.id;
      await db.update(usersTable).set({ role: "operator" }).where(eq(usersTable.id, admin.id));
      expect((await commit([a.id], single.revision)).status).toBe(403);
      await db.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, admin.id));
      expect((await commit([b.id], single.revision)).status).toBe(409);
      expect((await preview([a.id, 9999])).devices[1].status).toBe("missing");
      await db.update(schedulesTable).set({ enabled: false }).where(eq(schedulesTable.jobId, direct.id));
      expect((await commit([a.id], single.revision)).status).toBe(409);
      const pair = await preview([a.id, b.id]);
      await db.update(routersTable).set({ name: "Changed" }).where(eq(routersTable.id, b.id));
      expect((await commit([a.id, b.id], pair.revision)).status).toBe(409);
      await db.update(changes).set({ state: "scheduled" }).where(eq(changes.id, change.id));
      expect((await preview([a.id])).devices[0].status).toBe("blocked");
      await db.update(changes).set({ state: "completed" }).where(eq(changes.id, change.id));
      const [ticket] = await db
        .insert(workQueue)
        .values({
          kind: "backup",
          routerId: b.id,
          runKey: "fixture",
          endpoint: "private-endpoint",
          state: "interrupted",
        })
        .returning();
      for (const state of ["interrupted", "queued", "blocked", "delayed"]) {
        await db.update(workQueue).set({ state }).where(eq(workQueue.id, ticket.id));
        const mixed = await preview([a.id, b.id]);
        expect(mixed.devices.map((r: any) => r.status)).toEqual(["ready", "blocked"]);
        expect((await commit([a.id, b.id], mixed.revision)).results.map((r: any) => r.status)).toEqual([
          "not_deleted",
          "blocked",
        ]);
      }
      await db.update(workQueue).set({ state: "completed" }).where(eq(workQueue.id, ticket.id));
      const idle = await preview([a.id, b.id]);
      const terminal = await reserveTerminal(a, admin.id);
      expect(terminal).toBeTruthy();
      const blocked = await commit([a.id, b.id], idle.revision);
      expect(blocked.status).toBe(409);
      expect(blocked.results).toEqual([
        { id: a.id, status: "blocked" },
        { id: b.id, status: "not_deleted" },
      ]);
      await releaseTerminal(terminal!.id);
      expect(await count()).toBe(4);
      expect(await db.select().from(auditLogTable)).toHaveLength(0);
      const beforeSettings = await preview([a.id, b.id]);
      await db.execute(
        sql`update health_monitors set interval_minutes=30, version=version+1 where router_id=${a.id}`,
      );
      expect((await commit([a.id, b.id], beforeSettings.revision)).status).toBe(409);
      expect(await count()).toBe(4);
      const fresh = await preview([a.id, b.id]);
      // Ordinary background writes must not strand a long bulk review. Cover
      // both an existing daily counter and a device's first-ever reading.
      await db.execute(sql`insert into device_reachability(router_id,day,total_checks,last_checked_at)
        values(${a.id},current_date,1,now()),(${b.id},current_date,1,now())
        on conflict(router_id,day) do update set total_checks=device_reachability.total_checks+1,last_checked_at=now()`);
      await db.execute(sql`insert into health_samples(router_id,status) values(${a.id},'partial')`);
      await db.execute(
        sql`update health_monitors set next_at=now()+interval '30 minutes', failures=1 where router_id=${a.id}`,
      );
      await db.execute(sql`update device_outages set ended_at=now() where router_id=${a.id}`);
      await db.execute(sql`insert into device_outages(router_id,started_at) values(${a.id},now())`);
      const updated = await preview([a.id, b.id]);
      expect(updated.devices[0].effects).toContainEqual(
        expect.objectContaining({ label: "Health samples", count: 2 }),
      );
      expect(updated.revision).toBe(fresh.revision);
      const confirmed = await commit([a.id, b.id], fresh.revision);
      expect(confirmed.status).toBe(200);
      expect(confirmed.results).toEqual([
        { id: a.id, status: "deleted" },
        { id: b.id, status: "deleted" },
      ]);
      expect(await count()).toBe(2);
      expect(await reserveTerminal(a, admin.id)).toBeNull();
      for (const table of [
        "group_routers",
        "device_links",
        "device_sites",
        "health_monitors",
        "health_samples",
        "device_outages",
        "device_reachability",
      ]) {
        expect((await db.execute(sql`select 1 from ${sql.identifier(table)}`)).rows).toHaveLength(0);
      }
      for (const table of [
        "config_backups",
        "job_tasks",
        "batch_jobs",
        "schedules",
        "fleet_changes",
        "work_queue",
        "router_groups",
      ]) {
        expect((await db.execute(sql`select 1 from ${sql.identifier(table)}`)).rows.length).toBeGreaterThan(
          0,
        );
      }
      const audit = await db.select().from(auditLogTable);
      expect(audit).toHaveLength(2);
      expect(JSON.stringify(audit)).not.toMatch(/private-|Edge|Branch|Changed|192\.0\.2|Schedule/);
      expect(audit[0].details).toMatchObject({ selectionSize: 2 });
      who = other.id;
      const last = await preview([c.id]);
      const deleteOnce = () => api(String(c.id), { revision: last.revision }, "DELETE");
      expect((await Promise.all([deleteOnce(), deleteOnce()])).map((r) => r.status).sort()).toEqual([
        200, 409,
      ]);
      const pending = await preview([d.id]);
      // Reserve in a separate transaction while confirmation competes for admission.
      let request: ReturnType<typeof commit> | undefined;
      await db.transaction(async (tx) => {
        await mutex(tx);
        request = commit([d.id], pending.revision);
        await tx
          .insert(workQueue)
          .values({ kind: "terminal", state: "active", runKey: "race", routerId: d.id, endpoint: "fixture" });
      });
      expect((await request!).status).toBe(409);
      expect(await count()).toBe(1);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  30000,
);
