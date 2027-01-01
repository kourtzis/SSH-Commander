import { it, expect, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import type { AddressInfo } from "node:net";
import express from "express";
import { compare, retireInput } from "../src/lib/baseline-comparison.js";
import { safePatch, sectionHints } from "../src/lib/drift-display.js";
import { computeConfigDiff } from "../src/lib/config-normalize.js";

it("only emits known section names, masked settings and hunk coordinates", () => {
  const first = {
    groupId: 10,
    name: "A",
    ignorePatterns: ["private-rule"],
    content: "/ip address\nadd address=private-a\n/private-section\nprivate-text",
  };
  const result = compare(
    first,
    { ...first, content: first.content.replace("a\n/", "b\n/").replace("private-text", "other") },
    1,
    2,
  );
  expect(result.sections.map((x) => x.label)).toEqual(["/ip address", "Other settings"]);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(safePatch("--- private\n+++ private\n@@ -2,2 +3,1 @@\n-private\n+private\n private")).toBe(
    "@@ -2,2 +3,1 @@  Section not recorded\n- [setting hidden]\n+ [setting hidden]",
  );
  expect(safePatch("@@ private @@\n+private")).toBeNull();
});

it("records sections beyond patch context and masks values in multiple hunks", () => {
  const padding = "\nadd name=private-context".repeat(9);
  const a = `/ip firewall filter${padding}\nadd action=private-allow chain=private-forward comment="private-text name=private-quoted"\n/user${padding}\nset password=private-value`;
  const b = a.replace("private-allow", "private-block").replace("private-value", "private-changed");
  const { diff } = computeConfigDiff(a, b);
  expect(diff).not.toContain("/ip firewall filter");
  const display = safePatch(diff, sectionHints(diff, a, b));
  expect(display).toContain("/ip firewall filter");
  expect(display).toContain("/user");
  expect(display).toContain("- add action=[hidden] chain=[hidden] comment=[hidden]");
  expect(display).toContain("Changed: action\n");
  expect(display).toContain("+ set password=[hidden]");
  expect(display).not.toMatch(/private|name=|golden config|device export/);
  expect(safePatch(diff, ["/private-label"])).not.toContain("private");
});

it("permits policy descriptions without accepting pasted credential assignments", () => {
  const valid = (reason: string) => retireInput.safeParse({ expectedRevision: 1, reason }).success;
  expect(valid("Update password policy")).toBe(true);
  expect(valid("Add PPP secret settings")).toBe(true);
  expect(valid("secret: private-value")).toBe(false);
  expect(valid("token=private-value")).toBe(false);
});

it.skipIf(!process.env.BASELINES_TEST_DB)(
  "preserves versioned evidence, handles races and retirement without exposing values",
  async () => {
    const url = new URL(process.env.BASELINES_TEST_DB!);
    if (
      url.hostname !== "localhost" ||
      url.pathname !== "/baselines_test" ||
      !/^\/tmp\/baselines\.[A-Za-z0-9]+$/.test(url.searchParams.get("host") ?? "")
    )
      throw Error("Use a disposable socket-only baselines_test database");
    url.searchParams.set("options", "-c timezone=Europe/Athens");
    vi.stubEnv("DATABASE_URL", url.toString());
    const {
      db,
      pool,
      usersTable: users,
      routersTable: routers,
      routerGroupsTable: groups,
      groupRoutersTable: links,
      goldenConfigsTable: gold,
      goldenRevisionsTable: versions,
      driftEvidenceTable: archive,
      driftResultsTable: results,
      configBackupsTable: backups,
      compliancePolicies: policies,
      auditLogTable: audit,
      accessRules,
      encryptSecret,
      decryptSecret,
    } = await import("@workspace/db");
    // Rehearse Docker upgrades in a separate schema with pre-release rows.
    const entry = await readFile(new URL("../../../docker-entrypoint.sh", import.meta.url), "utf8");
    const ddl = entry
      .slice(
        entry.indexOf("ALTER TABLE golden_configs ADD COLUMN IF NOT EXISTS revision"),
        entry.indexOf("CREATE UNIQUE INDEX IF NOT EXISTS uq_drift_results_golden_router"),
      )
      .replaceAll("\\\n", "")
      .split('\\"')
      .filter((line) => /^(CREATE|ALTER)/.test(line));
    expect(ddl).toHaveLength(8);
    await db.transaction(async (tx) => {
      await tx.execute(sql`create schema upgrade; set local search_path to upgrade;
      create table golden_configs(id integer); create table drift_results(id integer);
      insert into golden_configs values(9); insert into drift_results values(12)`);
      for (const statement of [...ddl, ...ddl]) await tx.execute(sql.raw(statement));
      expect(
        (
          await tx.execute(
            sql`select revision,baseline_revision,section_hints,incident_started_at from golden_configs,drift_results`,
          )
        ).rows,
      ).toEqual([
        { revision: 1, baseline_revision: null, section_hints: null, incident_started_at: null },
      ]);
    });
    const [owner, regular, scoped] = await db
      .insert(users)
      .values(
        ["admin", "operator", "operator"].map((role, i) => ({
          role: role as "admin" | "operator",
          username: `user-${i}`,
          passwordHash: "unused",
        })),
      )
      .returning();
    await db.insert(accessRules).values({ userId: scoped.id, grants: [] });
    const [a, b] = await db
      .insert(groups)
      .values([{ name: "Old group" }, { name: "New group" }])
      .returning();
    const [device] = await db
      .insert(routers)
      .values({ name: "Example", ipAddress: "192.0.2.1", sshUsername: "fixture" })
      .returning();
    await db.insert(links).values([a, b].map((t) => ({ groupId: t.id, routerId: device.id })));
    const original =
      "/system identity\nset name=private-branch\n/ip firewall filter\nadd comment=private-value";
    const changed = original.replace("private-value", "private-edit");
    const [base] = await db
      .insert(gold)
      .values({ name: "Branch", groupId: a.id, content: original, ignorePatterns: ["private-rule"] })
      .returning();
    const snapshot = { routerId: device.id, routerName: device.name, routerIp: device.ipAddress };
    await db.insert(backups).values({ ...snapshot, content: original });
    await db
      .insert(results)
      .values({ ...snapshot, goldenConfigId: base.id, inSync: false, diff: "private-patch" });
    const [policy] = await db
      .insert(policies)
      .values({
        author: owner.id,
        definition: {
          name: "Primary",
          goldenId: base.id,
          maxAgeHours: 24,
          ignore: [],
          required: [],
          exceptions: [],
        },
      })
      .returning();
    const service = await import("../src/lib/governance/compliance.js");
    const auth = await import("../src/lib/governance/access.js");
    const access = await auth.access(owner);
    const notify = vi.spyOn(await import("../src/lib/alerts.js"), "emitAlert").mockResolvedValue(undefined);
    const { runDriftCheckForGolden } = await import("../src/lib/drift-check.js");
    let actor = owner.id,
      token = false;
    const app = express();
    app.use(express.json(), (req, _res, next) => {
      Object.assign(req, { session: { userId: actor }, apiTokenAuth: token });
      next();
    });
    app.use((await import("../src/routes/scoped.js")).scopedGuard);
    app.use((await import("../src/routes/golden.js")).default);
    app.use((await import("../src/routes/groups.js")).default);
    app.use(((err, _req, res, _next) =>
      res.status(err.status ?? 500).json({ error: "denied" })) as express.ErrorRequestHandler);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    async function call(path: string, method = "GET", data?: unknown, status: number | number[] = 200) {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path.startsWith("groups/") ? path : `golden-configs${path}`}`,
        {
          method,
          body: data ? JSON.stringify(data) : undefined,
          headers: { "content-type": "application/json" },
          signal: AbortSignal.timeout(8000),
        },
      );
      const text = await response.text();
      expect(text).not.toMatch(/private-|enc:v|ignorePatterns|incidentRevision|incidentStartedAt|password|SELECT /i);
      expect([status].flat(), path + " " + text.slice(0, 150)).toContain(response.status);
      return JSON.parse(text);
    }
    const root = `/${base.id}`,
      past = `/history?baselineId=${base.id}`,
      evidence = `/evidence?baselineId=${base.id}&revision=`;
    const draft = {
      name: base.name,
      groupId: b.id,
      content: changed,
      expectedRevision: 1,
      reason: "Adjust firewall",
      ignorePatterns: ["private-other"],
    };
    try {
      actor = 0;
      await call("/history", "GET", undefined, 401);
      actor = scoped.id;
      await call("", "GET", undefined, 403);
      actor = regular.id;
      expect((await call(""))[0]).toMatchObject({ revision: 1, inSyncCount: 0, driftedCount: 0 });
      expect((await call(root + "/results"))[0]).toMatchObject({
        baselineRevision: null,
        diff: null,
        driftStartedAt: null,
      });
      for (const path of [past, evidence + "0", "/comparison"]) await call(path, "GET", undefined, 403);
      await call("/preview", "POST", draft, 403);
      await call(root, "PUT", draft, 403);
      actor = owner.id;
      token = true;
      await call(past, "GET", undefined, 403);
      token = false;
      const initial = (await call(past)).items[0];
      expect(initial).toMatchObject({
        revision: 1,
        reason: null,
        hasUnknown: true,
        changedAt: base.updatedAt.toISOString(),
      });
      expect((await call("/preview", "POST", { ...draft, baselineId: base.id })).changes).toEqual([
        "Target group",
        "Configuration",
        "Ignore rules",
      ]);
      expect(await db.select().from(versions)).toHaveLength(0);
      await call(root, "PUT", { ...draft, reason: "password=private-input" }, 400);
      await call(root, "PUT", { ...draft, expectedRevision: undefined }, 400);
      await call(root, "PUT", { ...draft, ignorePatterns: ["["] }, 400);
      await call(root, "PUT", { ...draft, groupId: 9999 }, 404);
      await service.checkPolicy(policy, owner);
      expect((await service.results(access))[0].status).toBe("compliant");
      expect((await call(root + "/check", "POST")).results[0]).toMatchObject({
        baselineRevision: 1,
        inSync: true,
        driftStartedAt: null,
      });
      // Entries archived before starts were saved do not have the field at all.
      const [legacy] = await db.select().from(archive).where(eq(archive.bucket, 0));
      const { incidentStartedAt, ...entry } = JSON.parse(decryptSecret(legacy.result)!);
      expect(incidentStartedAt).toBeNull();
      await db
        .update(archive)
        .set({ result: encryptSecret(JSON.stringify(entry))! })
        .where(eq(archive.id, legacy.id));
      expect((await call(evidence + "0")).items[0]).toMatchObject({
        baselineRevision: null,
        inSync: false,
        driftStartedAt: null,
        checkedAt: entry.checkedAt,
      });
      const attempts = await Promise.all([1, 2].map(() => call(root, "PUT", draft, [200, 409])));
      expect(attempts.filter((x) => x.revision === 2)).toHaveLength(1);
      expect(attempts.filter((x) => x.error)).toHaveLength(1);
      expect((await call(past)).items.map((x: any) => x.groupName)).toEqual(["New group", "Old group"]);
      expect((await call(evidence + "1")).items[0]).toMatchObject({ baselineRevision: 1, inSync: true });
      expect((await service.results(access))[0].status).toBe("unknown");
      expect((await service.results(access, true))[0].status).toBe("compliant");
      await expect(runDriftCheckForGolden(base)).rejects.toThrow("Baseline changed");
      expect(await call(root + "/results")).toEqual([]);
      let checked = (await call(root + "/check", "POST")).results[0];
      expect(checked).toMatchObject({ baselineRevision: 2, inSync: false });
      expect(checked.diff).toContain("@@");
      expect(checked.diff).toContain("/ip firewall filter");
    expect(checked.diff).toContain("Changed: comment");
      expect(checked.diff).toContain("- add comment=[hidden]");
      expect(checked.diff).toContain("+ add comment=[hidden]");
      expect((await call(root + "/results"))[0].diff).toEqual(checked.diff);
      expect(notify).toHaveBeenCalledTimes(1);
      const verdict = eq(results.goldenConfigId, base.id);
      const [found] = await db.select().from(results).where(verdict);
      expect(checked.driftStartedAt).toBe(found.incidentStartedAt!.toISOString());
      // A recheck returns the saved start, or null without one, and never its own time.
      for (const start of [null, new Date("2026-01-05T08:30:00.000Z")]) {
        await db.update(results).set({ incidentStartedAt: start }).where(verdict);
        checked = (await call(root + "/check", "POST")).results[0];
        expect(checked).toMatchObject({ inSync: false, driftStartedAt: start && start.toISOString() });
        expect(Date.parse(checked.checkedAt)).toBeGreaterThan(+found.checkedAt);
        expect(await call(root + "/results")).toEqual([checked]);
      }
      const comparison = `/comparison?baselineId=${base.id}&from=1&to=2`;
      expect((await call(comparison)).sections).toEqual([
        { label: "/ip firewall filter", before: 2, after: 2 },
      ]);
      const fresh = { name: "Second", reason: "Separate group", groupId: a.id, content: original };
      expect((await call("/preview", "POST", fresh)).from).toBe(0);
      const second = await call("", "POST", fresh, 201);
      await call("", "POST", fresh, 409);
      await call(`/comparison?baselineId=${second.id}&from=1&to=2`, "GET", undefined, 404);
      await call(root, "DELETE", { expectedRevision: 1, reason: "Obsolete" }, 409);
      const review = await call("groups/delete-preview", "POST", { groupIds: [b.id] });
      await call(`groups/${b.id}`, "DELETE", { revision: review.groups[0].revision });
      expect((await call(past)).items[0].retirementReason).toBe("Target group removed");
      expect((await call(evidence + "2")).items[0]).toEqual(checked);
      expect((await call(comparison)).afterGroupId).toBe(b.id);
      expect((await service.results(access))[0].status).toBe("unknown");
      expect((await service.results(access, true))[0].status).toBe("compliant");
      await call(root + "/check", "POST", undefined, 404);
      await call(`/${second.id}`, "DELETE", { expectedRevision: 1, reason: "Out of service" });
      expect(await call("")).toEqual([]);
      expect(JSON.stringify(await db.select().from(archive))).not.toContain("private-");
      expect(JSON.stringify(await db.select().from(versions))).not.toContain("private-");
      expect(JSON.stringify(await db.select().from(audit))).not.toContain("private-");
      await db.update(versions).set({ snapshot: null }).where(eq(versions.revision, 1));
      await call(comparison, "GET", undefined, 409);
      expect((await call(past)).items).toHaveLength(2);
      expect((await call(evidence + "2")).items[0]).toEqual(checked);
    } finally {
      server.close();
      server.closeAllConnections();
      await pool.end();
      vi.unstubAllEnvs();
    }
  },
  60000,
);
