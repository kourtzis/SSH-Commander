import { expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { eq, inArray, sql } from "drizzle-orm";

// Exercise the real HTTP guards, foreign keys, baseline retirement and target
// resolution. No app server, scheduler, probes or production database.
it.skipIf(!process.env.GROUP_REMOVAL_TEST_DB)(
  "reviews and atomically removes only the confirmed groups, never their devices",
  async () => {
    const url = new URL(process.env.GROUP_REMOVAL_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/group_removal_test" ||
      !/^\/tmp\/group-removal\.[a-zA-Z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Use a disposable socket-only group_removal_test database");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable,
      routersTable,
      routerGroupsTable: groups,
      groupRoutersTable: memberships,
      groupSubgroupsTable: links,
      batchJobsTable: jobs,
      schedulesTable: schedules,
      jobTemplatesTable: templates,
      runbooks,
      changes,
      changeReviews,
      accessRules,
      alertRulesTable: alerts,
      compliancePolicies: policies,
      policyChecks: checks,
      goldenConfigsTable: gold,
      goldenRevisionsTable: revisions,
      driftResultsTable: drift,
      driftEvidenceTable: evidence,
      auditLogTable: audit,
      apiTokensTable: apiTokens,
    } = await import("@workspace/db");
    const { resolveRouterIds } = await import("../src/lib/resolve-routers.js");
    const [admin, other, operator] = await db
      .insert(usersTable)
      .values(
        (["admin", "admin", "operator"] as const).map((role, i) => ({
          username: `fixture-${i}`,
          role,
          passwordHash: "unused",
        })),
      )
      .returning();
    const [r1, r2, r3, r4] = await db
      .insert(routersTable)
      .values(
        ["Core", "Core", "Edge", "Spare"].map((model, i) => ({
          name: `Device ${i + 1}`,
          model,
          sshUsername: "fixture",
          sshPassword: "private-password",
          ipAddress: `192.0.2.${i + 1}`,
        })),
      )
      .returning();
    // Region > Site > Rack, and Shared > Rack. Region also lists Device 2
    // directly. Annex is a legacy child: a parent pointer without a link.
    const [region, shared] = await db
      .insert(groups)
      .values([{ name: "Region" }, { name: "Shared" }])
      .returning();
    const [site] = await db
      .insert(groups)
      .values({ name: "Site", description: "private-note", parentId: region.id })
      .returning();
    const smartRules = (field: string, value: string) => ({ match: "all", rules: [{ field, value }] });
    const [rack, annex, smart, drifting] = await db
      .insert(groups)
      .values([
        { name: "Rack", parentId: site.id },
        { name: "Annex", parentId: site.id },
        { name: "Smart edge", parentId: region.id, smartRules: smartRules("model", "Edge") },
        { name: "Drifting", smartRules: smartRules("drift", "true") },
      ])
      .returning();
    await db.insert(links).values([
      { parentGroupId: region.id, childGroupId: site.id },
      { parentGroupId: site.id, childGroupId: rack.id },
      { parentGroupId: shared.id, childGroupId: rack.id },
      { parentGroupId: region.id, childGroupId: smart.id },
    ]);
    await db.insert(memberships).values([
      { groupId: rack.id, routerId: r1.id },
      { groupId: site.id, routerId: r2.id },
      { groupId: region.id, routerId: r2.id },
    ]);
    const job = (name: string, targetGroupIds: number[], targetRouterIds: number[] = []) => ({
      name,
      scriptCode: "private-command",
      targetGroupIds,
      targetRouterIds,
      createdBy: admin.id,
      status: "scheduled" as const,
    });
    const [siteJob, regionJob, bothJob, sharedJob] = await db
      .insert(jobs)
      .values([
        job("Site job", [site.id]),
        job("Region job", [region.id]),
        job("Both job", [site.id, region.id]),
        job("Shared job", [shared.id]),
        job("Device job", [], [r1.id]),
      ])
      .returning();
    await db.insert(schedules).values(
      [siteJob, regionJob].map((j) => ({
        jobId: j.id,
        name: `Schedule for ${j.name}`,
        type: "daily" as const,
        createdBy: admin.id,
      })),
    );
    const definition = (name: string, id: number) => ({ name, targetGroupIds: [id], targetRouterIds: [] });
    const [template] = await db
      .insert(templates)
      .values([
        { createdBy: admin.id, definition: definition("Site template", site.id) },
        { createdBy: admin.id, definition: definition("Old template", site.id), retiredAt: new Date() },
      ])
      .returning();
    const [book] = await db
      .insert(runbooks)
      .values({
        series: "fixture",
        revision: 1,
        owner: admin.id,
        definition: { title: "Region runbook", configuration: definition("Region", region.id) },
      })
      .returning();
    await db.insert(changes).values(
      ["scheduled", "completed"].map((state) => ({
        owner: admin.id,
        bookId: book.id,
        state,
        requestKey: state,
        history: [],
        snapshots: [],
        plan: { definition: { templateId: template.id } },
      })),
    );
    await db.insert(changeReviews).values(
      ["pending", "rejected"].map((state) => ({
        requester: other.id,
        kind: "upgrade",
        scope: { ids: [r1.id], firmware: { groups: [site.id], direct: [] } },
        digest: "fixture",
        state,
        expiresAt: new Date(Date.now() + 3600000),
      })),
    );
    await db.insert(accessRules).values({
      userId: operator.id,
      grants: [{ type: "group", id: site.id, operations: ["view"] }],
    });
    await db.insert(alerts).values([
      { name: "Site alerts", eventTypes: ["device_down"], groupIds: [site.id], channelIds: [1] },
      { name: "Region alerts", eventTypes: ["device_down"], groupIds: [region.id], channelIds: [1] },
      { name: "Fleet alerts", eventTypes: ["device_down"], channelIds: [1] },
    ]);
    const [baseline] = await db
      .insert(gold)
      .values([
        { groupId: site.id, name: "Site baseline", content: "private-config" },
        { groupId: region.id, name: "Region baseline", content: "private-config" },
      ])
      .returning();
    const verdict = {
      goldenConfigId: baseline.id,
      routerId: r1.id,
      routerName: r1.name,
      routerIp: r1.ipAddress,
      inSync: false,
      baselineRevision: 1,
    };
    await db.insert(drift).values(verdict);
    const [policy] = await db
      .insert(policies)
      .values({ author: admin.id, definition: { name: "Site policy", goldenId: baseline.id } })
      .returning();
    const check = { policyId: policy.id, revision: 1, routerId: r1.id, status: "unknown", evidence: "none" };
    await db.insert(checks).values(check);
    await db.execute(sql`insert into app_settings(key,value) values('work_limits',
      ${JSON.stringify({ global: 12, paused: false, groups: [{ id: site.id, limit: 2 }] })}::jsonb)`);

    let who = operator.id;
    let token: object | undefined;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      Object.assign(req, token ? { apiTokenAuth: token } : { session: { userId: who } });
      next();
    });
    app.use((await import("../src/routes/groups.js")).default);
    app.use(((e: any, _req, res, _next) =>
      res.status(e.status ?? 500).json({ error: "Denied" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const api = async (path: string, body?: object, method = "POST") => {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/groups/${path}`,
        { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
      );
      const data = (await response.json()) as any;
      expect(JSON.stringify(data)).not.toMatch(/private-|sshPassword|sshUsername/);
      return { status: response.status, ...data };
    };
    // Independent accounts keep the real per-administrator rate limit intact.
    const preview = (...ids: number[]) => api("delete-preview", { groupIds: ids });
    const commit = (reviewed: any) =>
      api("delete-confirm", {
        groups: reviewed.groups.map(({ id, revision }: any) => ({ id, revision })),
      });
    const statuses = (r: any) => r.results.map((x: any) => x.status);
    const summary = (list: any[]) => Object.fromEntries(list.map((e) => [`${e.effect}: ${e.label}`, e.count]));
    const state = async () =>
      JSON.stringify([
        await db.select().from(groups).orderBy(groups.id),
        await db.select().from(memberships).orderBy(memberships.id),
        await db.select().from(links).orderBy(links.id),
        await db.select().from(gold).orderBy(gold.id),
        await db.select().from(audit).orderBy(audit.id),
      ]);
    try {
      // Operators cannot review, confirm or use the single-group route.
      const zeros = "0".repeat(64);
      expect((await preview(site.id)).status).toBe(403);
      expect((await commit({ groups: [{ id: site.id, revision: zeros }] })).status).toBe(403);
      expect((await api(String(site.id), { revision: zeros }, "DELETE")).status).toBe(403);
      who = admin.id;
      const before = await state();
      for (const ids of [[], [site.id, site.id], [1.25], Array.from({ length: 51 }, (_, i) => i + 1)])
        expect((await preview(...ids)).status).toBe(400);
      expect((await api(String(site.id), undefined, "DELETE")).status).toBe(400);
      expect((await api("delete-confirm", { groups: [{ id: site.id }] })).status).toBe(400);

      const single = await preview(site.id);
      expect(single.status).toBe(200);
      expect(single.groups[0]).toMatchObject({ id: site.id, name: "Site", smart: false, status: "ready" });
      expect(summary(single.groups[0].effects)).toEqual({
        "removed: Direct device memberships": 1,
        "removed: Parent and child group links": 2,
        "removed: Live baseline, retired with the group": 1,
        "changed: Baselines of a parent group": 1,
        "unresolved: Schedules targeting the group": 1,
        "changed: Schedules targeting a parent group": 1,
        "unresolved: Jobs targeting the group, including past runs": 2,
        "changed: Jobs targeting a parent group, including past runs": 1,
        "unresolved: Job templates targeting the group": 1,
        "changed: Runbook versions targeting a parent group": 1,
        "unresolved: Open changes that may stop": 1,
        "unresolved: Open approvals that may stop matching": 1,
        "unresolved: Accounts with access through the group": 1,
        "unresolved: Alert rules scoped to the group": 1,
        "changed: Alert rules scoped to a parent group": 1,
        "unresolved: Compliance policies using its baseline": 1,
        "unresolved: Concurrency limits on the group": 1,
        "changed: Parent groups that lose devices": 1,
        "changed: Smart Groups that check drift results": 1,
        "retained: Devices, including those in child groups": 2,
        "retained: Child groups": 2,
        "retained: Baseline revisions": 1,
        "retained: Drift results, kept in baseline history": 1,
        "retained: Compliance results": 1,
      });
      const examples = (word: string) =>
        single.groups[0].effects.find((e: any) => e.label.startsWith(word)).examples;
      expect(examples("Child groups")).toEqual(["Rack (moves to top level)", "Annex (moves to top level)"]);
      expect(examples("Parent groups")).toEqual(["Region"]);
      expect(examples("Schedules")[0]).toContain("(enabled) Schedule for Site job");
      expect(summary(single.totals)).toEqual(summary(single.groups[0].effects));

      // Nested groups selected together share devices, links and a parent.
      // Totals count each record once, and a selected child is not "kept".
      const nested = await preview(rack.id, site.id);
      const [rackPart, sitePart] = nested.groups.map((g: any) => summary(g.effects));
      const totals = summary(nested.totals);
      const linkLabel = "removed: Parent and child group links";
      expect([rackPart[linkLabel], sitePart[linkLabel], totals[linkLabel]]).toEqual([2, 2, 3]);
      const deviceLabel = "retained: Devices, including those in child groups";
      expect([rackPart[deviceLabel], sitePart[deviceLabel], totals[deviceLabel]]).toEqual([1, 2, 2]);
      expect([rackPart["retained: Child groups"], sitePart["retained: Child groups"]]).toEqual([undefined, 1]);
      const parentLabel = "changed: Parent groups that lose devices";
      expect([rackPart[parentLabel], sitePart[parentLabel], totals[parentLabel]]).toEqual([2, 1, 2]);
      // Named directly by the site, only through a parent for the rack.
      expect(totals["unresolved: Jobs targeting the group, including past runs"]).toBe(2);
      expect(totals["changed: Jobs targeting a parent group, including past runs"]).toBe(2);
      // Shared has no parent, baseline or schedule, so nothing else is listed.
      expect(summary((await preview(shared.id)).groups[0].effects)).toEqual({
        [linkLabel]: 1,
        "unresolved: Jobs targeting the group, including past runs": 1,
        [deviceLabel]: 1,
        "retained: Child groups": 1,
      });
      const dynamic = await preview(smart.id);
      expect(dynamic.groups[0].smart).toBe(true);
      expect(summary(dynamic.groups[0].effects)).toMatchObject({ [deviceLabel]: 1, [parentLabel]: 1 });
      expect(summary(dynamic.groups[0].effects)).not.toHaveProperty(["removed: Direct device memberships"]);
      expect((await preview(site.id, 9999)).groups[1]).toEqual({ id: 9999, status: "missing", effects: [] });

      // Cancelling is simply not confirming. A review never writes.
      expect(await state()).toBe(before);

      // A revision belongs to one administrator and one exact selection.
      who = other.id;
      expect(statuses(await commit(single))).toEqual(["changed"]);
      const fresh = await preview(rack.id, site.id);
      const alone = { revision: fresh.groups[1].revision };
      expect((await api(String(site.id), alone, "DELETE")).status).toBe(409);

      // Routine checks only add retained history. They must not block a review.
      await db.update(drift).set({ checkedAt: new Date(), addedLines: 3 });
      await db.insert(checks).values(check);
      expect((await preview(rack.id, site.id)).groups).toEqual([
        fresh.groups[0],
        expect.objectContaining({ revision: fresh.groups[1].revision }),
      ]);

      // Any changed target or related record rejects the whole selection and
      // reports which group needs another look.
      const [extra] = await db
        .insert(jobs)
        .values(job("Late job", [site.id]))
        .returning();
      const late = await commit(fresh);
      expect(late.status).toBe(409);
      expect(late.results).toEqual([
        { id: rack.id, status: "not_deleted" },
        { id: site.id, status: "changed" },
      ]);
      await db.delete(jobs).where(eq(jobs.id, extra.id));
      const alterations: [() => Promise<unknown>, () => Promise<unknown>][] = [
        [
          () => db.update(groups).set({ name: "Renamed" }).where(eq(groups.id, site.id)),
          () => db.update(groups).set({ name: "Site" }).where(eq(groups.id, site.id)),
        ],
        [
          () => db.insert(memberships).values({ groupId: site.id, routerId: r4.id }),
          () => db.delete(memberships).where(eq(memberships.routerId, r4.id)),
        ],
        [
          () => db.update(schedules).set({ enabled: false }).where(eq(schedules.jobId, siteJob.id)),
          () => db.update(schedules).set({ enabled: true }).where(eq(schedules.jobId, siteJob.id)),
        ],
        [
          () => db.update(gold).set({ revision: 2 }).where(eq(gold.id, baseline.id)),
          () => db.update(gold).set({ revision: 1 }).where(eq(gold.id, baseline.id)),
        ],
        [
          () => db.update(accessRules).set({ grants: [] }),
          () =>
            db
              .update(accessRules)
              .set({ grants: [{ type: "group", id: site.id, operations: ["view"] }] }),
        ],
      ];
      for (const [alter, undo] of alterations) {
        await alter();
        const rejected = await commit(fresh);
        expect(rejected.status).toBe(409);
        expect(rejected.results[1]).toEqual({ id: site.id, status: "changed" });
        await undo();
      }
      expect((await preview(rack.id, site.id)).groups[1].revision).toBe(fresh.groups[1].revision);
      expect(await state()).toBe(before);

      // A demoted administrator or revoked token loses a review already open.
      await db.update(usersTable).set({ role: "operator" }).where(eq(usersTable.id, other.id));
      expect((await commit(fresh)).status).toBe(403);
      await db.update(usersTable).set({ role: "admin" }).where(eq(usersTable.id, other.id));
      const [saved] = await db
        .insert(apiTokens)
        .values({ userId: other.id, name: "fixture", tokenHash: "unused", prefix: "fixture", scope: "write" })
        .returning();
      token = { userId: other.id, tokenId: saved.id, scope: "write" };
      expect((await preview(site.id)).status).toBe(200);
      await db.update(apiTokens).set({ revokedAt: new Date() });
      expect((await commit(fresh)).status).toBe(403);
      token = undefined;

      // Fail the last write. Baseline retirement and every link roll back.
      await db.execute(
        sql`alter table audit_log add constraint test_audit_failure check (action <> 'group.delete')`,
      );
      expect((await commit(fresh)).status).toBe(503);
      await db.execute(sql`alter table audit_log drop constraint test_audit_failure`);
      expect(await state()).toBe(before);

      // A membership saved while the confirmation waits must be seen.
      let waiting: ReturnType<typeof commit> | undefined;
      await db.transaction(async (tx) => {
        await tx.insert(memberships).values({ groupId: site.id, routerId: r4.id });
        waiting = commit(fresh);
        await new Promise((resolve) => setTimeout(resolve, 200));
      });
      expect((await waiting!).results[1]).toEqual({ id: site.id, status: "changed" });
      await db.delete(memberships).where(eq(memberships.routerId, r4.id));

      // Two tabs confirm the same review: exactly one deletion is recorded.
      const attempts = await Promise.all([commit(fresh), commit(fresh)]);
      expect(attempts.map((a) => a.status).sort()).toEqual([200, 409]);
      expect(statuses(attempts.find((a) => a.status === 200))).toEqual(["deleted", "deleted"]);
      expect(statuses(attempts.find((a) => a.status === 409))).toEqual(["missing", "missing"]);

      // Devices and the remaining child stay; nothing else is rewritten.
      expect(await db.select({ id: routersTable.id }).from(routersTable)).toHaveLength(4);
      expect(
        await db.select({ name: groups.name, parentId: groups.parentId }).from(groups).orderBy(groups.id),
      ).toEqual([
        { name: "Region", parentId: null },
        { name: "Shared", parentId: null },
        { name: "Annex", parentId: null },
        { name: "Smart edge", parentId: region.id },
        { name: "Drifting", parentId: null },
      ]);
      expect((await db.select().from(memberships)).map((m) => m.groupId)).toEqual([region.id]);
      expect((await db.select().from(links)).map((l) => l.childGroupId)).toEqual([smart.id]);
      expect(await db.select().from(jobs)).toHaveLength(5);
      expect((await db.select().from(jobs).where(eq(jobs.id, siteJob.id)))[0].targetGroupIds).toEqual([site.id]);
      expect(await db.select().from(schedules)).toHaveLength(2);
      expect((await db.select().from(alerts).where(eq(alerts.name, "Site alerts")))[0].groupIds).toEqual([site.id]);
      expect((await db.select().from(accessRules))[0].grants).toHaveLength(1);
      expect((await db.select().from(gold)).map((g) => g.name)).toEqual(["Region baseline"]);
      expect((await db.select().from(revisions))[0]).toMatchObject({
        baselineId: baseline.id,
        groupName: "Site",
        retirementReason: "Target group removed",
      });
      expect(await db.select().from(drift)).toHaveLength(0);
      expect(await db.select().from(evidence)).toHaveLength(1);
      expect(await db.select().from(checks)).toHaveLength(2);
      // The preview's wording matches what the launcher now resolves.
      expect(await resolveRouterIds(siteJob.targetRouterIds, siteJob.targetGroupIds)).toEqual([]);
      expect(await resolveRouterIds([], bothJob.targetGroupIds)).toEqual([r2.id, r3.id]);
      expect(await resolveRouterIds([], regionJob.targetGroupIds)).toEqual([r2.id, r3.id]);
      expect(await resolveRouterIds([], sharedJob.targetGroupIds)).toEqual([]);

      const entries = await db.select().from(audit).where(eq(audit.action, "group.delete"));
      expect(entries.map((e) => e.resourceId)).toEqual([String(rack.id), String(site.id)]);
      expect(entries[1]).toMatchObject({ userId: other.id, details: { selectionSize: 2, removedRelated: 4 } });
      expect(JSON.stringify(entries)).not.toMatch(/private-|Site|Rack|Region|Device|192\.0\.2/);

      // Smart Groups use the single route. A legacy cycle cannot hang a review.
      who = admin.id;
      const last = await preview(smart.id);
      expect((await api(String(smart.id), { revision: last.groups[0].revision }, "DELETE")).results).toEqual([
        { id: smart.id, status: "deleted" },
      ]);
      await db.insert(links).values([
        { parentGroupId: annex.id, childGroupId: shared.id },
        { parentGroupId: shared.id, childGroupId: annex.id },
        { parentGroupId: annex.id, childGroupId: drifting.id },
      ]);
      const cycle = await preview(annex.id, shared.id);
      expect(cycle.groups.map((g: any) => g.status)).toEqual(["ready", "ready"]);
      expect((await commit(cycle)).status).toBe(200);
      expect(
        await db.select().from(groups).where(inArray(groups.id, [region.id, drifting.id])),
      ).toHaveLength(2);
      expect(await db.select({ id: routersTable.id }).from(routersTable)).toHaveLength(4);
    } finally {
      server.close();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  60000,
);
