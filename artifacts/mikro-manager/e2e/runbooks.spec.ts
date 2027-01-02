import { expect, test, type Locator, type Page } from "@playwright/test";
import type { User } from "@workspace/api-client-react";
import {
  createTransport,
  largeInventory,
  longSite,
  ringInventory,
  type Actor,
  type InspectionError,
} from "./runbook-transport";

async function signIn(page: Page, api: ReturnType<typeof createTransport>, actor: Actor) {
  // Install before navigation. Only Vite assets and the local app can reach
  // the network. Unknown API requests fail the test instead of falling through.
  const baseURL = test.info().project.use.baseURL;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== baseURL) return route.abort();
    if (!pathname.startsWith("/api/")) {
      return request.method() === "GET" ? route.continue() : route.abort();
    }
    let response;
    try {
      response = await api.respond(actor, request.method(), pathname, request.postDataJSON());
    } catch (error) {
      await route.abort();
      throw error;
    }
    if (response === "dropped") await route.abort("connectionreset");
    else await route.fulfill(response);
  });
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const proposal = (page: Page) => page.getByRole("region", { name: "Change proposal" });

async function tab(page: Page, target: Locator, backwards = false) {
  await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
}

// The layout clips horizontal overflow on main, so checking body alone can
// miss a control extending off-screen. The map has its own scroll container.
async function fitsPage(page: Page) {
  await expect
    .poll(() =>
      page
        .locator("main")
        .evaluate((main) =>
          Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth),
        ),
    )
    .toBeLessThanOrEqual(1);
}

test("save, preview, independently approve and explicitly release a runbook", async ({ page, context }) => {
  const api = createTransport();
  await signIn(page, api, "requester");
  await page.goto("/changes");
  await button(page, "New runbook").press("Enter");
  const name = page.getByRole("textbox", { name: "Runbook name" });
  const save = button(page, "Validate and save version");
  await expect(name).toBeFocused();
  await expect(save).toBeDisabled();
  await name.fill("Edge identity");
  const template = page.getByRole("combobox", { name: "Configuration template" });
  await tab(page, template);
  await template.selectOption({ label: "Branch identity · r3" });
  for (const label of [/Independent review/, /Run staged proposal/, /Validate job results/]) {
    const gate = page.getByRole("checkbox", { name: label });
    await expect(gate).toBeChecked();
    await expect(gate).toBeDisabled();
  }
  const notify = page.getByRole("checkbox", { name: /Notify in Alerts/ });
  await notify.press("Space");
  await expect(notify).not.toBeChecked();
  await expect(notify).toBeFocused();
  await fitsPage(page);
  await save.press("Enter");
  await expect(page.getByRole("heading", { name: "Edge identity · v1" })).toBeFocused();
  await tab(page, button(page, "Back to library"));
  expect(api.writes).toEqual([
    {
      actor: "requester",
      path: "/api/orchestration/books",
      body: {
        definition: expect.objectContaining({
          title: "Edge identity",
          templateId: 12,
          revision: 3,
          steps: ["health", "backup", "review", "change", "validate", "stop"],
          bindings: [{ name: "node", source: "input" }],
        }),
      },
    },
  ]);

  const node = page.getByRole("textbox", { name: "node · text" });
  const submit = button(page, "Submit for review");
  await node.fill("draft-name");
  await tab(page, page.getByLabel("Start time (local, blank for now)"));
  // Native date/time segments have different numbers of Tab stops across engines.
  await button(page, "Preview change").press("Enter");
  await expect(proposal(page)).toBeFocused();
  await expect(proposal(page)).toContainText("+ name=draft-name");
  await node.fill("north-new");
  await expect(proposal(page)).toHaveCount(0);
  await expect(submit).toHaveCount(0);
  await button(page, "Preview change").press("Enter");
  await expect(proposal(page)).toBeFocused();
  await expect(proposal(page)).toContainText("- name=north-old");
  await expect(proposal(page)).toContainText("+ name=north-new");
  await expect(proposal(page)).toContainText("Independent approval and requester release required");
  await expect(page.getByRole("region", { name: "Maintenance overlap check" })).toContainText(
    "No overlaps found",
  );
  await fitsPage(page);
  expect(api.writes.slice(1).map((w) => w.path)).toEqual([
    "/api/orchestration/preview",
    "/api/orchestration/preview",
  ]);
  await submit.press("Enter");
  await expect(page).toHaveURL("/changes/4");
  await expect(page.getByRole("heading", { name: "#4 · Edge identity v1" })).toBeFocused();
  await expect(page.getByText(/An independent reviewer must/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Plan recovery" })).toHaveCount(0);
  expect(api.writes[3]).toEqual({
    actor: "requester",
    path: "/api/orchestration/submit",
    body: {
      bookId: 9,
      values: { node: "north-new" },
      fingerprint: "plan-9-north-new",
      overlapToken: "now-9-north-new",
      requestKey: expect.stringMatching(/^[a-f0-9]{32}$/),
    },
  });

  const approval = page.getByRole("link", { name: "Approval #7 · pending" });
  await tab(page, approval);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/governance?tab=approvals&review=7");
  await expect(page.getByText("Proposed configuration")).toBeVisible();
  await expect(button(page, "Approve")).toHaveCount(0);
  const release = button(page, "Release approved change");
  await expect(release).toHaveCount(0);

  // Separate page with its own /auth/me response and React Query cache.
  const reviewer = await context.newPage();
  await signIn(reviewer, api, "reviewer");
  await reviewer.goto(page.url());
  await expect(reviewer.getByText(/Change #4 · Edge identity v1/)).toBeVisible();
  await expect(reviewer.getByText("name=north-old", { exact: true })).toBeVisible();
  await expect(reviewer.getByText("/system identity set name=north-new")).toBeVisible();
  const approve = button(reviewer, "Approve");
  await expect(approve).toBeDisabled();
  await reviewer.getByRole("textbox", { name: "Decision reason" }).fill("Checked target");
  await tab(reviewer, approve);
  await reviewer.keyboard.press("Enter");
  await expect(reviewer.getByText(/^approved · Expires/i)).toBeVisible();
  await expect(button(reviewer, "Release approved change")).toHaveCount(0);
  await reviewer.close();

  await page.reload();
  await expect(release).toBeEnabled();
  await release.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Release this exact change?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(release).toBeFocused();
  expect(api.writes.slice(4)).toEqual([
    {
      actor: "reviewer",
      path: "/api/governance/decision",
      body: { id: 7, action: "approve", reason: "Checked target" },
    },
  ]);
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await tab(page, dialog.getByRole("button", { name: "Start approved change" }));
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^released\s*$/i)).toBeVisible();
  await expect(release).toHaveCount(0);
  expect(api.writes.slice(5)).toEqual([
    {
      actor: "requester",
      path: "/api/governance/decision",
      body: { id: 7, action: "release", reason: "" },
    },
  ]);
  await page.goto("/changes/4");
  await expect(page.getByRole("link", { name: "Approval #7 · released" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Plan recovery" })).toBeVisible();
});

for (const actor of ["reviewer", "requester"] as const) {
  const reviewing = actor === "reviewer";
  const action = reviewing ? "reject" : "withdraw";
  const inspectionUrl = "**/api/governance/reviews/7";

  async function reopenWithFailure(page: Page, status: InspectionError) {
    const api = createTransport(reviewing ? "pending" : "approved");
    await signIn(page, api, actor);
    await page.goto("/governance?tab=approvals&review=7");
    const start = button(page, reviewing ? "Approve" : "Release approved change");
    const safe = button(page, reviewing ? "Reject" : "Withdraw");
    const reason = page.getByRole("textbox", { name: "Decision reason" });
    const command = page.getByText("/system identity set name=north-new", { exact: true });
    const details = page.getByText(
      /Branch names|Execution settings|192\.0\.2\.1|north-old|north-new|Proposed configuration/,
    );
    const retry = button(page, "Retry inspection");
    await expect(command).toBeVisible();
    if (reviewing) await reason.fill("Checked device");
    await expect(start).toBeEnabled();

    // The cached success must not expose targets or authorize a decision.
    await button(page, "Close").press("Enter");
    await expect(command).toHaveCount(0);
    api.setInspectionError(7, status);
    const inspection = page.waitForResponse(inspectionUrl);
    await button(page, "Inspect change").press("Enter");
    expect((await inspection).status()).toBe(status);
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(details).toHaveCount(0);
    await expect(start).toBeDisabled();
    if (status !== 409) {
      if (reviewing) await expect(reason).toBeDisabled();
      await expect(safe).toBeDisabled();
      await safe.evaluate((element: HTMLButtonElement) => element.click());
    }
    await start.evaluate((element: HTMLButtonElement) => element.click());
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(api.writes).toEqual([]);
    return { api, start, safe, reason, command, details, retry, alert };
  }

  test(`a changed proposal lets the ${actor} ${action} but not ${reviewing ? "approve" : "release"}`, async ({
    page,
  }) => {
    const { api, start, safe, reason, retry, alert } = await reopenWithFailure(page, 409);
    await expect(alert).toHaveText(
      "The snapshot no longer matches. Withdraw or reject this request and submit a fresh change.",
    );
    await expect(retry).toHaveCount(0);
    if (reviewing) await reason.fill("Changed target");
    await expect(safe).toBeEnabled();
    await expect(start).toBeDisabled();
    await start.evaluate((element: HTMLButtonElement) => element.click());
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(api.writes).toEqual([]);

    await safe.press("Enter");
    await expect(page.getByText(reviewing ? /^rejected\s*$/i : /^withdrawn\s*$/i)).toBeVisible();
    await expect(start).toHaveCount(0);
    await expect(safe).toHaveCount(0);
    expect(api.writes).toEqual([
      {
        actor,
        path: "/api/governance/decision",
        body: { id: 7, action, reason: reviewing ? "Changed target" : "" },
      },
    ]);
  });

  test(`denied inspection directs the ${actor} to check access, not replace the proposal`, async ({
    page,
  }) => {
    const { alert, retry } = await reopenWithFailure(page, 403);
    await expect(alert).toHaveText(
      "You don’t have access to inspect this request. Ask an administrator to check your permissions.",
    );
    await expect(retry).toHaveCount(0);
  });

  test(`the ${actor} can retry an unavailable inspection without submitting a decision`, async ({ page }) => {
    const { api, start, safe, reason, command, details, retry, alert } = await reopenWithFailure(page, 503);
    await expect(alert).toHaveText(
      "Inspection is temporarily unavailable. Retrying won’t submit a decision.",
    );
    await expect(retry).toBeEnabled();

    // Hold the retry so a cached result cannot pass for the recovered response.
    const deliver = api.holdInspection(7);
    const recovered = page.waitForResponse(inspectionUrl);
    try {
      const request = page.waitForRequest(inspectionUrl);
      await retry.press("Enter");
      expect((await request).method()).toBe("GET");
      await expect(page.getByText("Checking the snapshot…")).toBeVisible();
      await expect(details).toHaveCount(0);
      await expect(start).toBeDisabled();
      await expect(safe).toBeDisabled();
      expect(api.writes).toEqual([]);
      api.setInspectionError(7, null);
    } finally {
      deliver();
    }
    expect((await recovered).status()).toBe(200);
    await expect(command).toBeVisible();
    await expect(alert).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    if (reviewing) {
      await expect(start).toBeDisabled();
      await reason.fill("Checked again");
    }
    await expect(start).toBeEnabled();
    await expect(safe).toBeEnabled();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(api.writes).toEqual([]);
  });
}

for (const actor of ["reviewer", "requester"] as const) {
  test(`a cached inspection cannot authorize the ${actor} during a recheck`, async ({ page }) => {
    const reviewing = actor === "reviewer";
    const api = createTransport(reviewing ? "pending" : "approved");
    await signIn(page, api, actor);
    await page.goto("/governance?tab=approvals&review=7");
    const command = page.getByText("/system identity set name=north-new", { exact: true });
    const start = button(page, reviewing ? "Approve" : "Release approved change");
    const safe = button(page, reviewing ? "Reject" : "Withdraw");
    const reason = page.getByRole("textbox", { name: "Decision reason" });
    await expect(command).toBeVisible();
    if (reviewing) await reason.fill("Checked target");
    await expect(start).toBeEnabled();
    for (const mismatch of [false, true]) {
      await button(page, "Close").press("Enter");
      const deliver = api.holdInspection(7);
      try {
        const request = page.waitForRequest("**/api/governance/reviews/7");
        await button(page, "Inspect change").press("Enter");
        await request;
        if (reviewing) await reason.fill("Checked target");
        await expect(page.getByText("Checking the snapshot…", { exact: true })).toBeVisible();
        await expect(command).toHaveCount(0);
        await expect(safe).toBeEnabled();
        await expect(start).toBeDisabled();
        await start.evaluate((element: HTMLButtonElement) => element.click());
        await expect(page.getByRole("alertdialog")).toHaveCount(0);
        if (mismatch) api.setInspectionError(7, 409);
      } finally {
        deliver();
      }
      if (mismatch) {
        await expect(page.getByText(/The snapshot no longer matches/)).toBeVisible();
        await expect(start).toBeDisabled();
        await expect(command).toHaveCount(0);
      } else {
        await expect(command).toBeVisible();
        await expect(start).toBeEnabled();
      }
      expect(api.writes).toEqual([]);
    }
  });
}

test("an open release confirmation cannot start a change during a recheck", async ({ page }) => {
  const api = createTransport("approved");
  await signIn(page, api, "requester");
  await page.goto("/governance?tab=approvals&review=7");
  const release = button(page, "Release approved change");
  await expect(release).toBeEnabled();
  await release.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Release this exact change?" });
  const confirm = dialog.getByRole("button", { name: "Start approved change" });
  await expect(confirm).toBeEnabled();
  for (const mismatch of [false, true]) {
    const deliver = api.holdInspection(7);
    try {
      // Exercise the application's normal refetch-on-focus subscription.
      const request = page.waitForRequest("**/api/governance/reviews/7");
      await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
      await request;
      await expect(confirm).toBeDisabled();
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
      await confirm.evaluate((element: HTMLButtonElement) => element.click());
      await expect(dialog).toBeVisible();
      if (mismatch) api.setInspectionError(7, 409);
    } finally {
      deliver();
    }
    if (mismatch) {
      await expect(dialog).toBeHidden();
      await expect(page.getByText(/The snapshot no longer matches/)).toBeVisible();
      await expect(release).toBeDisabled();
      await expect(button(page, "Withdraw")).toBeEnabled();
    } else {
      await expect(confirm).toBeEnabled();
    }
    expect(api.writes).toEqual([]);
  }
});

for (const actor of ["reviewer", "requester"] as const) {
  const reviewing = actor === "reviewer";
  const action = reviewing ? "approve" : "release";
  test(`a slow ${action} response accepts only one decision despite repeated activation`, async ({
    page,
  }) => {
    const api = createTransport(reviewing ? "pending" : "approved");
    await signIn(page, api, actor);
    await page.goto("/governance?tab=approvals&review=7");
    const primary = button(page, reviewing ? "Approve" : "Release approved change");
    const alternative = button(page, reviewing ? "Reject" : "Withdraw");
    const reason = reviewing ? "Checked the proposal" : "";
    if (reviewing) await page.getByRole("textbox", { name: "Decision reason" }).fill(reason);
    await expect(primary).toBeEnabled();
    if (!reviewing) await primary.press("Enter");
    const submit = reviewing ? primary : button(page, "Start approved change");
    await expect(submit).toBeEnabled();
    expect(api.writes).toEqual([]);

    const expected = [{ actor, path: "/api/governance/decision", body: { id: 7, action, reason } }];
    const pending = page.getByText("Submitting decision…", { exact: true });
    const deliver = api.holdDecision(7);
    try {
      // Same-task activations precede React's disabled-state commit. Then
      // exercise native key repeat and reactivation while the POST is held.
      await submit.focus();
      await submit.evaluate((el: HTMLButtonElement) => {
        el.click();
        el.click();
        el.click();
      });
      await expect.poll(() => api.writes).toEqual(expected);
      await expect(pending).toBeVisible();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(primary).toBeDisabled();
      await expect(alternative).toBeDisabled();
      await page.keyboard.down("Enter");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await page.keyboard.press("Enter");
      await primary.evaluate((el: HTMLButtonElement) => {
        el.click();
        el.click();
      });
      await expect(pending).toBeVisible();
      await expect(primary).toBeDisabled();
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(page.getByText(reviewing ? /^pending · Expires/i : /^approved · Expires/i)).toBeVisible();
      expect(api.writes).toEqual(expected);
    } finally {
      deliver();
    }
    await expect(pending).toHaveCount(0);
    await expect(page.getByText(reviewing ? /^approved · Expires/i : /^released\s*$/i)).toBeVisible();
    await expect(primary).toHaveCount(0);
    await page.goto("/changes/4");
    await expect(
      page.getByRole("link", { name: `Approval #7 · ${reviewing ? "approved" : "released"}` }),
    ).toBeVisible();
    await expect(
      page.getByText(reviewing ? /The requester must release this change/ : /Verification passed/),
    ).toBeVisible();
    expect(api.writes).toEqual(expected);
  });
}

const requestCard = (page: Page, id: number) =>
  page
    .getByRole("heading", { name: new RegExp(`^#${id} · Script job`) })
    .locator('xpath=ancestor::*[contains(@class, "glass-panel")][1]');
// Moves within the app, as its own links do. A page load would start afresh.
const visit = (page: Page, path: string) => page.evaluate((to) => history.pushState(null, "", to), path);

for (const actor of ["reviewer", "requester"] as const) {
  const reviewing = actor === "reviewer";
  const action = reviewing ? "approve" : "release";
  test(`an unfinished ${action} keeps only that request locked while moving around`, async ({ page }) => {
    const api = createTransport(reviewing ? "pending" : "approved");
    api.addRequest();
    await signIn(page, api, actor);
    await page.goto("/governance?tab=approvals&review=7");
    const main = page.getByRole("main");
    const first = requestCard(page, 7);
    const second = requestCard(page, 8);
    const reason = page.getByRole("textbox", { name: "Decision reason" });
    const primary = button(page, reviewing ? "Approve" : "Release approved change");
    const alternative = button(page, reviewing ? "Reject" : "Withdraw");
    if (reviewing) await reason.fill("Checked the proposal");
    await expect(primary).toBeEnabled();
    const finish = api.queueDecision(7);
    const sent = {
      actor,
      path: "/api/governance/decision",
      body: { id: 7, action, reason: reviewing ? "Checked the proposal" : "" },
    };
    const inspect = async (card: Locator) => {
      await card.getByRole("button", { name: "Inspect change" }).press("Enter");
      await expect(card.getByText("Branch names", { exact: true })).toBeVisible();
    };
    const locked = async (label = "Submitting decision…") => {
      await expect(first.getByText(reviewing ? /^pending · Expires/i : /^approved · Expires/i)).toBeVisible();
      await expect(first.getByText(label, { exact: true })).toBeVisible();
      for (const control of [primary, alternative]) {
        await expect(control).toBeDisabled();
        await control.evaluate((element: HTMLButtonElement) => element.click());
      }
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
    };
    let inbox: (() => void) | undefined;
    try {
      await primary.press("Enter");
      if (!reviewing) await button(page, "Start approved change").press("Enter");
      await expect.poll(() => api.writes).toEqual([sent]);
      await locked();

      // Close and reopen, change the filter, open another tab, leave the page.
      await first.getByRole("button", { name: "Close" }).press("Enter");
      await inspect(first);
      await locked();
      await button(page, reviewing ? "Needs my review" : "My requests").press("Enter");
      await locked();
      await button(page, "Findings").press("Enter");
      await expect(first).toHaveCount(0);
      await button(page, "Approvals").press("Enter");
      await inspect(first);
      await locked();
      await visit(page, "/changes");
      await expect(page.getByRole("heading", { name: "Runbooks & changes" })).toBeVisible();
      await visit(page, "/governance?tab=approvals");
      await inspect(first);
      await locked();
      expect(api.writes).toEqual([sent]);

      // The other request can still be decided, which also refreshes the inbox.
      await inspect(second);
      await expect(main.getByText("Submitting decision…")).toHaveCount(0);
      if (reviewing) await reason.fill("Not this week");
      await alternative.press("Enter");
      await expect(second).toHaveCount(0);
      const other = {
        actor,
        path: "/api/governance/decision",
        body: reviewing
          ? { id: 8, action: "reject", reason: "Not this week" }
          : { id: 8, action: "withdraw", reason: "" },
      };
      expect(api.writes).toEqual([sent, other]);
      await inspect(first);
      await locked();

      // Confirmed while on another page. The inbox copy from before the
      // decision must not unlock it on return.
      await visit(page, "/changes");
      await expect(page.getByRole("heading", { name: "Runbooks & changes" })).toBeVisible();
      inbox = api.holdInbox();
      const reply = page.waitForResponse("**/api/governance/decision");
      finish();
      await (await reply).finished();
      await visit(page, "/governance?tab=approvals&review=7");
      await expect(first.getByText("Branch names", { exact: true })).toBeVisible();
      await locked("Decision saved. Updating your inbox…");
      inbox();
      await expect(first.getByText(reviewing ? /^approved · Expires/i : /^released\s*$/i)).toBeVisible();
      await expect(main.getByText("Decision saved. Updating your inbox…")).toHaveCount(0);
      await expect(primary).toHaveCount(0);
      expect(api.writes).toEqual([sent, other]);
      expect(
        await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state])),
      ).not.toMatch(/approval-decisions|Checked the proposal/);
    } finally {
      finish();
      inbox?.();
    }
  });
}

for (const away of ["another request", "another page"]) {
  test(`a refusal that arrives while on ${away} is still shown and unlocks the request`, async ({ page }) => {
    const api = createTransport("pending");
    api.addRequest();
    await signIn(page, api, "reviewer");
    await page.goto("/governance?tab=approvals&review=7");
    const main = page.getByRole("main");
    const reason = page.getByRole("textbox", { name: "Decision reason" });
    await reason.fill("Checked the proposal");
    api.loseDecision(7, "refused");
    const finish = api.queueDecision(7);
    try {
      await button(page, "Approve").press("Enter");
      await expect(main.getByText("Submitting decision…")).toBeVisible();
      if (away === "another page") {
        await visit(page, "/changes");
        await expect(page.getByRole("heading", { name: "Runbooks & changes" })).toBeVisible();
      } else {
        await requestCard(page, 8).getByRole("button", { name: "Inspect change" }).press("Enter");
        await expect(reason).toBeEnabled();
        await reason.fill("Still reading");
      }
    } finally {
      finish();
    }
    const refusal = main.getByRole("alert").filter({
      hasText: "Request #7: Your decision was not saved. Request closed or expired.",
    });
    if (away === "another page") await visit(page, "/governance?tab=approvals");
    await expect(refusal).toBeVisible();
    if (away === "another request") {
      // News about one request must not interrupt typing in another.
      await expect(reason).toBeFocused();
      await expect(reason).toHaveValue("Still reading");
    }
    await requestCard(page, 7).getByRole("button", { name: "Inspect change" }).press("Enter");
    await expect(reason).toBeEnabled();
    await reason.fill("Checked again");
    await expect(button(page, "Approve")).toBeEnabled();
    expect(api.writes).toHaveLength(1);
    await button(page, "Approve").press("Enter");
    await expect(requestCard(page, 7).getByText(/^approved · Expires/i)).toBeVisible();
    await expect(refusal).toHaveCount(0);
    expect(api.writes).toHaveLength(2);
    await fitsPage(page);
  });
}

test("a confirmation lost while on another page is explained on return", async ({ page }) => {
  const api = createTransport("pending");
  await signIn(page, api, "reviewer");
  await page.goto("/governance?tab=approvals&review=7");
  const main = page.getByRole("main");
  await page.getByRole("textbox", { name: "Decision reason" }).fill("Checked the proposal");
  api.loseDecision(7, "reply");
  const finish = api.queueDecision(7);
  let inbox: (() => void) | undefined;
  try {
    await button(page, "Approve").press("Enter");
    await expect(main.getByText("Submitting decision…")).toBeVisible();
    await visit(page, "/changes");
    await expect(page.getByRole("heading", { name: "Runbooks & changes" })).toBeVisible();
    inbox = api.holdInbox();
    const failed = page.waitForEvent("requestfailed");
    finish();
    await failed;
    await visit(page, "/governance?tab=approvals&review=7");
    await expect(main.getByRole("heading", { name: "We can’t tell if request #7 was approved" })).toBeVisible();
    await expect(button(page, "Approve")).toBeDisabled();
    inbox();
    await expect(
      main.getByText("Request #7 is now approved. Your decision was not sent again."),
    ).toBeVisible();
    expect(api.writes).toHaveLength(1);
  } finally {
    finish();
    inbox?.();
  }
});

for (const [actor, action, loss] of [
  ["reviewer", "approve", "reply"],
  ["reviewer", "reject", "gateway"],
  ["requester", "release", "reply"],
  ["requester", "withdraw", "reply"],
] as const) {
  test(`a lost ${action} confirmation (${loss}) is checked without deciding twice`, async ({ page }) => {
    const api = createTransport(actor === "reviewer" ? "pending" : "approved");
    await signIn(page, api, actor);
    const requests: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/api/governance")) requests.push(`${request.method()} ${pathname}`);
    });
    await page.goto("/governance?tab=approvals&review=7");
    const main = page.getByRole("main");
    const labels = { approve: "Approve", reject: "Reject", release: "Release approved change", withdraw: "Withdraw" };
    const state = { approve: "approved", reject: "rejected", release: "released", withdraw: "withdrawn" }[action];
    const decision = button(page, labels[action]);
    const reason = actor === "reviewer" ? "Checked the proposal" : "";
    if (reason) await page.getByRole("textbox", { name: "Decision reason" }).fill(reason);
    await expect(decision).toBeEnabled();
    api.loseDecision(7, loss);
    await decision.press("Enter");
    if (action === "release") await button(page, "Start approved change").press("Enter");

    const unknown = main.getByRole("heading", { name: `We can’t tell if request #7 was ${state}` });
    const outcome = main.getByRole("alert").filter({ hasText: `We can’t tell if request #7 was ${state}` });
    await expect(outcome).toBeFocused();
    await expect(outcome).toBeInViewport();
    await expect(main.getByText("The change may already be running.", { exact: false })).toHaveCount(
      action === "release" ? 1 : 0,
    );
    const expected = [{ actor, path: "/api/governance/decision", body: { id: 7, action, reason } }];
    expect(api.writes).toEqual(expected);

    // Locked, including after the request is closed and opened again and after
    // visiting another page.
    const locked = async () => {
      await expect(main.getByText("Check the status of your last decision before deciding again.")).toBeVisible();
      await expect(decision).toBeDisabled();
      await decision.evaluate((element: HTMLButtonElement) => element.click());
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
    };
    await locked();
    await button(page, "Close").press("Enter");
    await button(page, "Inspect change").press("Enter");
    await locked();

    // A failed check keeps the question open and the page in place.
    const check = button(page, "Check status");
    api.setInboxDown(true);
    await check.press("Enter");
    await expect(main.getByText("Could not check the status. Nothing was sent.", { exact: false })).toBeVisible();
    await expect(unknown).toBeVisible();
    await locked();
    api.setInboxDown(false);

    requests.length = 0;
    await check.press("Enter");
    const answer = main.getByText(`Request #7 is now ${state}. Your decision was not sent again.`);
    await expect(answer).toBeVisible();
    await expect(main.locator("#approval-outcome-7 :focus")).toHaveCount(1);
    await expect(unknown).toHaveCount(0);
    await expect(check).toHaveCount(0);
    await expect(main.getByText(new RegExp(`^${state}(\\s*$| · Expires)`, "i"))).toBeVisible();
    await expect(decision).toHaveCount(0);
    expect(requests).toEqual(["GET /api/governance"]);
    expect(api.writes).toEqual(expected);
    await fitsPage(page);
  });
}

test("a decision that never arrived can be sent again only after a check", async ({ page }) => {
  const api = createTransport("pending");
  await signIn(page, api, "reviewer");
  await page.goto("/governance?tab=approvals&review=7");
  const main = page.getByRole("main");
  const approve = button(page, "Approve");
  await page.getByRole("textbox", { name: "Decision reason" }).fill("Checked the proposal");
  api.loseDecision(7, "request");
  await approve.press("Enter");
  await expect(main.getByRole("heading", { name: "We can’t tell if request #7 was approved" })).toBeVisible();
  await expect(approve).toBeDisabled();

  // Leaving the page does not unlock it. The first inbox read is not proof.
  const visit = (path: string) => page.evaluate((to) => history.pushState(null, "", to), path);
  await visit("/changes");
  await expect(page.getByRole("heading", { name: "Runbooks & changes" })).toBeVisible();
  await visit("/governance?tab=approvals&review=7");
  await expect(main.getByRole("heading", { name: "We can’t tell if request #7 was approved" })).toBeVisible();
  await expect(main.getByText("Branch names", { exact: true })).toBeVisible();
  await expect(approve).toBeDisabled();
  await expect(page.getByRole("textbox", { name: "Decision reason" })).toBeDisabled();
  expect(api.writes).toHaveLength(1);

  await button(page, "Check status").press("Enter");
  await expect(main.getByText(/^Request #7 is still pending\. Your decision had not been recorded/)).toBeVisible();
  const reason = page.getByRole("textbox", { name: "Decision reason" });
  await expect(reason).toBeEnabled();
  expect(api.writes).toHaveLength(1);
  await reason.fill("Checked the proposal");
  await approve.press("Enter");
  await expect(main.getByText(/^approved · Expires/i)).toBeVisible();
  await expect(main.getByText(/^Request #7 is still pending/)).toHaveCount(0);
  expect(api.writes).toHaveLength(2);
});

test("a refused decision is reported as not saved and needs no check", async ({ page }) => {
  const api = createTransport("pending");
  await signIn(page, api, "reviewer");
  await page.goto("/governance?tab=approvals&review=7");
  const approve = button(page, "Approve");
  await page.getByRole("textbox", { name: "Decision reason" }).fill("Checked the proposal");
  api.loseDecision(7, "refused");
  await approve.press("Enter");
  await expect(page.getByText("Your decision was not saved. Request closed or expired.")).toBeVisible();
  await expect(button(page, "Check status")).toHaveCount(0);
  await expect(approve).toBeEnabled();
  expect(api.writes).toHaveLength(1);
});

for (const actor of ["reviewer", "requester"] as const) {
  test(`expiry blocks the ${actor} at the deadline, before the inbox reply`, async ({ page }) => {
    const reviewing = actor === "reviewer";
    const api = createTransport(reviewing ? "pending" : "approved");
    const deadline = Date.parse(api.expires);
    // Avoid landing on an ordinary 30-second inbox poll.
    await page.clock.install({ time: new Date(deadline - 112_000) });
    await signIn(page, api, actor);
    await page.goto("/governance?tab=approvals&review=7");
    const primary = button(page, reviewing ? "Approve" : "Release approved change");
    if (reviewing) await page.getByRole("textbox", { name: "Decision reason" }).fill("Checked target");
    await expect(primary).toBeEnabled();
    if (!reviewing) await primary.press("Enter");
    const start = reviewing ? primary : button(page, "Start approved change");
    await expect(start).toBeEnabled();
    await page.clock.pauseAt(new Date(deadline - 1_000));
    await page.clock.runFor(999);
    await expect(start).toBeEnabled();
    expect(api.writes).toEqual([]);

    const deliver = api.holdInbox();
    try {
      const refresh = page.waitForRequest("**/api/governance", { timeout: 5000 });
      await page.clock.runFor(1);
      await page.clock.resume();
      await refresh;
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(page.getByText(/The deadline for request #7 has passed/)).toBeVisible();
      await expect(primary).toBeDisabled();
      await primary.evaluate((el: HTMLButtonElement) => el.click());
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      expect(api.writes).toEqual([]);
      // Only the backend can authoritatively close the request.
      api.expireReview(7);
    } finally {
      deliver();
    }
    await expect(page.getByText("Request #7 expired. Submit a fresh request to proceed.")).toBeVisible();
    await expect(primary).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(api.writes).toEqual([]);
  });
}

// The inbox omits requests this account cannot see, exactly like IDs that never
// existed. The page must say the same for both and ask the server about neither.
const unavailable = (page: Page) => page.getByRole("heading", { name: "This request isn’t available to you" });
function countInspections(page: Page) {
  const paths: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/governance/reviews/")) paths.push(pathname);
  });
  return paths;
}

for (const link of ["999", "not-a-number", ""]) {
  test(`an approval link to "${link}" explains itself and leads to open approvals`, async ({ page }) => {
    const api = createTransport("pending");
    await signIn(page, api, "reviewer");
    const inspections = countInspections(page);
    await page.goto("/changes");
    await expect(page.getByRole("heading", { name: "Runbooks & changes" })).toBeVisible();
    await page.goto(`/governance?tab=approvals&review=${link}`);
    const main = page.getByRole("main");
    await expect(unavailable(page)).toBeVisible();
    await expect(main.getByText(/It may not exist, or your access may not include it/)).toBeVisible();
    // Neither unrelated requests nor the requested ID are shown with it.
    const request = main.getByRole("heading", { name: /^#7 · Script job/ });
    await expect(request).toHaveCount(0);
    await expect(main.getByText("No matching requests.")).toHaveCount(0);
    await expect(main.getByText("999")).toHaveCount(0);
    await fitsPage(page);

    await main.getByRole("link", { name: "View open approvals" }).press("Enter");
    await expect(page).toHaveURL("/governance?tab=approvals");
    await expect(unavailable(page)).toHaveCount(0);
    await expect(request).toBeVisible();
    await expect(button(page, "Open")).toBeFocused();
    expect(inspections).toEqual([]);
    await page.goBack();
    await expect(page).toHaveURL("/changes");
    expect(api.writes).toEqual([]);
  });
}

for (const { actor, label, href } of [
  { actor: "auditor", label: "View findings", href: "/governance?tab=findings" },
  { actor: "viewer", label: "Go to My fleet", href: "/" },
] as const) {
  test(`an approval link tells the ${actor} the same thing for a hidden and a missing request`, async ({
    page,
  }) => {
    const api = createTransport("pending");
    await signIn(page, api, actor);
    const inspections = countInspections(page);
    const main = page.getByRole("main");
    const seen = new Set<string>();
    // The audit log links without a tab. Request 7 exists; 999 does not.
    for (const link of ["tab=approvals&review=7", "review=7", "tab=approvals&review=999", "review=999"]) {
      await page.goto(`/governance?${link}`);
      await expect(unavailable(page)).toBeVisible();
      await expect(main.locator('button[aria-pressed="true"]')).toHaveCount(0);
      await expect(main.getByRole("link", { name: "View open approvals" })).toHaveCount(0);
      seen.add(await main.innerText());
    }
    expect(seen.size).toBe(1);
    await fitsPage(page);
    const next = main.getByRole("link", { name: label });
    await expect(next).toHaveAttribute("href", href);
    if (actor === "auditor") {
      const findings = button(page, "Findings");
      await next.press("Enter");
      await expect(page).toHaveURL(href);
      await expect(unavailable(page)).toHaveCount(0);
      await expect(findings).toHaveAttribute("aria-pressed", "true");
      await expect(findings).toBeFocused();
      // An address that names another tab still opens that tab.
      await page.goto("/governance?tab=history&review=7");
      await expect(button(page, "History")).toHaveAttribute("aria-pressed", "true");
      await expect(unavailable(page)).toHaveCount(0);
    }
    expect(inspections).toEqual([]);
    expect(api.writes).toEqual([]);
  });
}

test("an approval link waits for the current inbox before saying it is unavailable", async ({ page }) => {
  const api = createTransport("pending");
  await signIn(page, api, "reviewer");
  const inspections = countInspections(page);
  await page.goto("/governance?tab=approvals");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: /^#7 · Script job/ })).toBeVisible();
  const visit = (path: string) => page.evaluate((to) => history.pushState(null, "", to), path);
  await visit("/changes");
  await expect(page.getByRole("heading", { name: "Runbooks & changes" })).toBeVisible();
  const deliver = api.holdInbox();
  try {
    await visit("/governance?tab=approvals&review=999");
    await expect(main.getByText("Checking your inbox for this request…")).toBeVisible();
    await expect(unavailable(page)).toHaveCount(0);
  } finally {
    deliver();
  }
  await expect(unavailable(page)).toBeVisible();
  // Any filter leaves the notice, including the one links start on.
  await button(page, "All decisions").press("Enter");
  await expect(unavailable(page)).toHaveCount(0);
  await expect(main.getByRole("heading", { name: /^#7 · Script job/ })).toBeVisible();
  expect(inspections).toEqual([]);
});

test("an approval link to a closed request shows its outcome, not the notice", async ({ page }) => {
  const api = createTransport("completed");
  await signIn(page, api, "requester");
  const inspections = countInspections(page);
  await page.goto("/governance?tab=approvals&review=7");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: /^#7 · Script job/ })).toBeVisible();
  await expect(main.getByText(/^released\s*$/i)).toBeVisible();
  await expect(unavailable(page)).toHaveCount(0);
  await expect(button(page, "Inspect change")).toHaveCount(0);
  await expect(button(page, "Withdraw")).toHaveCount(0);
  expect(inspections).toEqual([]);
  expect(api.writes).toEqual([]);
});

test("recovery preserves evidence and creates a linked record needing a new approval", async ({ page }) => {
  const api = createTransport("completed");
  await signIn(page, api, "requester");
  await page.goto("/changes/4");
  await expect(page.getByText("Verification passed", { exact: false })).toBeVisible();
  await expect(page.getByText("success", { exact: true })).toBeVisible();
  await page.getByText("Reviewed path and differences").press("Enter");
  await expect(proposal(page)).toContainText("- name=north-old");
  await expect(proposal(page)).toContainText("+ name=north-new");
  await page.getByRole("link", { name: "Plan recovery" }).press("Enter");
  await expect(page).toHaveURL("/changes?recover=4");
  await expect(page.getByText(/A new approval is required/)).toBeVisible();
  await button(page, "Plan recovery").press("Enter");
  await expect(page.getByText(/never restores automatically/)).toBeVisible();
  await page.getByRole("textbox", { name: "node · text" }).fill("north-old");
  await button(page, "Preview recovery").press("Enter");
  await expect(proposal(page)).toBeFocused();
  await expect(proposal(page)).toContainText("- name=north-new");
  await expect(proposal(page)).toContainText("+ name=north-old");
  const recovery = { bookId: 8, sourceId: 4, values: { node: "north-old" } };
  expect(api.writes).toEqual([{ actor: "requester", path: "/api/orchestration/preview", body: recovery }]);
  await button(page, "Request recovery").press("Enter");
  await expect(page).toHaveURL("/changes/5");
  await expect(page.getByRole("heading", { name: "#5 · Branch names v1" })).toBeFocused();
  await page.reload();
  await expect(page.getByRole("link", { name: "Approval #8 · pending" })).toBeVisible();
  await expect(page.getByText(/An independent reviewer must/)).toBeVisible();
  await fitsPage(page);
  const source = page.getByRole("link", { name: /Recovery of #4/ });
  await expect(source).toHaveAttribute("href", "/changes/4");
  await source.press("Enter");
  await expect(page.getByRole("link", { name: "Approval #7 · released" })).toBeVisible();
  expect(api.writes.slice(1)).toEqual([
    {
      actor: "requester",
      path: "/api/orchestration/submit",
      body: {
        ...recovery,
        fingerprint: "plan-8-north-old",
        overlapToken: "now-8-north-old",
        requestKey: expect.any(String),
      },
    },
  ]);
});

for (const home of ["Dashboard", "My fleet"]) {
  test(`${home}: Back returns to the opened action, or the nearest one after a decision`, async ({ page }) => {
    const api = createTransport("pending");
    await signIn(page, api, "reviewer");
    if (home === "My fleet")
      await page.route("**/api/auth/me", (route) =>
        route.fulfill({
          json: { id: 2, username: "reviewer", role: "operator", createdAt: api.expires, scoped: true, scopeOps: ["view", "review"] },
        }),
      );
    await page.route("**/api/routers", (route) => route.fulfill({ json: [] }));
    await page.route("**/api/fleet/setup", (route) => route.fulfill({ status: 503, json: {} }));
    await page.route("**/api/fleet/summary", (route) =>
      route.fulfill({
        json: {
          preferences: { days: 7, widgets: ["activity"] },
          counts: { prompts: 0, failures: 0, drift: 0, outages: 0, backups: 0, upgrades: 0 },
          active: 0, devices: 3, groups: 0, snippets: 0, knownFirmware: 0, protectedDevices: 0,
          trend: [], activity: [], frequent: [], upcoming: [],
        },
      }),
    );
    // Request 7 is the one the transport can decide. It is second on page 2.
    const ids = [101, 102, 103, 104, 105, 106, 7, 107, 108];
    const asked: string[] = [];
    await page.route("**/api/governance/actions?**", async (route) => {
      const wanted = new URL(route.request().url()).searchParams.get("page")!;
      asked.push(wanted);
      const open = ids.filter((id) => id !== 7 || !api.writes.length);
      const at = Math.min(Number(wanted), Math.ceil(open.length / 5));
      await route.fulfill({
        json: {
          items: open.slice((at - 1) * 5, at * 5).map((id) => ({ id, action: "review", subject: "job", expiresAt: api.expires })),
          page: at, pages: 2, total: open.length, attention: 0, checked: 0,
        },
      });
    });
    await page.goto("/");
    const actions = page.getByRole("region", { name: /^My next actions/ });
    const row = (id: number) => actions.getByRole("link", { name: new RegExp(`Request #${id}\\b`) });
    await button(page, "Next actions").press("Enter");
    await expect(actions.getByText("Page 2 of 2")).toBeVisible();
    await row(7).press("Enter");
    await expect(page).toHaveURL("/governance?tab=approvals&review=7");
    const reason = page.getByRole("textbox", { name: "Decision reason" });
    await expect(reason).toBeEnabled();

    let reads = asked.length;
    await page.evaluate(() => history.back());
    await expect(page).toHaveURL("/");
    await expect(row(7)).toBeFocused();
    await expect(row(7)).toBeInViewport();
    await expect(actions.getByText("Page 2 of 2")).toBeVisible();
    expect(asked.slice(reads)).toEqual(["2"]);

    await page.keyboard.press("Enter");
    await reason.fill("Checked the proposal");
    await button(page, "Approve").press("Enter");
    await expect(page.getByText(/^approved · Expires/i)).toBeVisible();
    reads = asked.length;
    await page.evaluate(() => history.back());
    await expect(row(107)).toBeFocused();
    await expect(row(107)).toBeInViewport();
    await expect(row(7)).toHaveCount(0);
    await expect(actions.getByRole("heading", { name: "My next actions (8)" })).toBeVisible();
    expect(asked.slice(reads)).toEqual(["2"]);
    expect(api.writes).toHaveLength(1);
    await fitsPage(page);
  });
}

// One browser, whichever account is signed in. The transport only knows its own
// accounts, so answer the account and home page reads from here.
async function operatorHome(page: Page, first: User | null) {
  const api = createTransport();
  await signIn(page, api, "viewer");
  const session = { me: first, next: first, deleted: false };
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) asked.push(`${request.method()} ${pathname}`);
  });
  const json = (path: string, body: () => unknown) =>
    page.route(path, (route) => route.fulfill({ json: body() }));
  await page.route("**/api/auth/me", (route) =>
    route.fulfill(session.me ? { json: session.me } : { status: 401, json: { error: "Not authenticated" } }),
  );
  await json("**/api/auth/login", () => {
    session.me = session.next;
    return { user: session.me, message: "Login successful" };
  });
  await json("**/api/auth/logout", () => {
    session.me = null;
    return { message: "Logged out" };
  });
  await json("**/api/sidebar-pins", () => ({ viewerId: session.me?.id, pins: [] }));
  await json("**/api/sidebar-sections", () => ({ viewerId: session.me?.id, sections: {} }));
  await json("**/api/routers", () =>
    session.me?.scopeOps?.length && !session.deleted
      ? [{ id: 1, name: "North", ipAddress: "192.0.2.1", operations: session.me.scopeOps }]
      : [],
  );
  await json("**/api/governance/actions?**", () => ({ items: [], page: 1, pages: 1, total: 0, attention: 0, checked: 0 }));
  await json("**/api/fleet/summary", () => ({
    preferences: { days: 7, widgets: [] },
    counts: { prompts: 0, failures: 0, drift: 0, outages: 0, backups: 0, upgrades: 0 },
    active: 0, devices: 3, groups: 0, snippets: 0, knownFirmware: 0, protectedDevices: 0,
    trend: [], activity: [], frequent: [], upcoming: [],
  }));
  const guide = page.getByRole("region", { name: /^(Pages you can open|No devices are assigned to you)$/ });
  return { session, asked, guide, toggle: button(page, "What can I do here?") };
}
const operator = (id: number, username: string, scopeOps?: string[]): User => ({
  id, username, role: "operator", createdAt: "2026-12-01T00:00:00Z",
  scoped: !!scopeOps, scopeOps, accessRevision: `${id}:${scopeOps}`,
});

test("operator guide: links follow access that is reduced, removed and given back", async ({ page }) => {
  await page.clock.install();
  const { session, asked, guide, toggle } = await operatorHome(page, operator(4, "viewer", ["view", "run"]));
  await page.goto("/");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(guide.getByRole("link")).toHaveCount(6);
  await fitsPage(page);
  await tab(page, guide.getByRole("link", { name: /^Devices/ }));
  await tab(page, guide.getByRole("link", { name: /^Topology/ }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/topology");
  await page.goBack();
  await expect(guide.getByRole("link", { name: /^Batch Jobs/ })).toBeVisible();

  // The account is read again every 15 seconds. A change reloads the page.
  session.me = operator(4, "viewer", ["view"]);
  await page.clock.runFor(16_000);
  await expect(page.getByText("1 assigned devices")).toBeVisible();
  await expect(guide).toHaveCount(0);
  await toggle.press("Enter");
  await expect(guide.getByRole("link")).toHaveText([/^Devices/, /^Topology/, /^Firmware inventory/, /^Account & Security/]);

  // Deleting the last device leaves the permission, so the account is unchanged.
  await toggle.press("Enter");
  await expect(guide).toHaveCount(0);
  session.deleted = true;
  await page.clock.runFor(16_000);
  await expect(page.getByText("0 assigned devices")).toBeVisible();
  await expect(guide).toContainText("Tell an administrator your username, viewer,");
  await expect(guide.getByRole("link")).toHaveCount(4);
  session.deleted = false;
  await page.clock.runFor(16_000);
  await expect(page.getByText("1 assigned devices")).toBeVisible();
  await expect(guide).toHaveCount(0);

  session.me = operator(4, "viewer", []);
  await page.clock.runFor(16_000);
  await expect(guide.getByRole("heading", { name: "No devices are assigned to you" })).toBeVisible();
  await expect(guide).toContainText("Tell an administrator your username, viewer,");
  await expect(guide.getByRole("link")).toHaveText([/^Account & Security/]);
  await fitsPage(page);

  session.me = operator(4, "viewer", ["view", "health"]);
  await page.clock.runFor(16_000);
  await expect(page.getByText("1 assigned devices")).toBeVisible();
  await expect(guide).toHaveCount(0);
  expect(asked.filter((request) => !request.startsWith("GET "))).toEqual([]);
  expect(asked).not.toContain("GET /api/fleet/setup");
});

test("operator guide: the next person on a shared browser sees only their own pages", async ({ page }) => {
  const { session, asked, guide, toggle } = await operatorHome(page, operator(5, "day-shift"));
  const signOut = async () => {
    const menu = button(page, "Open menu");
    if (await menu.isVisible()) await menu.press("Enter");
    await button(page, "Sign Out").press("Enter");
    await expect(page).toHaveURL("/login");
  };
  const signInAs = async (user: User) => {
    session.next = user;
    await page.getByLabel("Username", { exact: true }).fill(user.username);
    await page.getByLabel("Password", { exact: true }).fill("fixture-only");
    await button(page, "Sign In").press("Enter");
    await expect(page).toHaveURL("/");
  };
  await page.goto("/");
  await toggle.press("Enter");
  await expect(guide.getByRole("link")).toHaveCount(14);
  await expect(guide).toContainText("day-shift");
  await fitsPage(page);
  await signOut();
  await expect(guide).toHaveCount(0);

  await signInAs(operator(4, "night-shift", ["view"]));
  await expect(page.getByText("1 assigned devices")).toBeVisible();
  await expect(guide).toHaveCount(0);
  // Back passes the sign-in page to where the first person left the guide open.
  await page.goBack();
  await expect(page).toHaveURL("/login");
  await page.goBack();
  await expect(page).toHaveURL("/");
  expect(await page.evaluate(() => history.state.operatorGuide)).toMatchObject({ open: true });
  await expect(page.getByText("1 assigned devices")).toBeVisible();
  await expect(guide).toHaveCount(0);
  await toggle.press("Enter");
  await expect(guide.getByRole("link")).toHaveCount(4);
  await expect(guide).toContainText("night-shift");
  await expect(page.getByRole("main")).not.toContainText("day-shift");
  await signOut();

  await signInAs(operator(6, "new-starter", []));
  await expect(guide.getByRole("heading", { name: "No devices are assigned to you" })).toBeVisible();
  await expect(guide).toContainText("new-starter");
  await expect(guide.getByRole("link")).toHaveCount(1);
  expect(new Set(asked.filter((request) => !request.startsWith("GET ")))).toEqual(
    new Set(["POST /api/auth/logout", "POST /api/auth/login"]),
  );
  expect(asked).not.toContain("GET /api/fleet/setup");
});

test("setup: the checklist's pages lead back to it, and other visits do not", async ({ page }) => {
  const api = createTransport();
  await signIn(page, api, "reviewer");
  const evidence = { viewerId: 2, visible: true, protectedAccount: false, device: false, grouped: false, backup: false };
  let reads = 0;
  const json = (path: string, body: () => unknown) => page.route(path, (route) => route.fulfill({ json: body() }));
  // Pages outside the simulated runbook data only need to open here.
  await json("**/api/{groups,snippets,jobs,saved-views,credentials,credential-profiles,smart-groups}{,/**,?**}", () => []);
  await json("**/api/{groups-counts,routers/uptime,routers/check-reachability}", () => ({}));
  await json("**/api/jobs/resolve-count", () => ({ count: 1 }));
  await json("**/api/routers", () => [{ id: 1, name: "North", ipAddress: "192.0.2.1", sshPort: 22, sshUsername: "fixture", createdAt: api.expires }]);
  await json("**/api/governance/actions?**", () => ({ items: [], page: 1, pages: 1, total: 0, attention: 0, checked: 0 }));
  await json("**/api/fleet/setup", () => {
    reads++;
    return evidence;
  });
  await json("**/api/fleet/summary", () => ({
    preferences: { days: 7, widgets: [] },
    counts: { prompts: 0, failures: 0, drift: 0, outages: 0, backups: 0, upgrades: 0 },
    active: 0, devices: 3, groups: 0, snippets: 0, knownFirmware: 0, protectedDevices: 0,
    trend: [], activity: [], frequent: [], upcoming: [],
  }));
  const main = page.getByRole("main");
  const checklist = main.getByRole("region", { name: "Setup checklist" });
  const heading = checklist.getByRole("heading", { name: "Setup checklist" });
  const step = checklist.getByRole("link", { name: /^Add your first device/ });
  const back = main.getByRole("link", { name: "Back to setup" });
  const devices = main.getByRole("heading", { name: "Devices", exact: true });

  // From the menu, Devices is an ordinary page.
  await page.goto("/");
  await expect(checklist).toBeVisible();
  const menu = button(page, "Open menu");
  if (await menu.isVisible()) await menu.press("Enter");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Devices" }).press("Enter");
  await expect(devices).toBeVisible();
  await expect(back).toHaveCount(0);
  await page.goBack();

  await step.press("Enter");
  await expect(page).toHaveURL("/routers");
  await expect(back).toBeInViewport({ ratio: 1 });
  evidence.device = true;
  const before = reads;
  await back.press("Enter");
  await expect(page).toHaveURL("/");
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(checklist).toContainText("1 of 4 complete");
  expect(reads).toBe(before + 1);
  await tab(page, button(page, "Refresh status"));

  // Going on to a job keeps its own warning about unsaved edits.
  await step.press("Enter");
  await expect(back).toBeVisible();
  await main.getByRole("checkbox", { name: "Select North" }).press("Space");
  await button(page, "Run job").press("Enter");
  await expect(page).toHaveURL("/jobs/new");
  await expect(back).toHaveCount(0);
  const name = main.getByPlaceholder(/^e\.g\./).first();
  await name.fill("Half finished");
  const dialog = page.getByRole("alertdialog", { name: "Discard unsaved job changes?" });
  await page.evaluate(() => history.back());
  await dialog.getByRole("button", { name: "Stay" }).press("Enter");
  await expect(name).toHaveValue("Half finished");
  await page.evaluate(() => history.back());
  await dialog.getByRole("button", { name: "Discard" }).press("Enter");
  await expect(page).toHaveURL("/routers");
  await expect(back).toBeVisible();

  // Hidden while away: focus its button, and never open it.
  evidence.visible = false;
  if (test.info().project.use.hasTouch) await back.tap();
  else await back.click();
  await expect(button(page, "Show setup checklist")).toBeFocused();
  await expect(checklist).toHaveCount(0);
  await fitsPage(page);
  expect(api.writes).toEqual([]);
});

test("backup coverage: repeated failures fit the page and state their dates", async ({ page }) => {
  const api = createTransport();
  await signIn(page, api, "requester");
  const asked: string[] = [];
  const device = (id: number, failedAttempts: number, failedDays: number) => ({
    id, name: id === 1 ? "Harbour office core switch" : `Site ${id}`, freshness: "current", latestFailed: id === 1,
    lastSuccessId: id * 10, lastSuccessAt: "2029-12-30T04:00:00Z",
    attemptId: id === 1 ? 11 : id * 10, attemptAt: id === 1 ? "2029-12-31T04:00:00Z" : "2029-12-30T04:00:00Z",
    failedAttempts, failedDays, openBackup: "none",
  });
  await page.route("**/api/backups/coverage?**", (route) => {
    const p = new URL(route.request().url()).searchParams;
    const [status, zone] = [p.get("status"), p.get("zone")];
    asked.push(`${status} ${zone}`);
    const items = [device(1, 1204, 7), device(2, 1, 1), device(3, 0, 0)].filter((d) => status !== "repeated" || d.failedDays > 1);
    const counts = { total: 3, current: 3, overdue: 0, never: 0, failed: 1, repeated: 1 };
    return route.fulfill({
      json: {
        complete: true, asOf: "2029-12-31T10:00:00Z", overall: counts, group: "all", status, page: 1, pages: 1,
        days: { zone, first: "2029-12-25", last: "2029-12-31" }, total: items.length, items,
        groups: [{ key: "ungrouped", name: "Ungrouped", counts }],
      },
    });
  });
  await page.goto("/backups?tab=coverage");
  const main = page.getByRole("main");
  const devices = main.getByRole("list", { name: "Matching devices" }).getByRole("listitem");
  await expect(devices).toHaveCount(3);
  await expect(devices.nth(1)).toContainText("Last 7 days: 1 failed attempt on 1 day");
  await expect(devices.nth(2)).not.toContainText("Last 7 days");
  await fitsPage(page);
  await main.getByLabel("Status").selectOption({ label: "Failed on 2+ days" });
  await expect(devices).toHaveCount(1);
  await expect(devices).toContainText("Last 7 days: 1,204 failed attempts on 7 days");
  await expect(main.getByText(/covers Dec 25 to Dec 31, 2029 \(.+\), including today/)).toBeVisible();
  await expect(main.getByRole("heading", { name: "Devices", exact: true })).toBeFocused();
  await fitsPage(page);
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(asked).toEqual([`all ${zone}`, `repeated ${zone}`]);
  expect(api.writes).toEqual([]);
});

test("backup coverage: selected devices start only after the question is accepted", async ({ page }) => {
  const api = createTransport();
  await signIn(page, api, "requester");
  const long = "Harbour-office-core-switch-with-a-very-long-inventory-name-on-the-second-floor";
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1, name: i ? `Site ${i + 1}` : long, freshness: "current", latestFailed: false,
    lastSuccessId: i + 1, lastSuccessAt: "2029-12-30T04:00:00Z", attemptId: i + 1, attemptAt: "2029-12-30T04:00:00Z",
    failedAttempts: 0, failedDays: 0, openBackup: ["running", "waiting"][i] ?? "none",
  }));
  const counts = { total: 12, current: 12, overdue: 0, never: 0, failed: 0, repeated: 0 };
  await page.route("**/api/backups/coverage?**", (route) =>
    route.fulfill({
      json: {
        complete: true, asOf: "2029-12-31T10:00:00Z", overall: counts, group: "all", status: "all", page: 1, pages: 1,
        days: { zone: new URL(route.request().url()).searchParams.get("zone"), first: "2029-12-25", last: "2029-12-31" },
        total: 12, items, groups: [{ key: "ungrouped", name: "Ungrouped", counts }],
      },
    }),
  );
  const runs: unknown[] = [];
  let lost = false;
  await page.route("**/api/backups/run", (route) => {
    runs.push(route.request().postDataJSON());
    return lost ? route.abort() : route.fulfill({ status: 202, json: { message: "Accepted", targeted: 12 } });
  });
  await page.goto("/backups?tab=coverage");
  const main = page.getByRole("main");
  const question = page.getByRole("alertdialog");
  const all = main.getByRole("checkbox", { name: "Select all 12 on this page" });
  const start = main.getByRole("button", { name: /^Back up/ });
  await expect(start).toBeDisabled();
  await all.focus();
  await page.keyboard.press("Space");
  await expect(all).toBeChecked();
  await expect(main.getByRole("checkbox", { name: `Select ${long}` })).toBeChecked();
  const devices = main.getByRole("list", { name: "Matching devices" }).getByRole("listitem");
  await expect(devices.nth(0)).toContainText("Backup running");
  await expect(devices.nth(1)).toContainText("Backup waiting");
  await expect(devices.filter({ hasText: /Backup (waiting|running)/ })).toHaveCount(2);
  await fitsPage(page);
  await expect(start).toHaveText("Back up 12 devices");
  await start.press("Enter");
  await expect(question.getByRole("heading", { name: "Back up 12 devices now?" })).toBeVisible();
  await expect(question.getByRole("listitem")).toHaveCount(12);
  await expect(question).toContainText("2 of these devices already have a backup waiting or running.");
  const named = question.getByRole("listitem");
  await expect(named.nth(0)).toHaveText(`${long}Backup running`);
  await expect(named.nth(1)).toHaveText("Site 2Backup waiting");
  await expect(named.nth(2)).toHaveText("Site 3");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  // Both answers stay on screen under a long list, and long names wrap.
  for (const name of ["Cancel", "Start backups"])
    await expect(question.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  for (const box of [question, question.getByRole("list")])
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(start).toBeFocused();
  expect(runs).toEqual([]);

  await start.press("Enter");
  await question.getByRole("button", { name: "Start backups" }).press("Enter");
  const started = main.getByRole("status").filter({ hasText: "Backups started for 12 devices" });
  await expect(started).toBeFocused();
  await expect(started).toBeInViewport();
  await expect(started).toContainText("This does not mean that they worked.");
  await expect(all).not.toBeChecked();
  await expect(start).toBeDisabled();
  await fitsPage(page);

  lost = true;
  await main.getByRole("checkbox", { name: "Select Site 2", exact: true }).click();
  await start.click();
  await expect(question).toContainText("This device already has a backup waiting or running.");
  await question.getByRole("button", { name: "Start backup" }).click();
  await expect(main.getByRole("alert")).toContainText("We can’t tell if these backups started");
  await main.getByRole("button", { name: "Refresh" }).click();
  await expect(main.getByRole("listitem").first()).toBeVisible();
  await expect(main.getByRole("alert")).toBeVisible();
  await fitsPage(page);
  expect(runs).toEqual([{ routerIds: items.map((d) => d.id) }, { routerIds: [2] }]);
  expect(api.writes).toEqual([]);
});

test("run backup: chosen devices with an open backup are named before the start", async ({ page }) => {
  const api = createTransport();
  await signIn(page, api, "requester");
  const long = "Harbour-office-core-switch-with-a-very-long-inventory-name-on-the-second-floor";
  const devices = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: i ? `Site ${i + 1}` : long, ipAddress: `192.0.2.${i + 1}` }));
  await page.route("**/api/routers", (route) => route.fulfill({ json: devices }));
  await page.route("**/api/groups", (route) => route.fulfill({ json: [{ id: 5, name: "Branches" }] }));
  await page.route("**/api/backups?**", (route) => route.fulfill({ json: { total: 0, items: [] } }));
  let readable = false;
  await page.route("**/api/backups/open", (route) =>
    readable
      ? route.fulfill({
          json: {
            complete: true,
            items: devices.slice(0, 8).map(({ id, name }) => ({
              id, name, openBackup: id === 1 ? "waiting" : "running", groupIds: id === 1 ? [] : [5],
            })),
          },
        })
      : route.fulfill({ status: 503, json: { error: "Backup queue unavailable. Try again." } }),
  );
  const runs: unknown[] = [];
  await page.route("**/api/backups/run", (route) => {
    runs.push(route.request().postDataJSON());
    return route.fulfill({ status: 202, json: { message: "Accepted", targeted: 8 } });
  });
  await page.goto("/backups");
  await button(page, "Run Backup").click();
  const dialog = page.getByRole("dialog");
  const start = dialog.getByRole("button", { name: "Start Backup" });
  const fits = async () => {
    for (const box of [dialog, ...(await dialog.getByRole("list").all())])
      expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  };
  await expect(start).toBeDisabled();
  await dialog.getByRole("checkbox", { name: long }).press("Space");
  await expect(dialog.getByRole("status")).toContainText("We can’t tell if this device already has a backup waiting or running.");
  await expect(start).toBeEnabled();
  await fits();

  readable = true;
  await dialog.getByRole("button", { name: "Check again" }).press("Enter");
  await expect(dialog.getByRole("status")).toHaveText(
    "This device already has a backup waiting or running. If you start, it gets another one.",
  );
  await dialog.getByRole("checkbox", { name: "Branches" }).press("Space");
  await expect(dialog.getByRole("status")).toContainText("8 of these devices already have a backup waiting or running.");
  const open = dialog.getByRole("list", { name: "Devices with a backup waiting or running" }).getByRole("listitem");
  await expect(open).toHaveCount(8);
  await expect(open.nth(0)).toHaveText(`${long}Backup waiting`);
  await expect(open.nth(1)).toHaveText("Site 2Backup running");
  await fits();
  // The button is still reachable under the list, and it sends every target.
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(runs).toEqual([]);
  await start.press("Enter");
  await expect(dialog).toHaveCount(0);
  expect(runs).toEqual([{ routerIds: [1], groupIds: [5] }]);
  expect(api.writes).toEqual([]);
});

test("upgrade start: a lost confirmation is never an invitation to start it again", async ({ page }) => {
  const api = createTransport();
  await signIn(page, api, "reviewer");
  const long = "Harbour-office-core-switch-with-a-very-long-inventory-name-on-the-second-floor";
  const devices = [long, "Site 2"].map((name, i) => ({ id: i + 1, name, ipAddress: `192.0.2.${i + 1}` }));
  await page.route("**/api/routers", (route) => route.fulfill({ json: devices }));
  await page.route("**/api/groups", (route) => route.fulfill({ json: [{ id: 5, name: "Branches" }] }));
  const sent: unknown[] = [];
  const runs: unknown[] = [];
  await page.route("**/api/upgrades", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: runs });
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) return route.fulfill({ status: 409, json: { error: "private" } });
    // Accepted, but the connection drops before the reply arrives.
    runs.push({
      id: 9, name: "Started after all", status: "running", preBackup: true, totalTasks: 2, completedTasks: 0,
      failedTasks: 0, createdAt: new Date().toISOString(),
    });
    return route.abort("connectionreset");
  });
  await page.goto("/upgrades");
  // As if both devices were chosen on the Devices page.
  await page.evaluate(() => history.replaceState({ actorId: 2, deviceTargets: [1, 2] }, ""));
  await page.reload();
  const dialog = page.getByRole("dialog");
  const start = dialog.getByRole("button", { name: "Confirm & Start Upgrades" });
  await start.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("No upgrade was started");
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText("Selected devices (2)")).toBeVisible();
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  await start.dblclick();
  await expect(dialog).toHaveCount(0);
  const main = page.getByRole("main");
  const notice = main.getByRole("alert");
  await expect(notice).toContainText("We can’t tell if this upgrade started");
  await expect(notice).toContainText(`${long}, Site 2`);
  await expect(notice).toBeFocused();
  await expect(notice.getByRole("link", { name: "Approvals & compliance" })).toHaveAttribute("href", "/governance");
  await expect(main.getByText("Started after all")).toBeVisible();
  await fitsPage(page);
  const body = { routerIds: [1, 2], groupIds: [], preBackup: true };
  expect(sent).toEqual([body, body]);

  await page.reload();
  await expect(main.getByText("Started after all")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect(api.writes).toEqual([]);
});

test("backup history: pages, versions and a comparison keep their place", async ({ page }) => {
  const api = createTransport();
  await signIn(page, api, "requester");
  await page.route("**/api/routers", (route) => route.fulfill({ json: [{ id: 1, name: "East gateway" }] }));
  // Record 130 is the newest, one per minute.
  const record = (id: number) => ({
    id, routerId: 1, routerName: "East gateway", routerIp: "192.0.2.1", kind: "scheduled",
    status: id % 10 ? "success" : "failed", sizeBytes: 2048, contentHash: "x",
    createdAt: new Date(Date.UTC(2030, 0, 1, 0, id)).toISOString(),
  });
  const compared: string[] = [];
  await page.route("**/api/backups**", (route) => {
    const { searchParams: p } = new URL(route.request().url());
    const offset = Number(p.get("offset"));
    return route.fulfill({
      json: { total: 130, items: Array.from({ length: Math.min(50, 130 - offset) }, (_, i) => record(130 - offset - i)) },
    });
  });
  await page.route("**/api/backups/*", (route) => {
    const { pathname, searchParams: p } = new URL(route.request().url());
    if (pathname.endsWith("/diff")) {
      compared.push(`${p.get("fromId")} ${p.get("toId")}`);
      return route.fulfill({
        json: { fromId: 1, toId: 2, addedLines: 1, removedLines: 0, identical: false, diff: "@@ -1 +1,2 @@\n line\n+added" },
      });
    }
    const id = Number(pathname.split("/").at(-1));
    return route.fulfill({ json: { ...record(id), content: `Saved configuration ${id}` } });
  });
  await page.goto("/backups?device=1");
  const main = page.getByRole("main");
  await button(page, "Next").press("Enter");
  await expect(main.getByText("51–100 of 130 records")).toBeVisible();
  await expect(main.getByRole("heading", { name: "Saved versions and attempts" })).toBeFocused();
  await expect(main.getByRole("heading", { name: "Saved versions and attempts" })).toBeInViewport();
  await button(page, "Next").press("Enter");
  await expect(main.getByText("101–130 of 130 records")).toBeVisible();
  await fitsPage(page);

  const open = button(page, "Open backup 3 for East gateway");
  for (const leave of [() => page.keyboard.press("Escape"), () => page.evaluate(() => history.back())]) {
    await open.press("Enter");
    await expect(page.getByText("Saved configuration 3")).toBeVisible();
    await expect(page).toHaveURL("/backups?device=1&page=3&backup=3");
    await leave();
    await expect(page).toHaveURL("/backups?device=1&page=3");
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport();
  }

  await page.getByRole("checkbox", { name: /\(#3\) to compare/ }).press("Space");
  // The comparison bar must not cover the pager at the end of the page.
  await button(page, "Previous").scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await button(page, "Previous").click();
  await expect(main.getByText("51–100 of 130 records")).toBeVisible();
  await page.getByRole("checkbox", { name: /\(#77\) to compare/ }).press("Space");
  const bar = main.getByRole("region", { name: "Versions to compare" });
  await expect(bar).toContainText("2 versions selected");
  await fitsPage(page);
  await button(page, "Compare Selected").press("Enter");
  await expect(page.getByText("+1 additions")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "Compare Selected")).toBeFocused();
  expect(compared).toEqual(["3 77"]);
  expect(api.writes).toEqual([]);
});

test("scheduler: a time opens its page and focuses the first run inside the list", async ({ page }) => {
  await signIn(page, createTransport(), "requester");
  await page.addInitScript(() => localStorage.setItem("scheduler.view", "calendar"));
  const asked: string[] = [];
  await page.route("**/api/schedules/calendar?**", async (route) => {
    const p = new URL(route.request().url()).searchParams;
    asked.push(`${p.get("page")} ${p.get("time")}`);
    const [year, month, day] = ["year", "month", "day"].map((key) => Number(p.get(key)));
    const time = p.get("time");
    const at = time ? (time > "23:50" ? 10 : 9) : Number(p.get("page"));
    await route.fulfill({
      json: {
        year, month, day, zone: p.get("zone"), schedulerZone: "UTC", pageSize: 30, page: at, pages: 10,
        total: 288, dayTotal: 288,
        counts: Array.from({ length: new Date(year, month, 0).getDate() }, (_, i) => (i + 1 === day ? 288 : 0)),
        entries: Array.from({ length: at === 10 ? 18 : 30 }, (_, i) => ({
          scheduleId: 1, scheduleName: "Heartbeat", jobName: "Collect status",
          datetime: new Date(Date.UTC(year, month - 1, day, 0, ((at - 1) * 30 + i) * 5)).toISOString(),
        })),
        ...(time && { jump: { from: `2030-01-01T${time}:00.000Z`, clock: "once", index: at === 9 ? 25 : undefined } }),
      },
    });
  });
  await page.goto("/scheduler");
  const main = page.getByRole("main");
  const time = main.getByLabel("Go to time");
  await time.fill("22:02");
  await time.press("Enter");
  const row = main.getByRole("listitem").filter({ hasText: "22:05:00" });
  await expect(row).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 0.9 });
  await expect(main.getByText("9 / 10")).toBeVisible();
  await fitsPage(page);
  await time.fill("23:56");
  await button(page, "Go").press("Enter");
  await expect(main.getByText("No runs start at or after this time. Showing the last ones of the day.")).toBeVisible();
  await expect(button(page, "Go")).toBeFocused();
  expect(asked).toEqual(["1 null", "null 22:02", "null 23:56"]);
  await fitsPage(page);
});

test("calendar: Back and the return link restore the day, filter, page and row", async ({ page }) => {
  const api = createTransport("pending");
  await signIn(page, api, "requester");
  const rows = Array.from({ length: 45 }, (_, i) => ({
    // The last row is the record the transport knows, far down page 2.
    id: i === 44 ? 4 : 101 + i,
    title: "Branch names",
    version: 1,
    state: "review",
    paused: false,
    deviceCount: 1,
    due: new Date(2030, 2, 31, 12).toISOString(),
  }));
  const asked: string[] = [];
  await page.route("**/api/orchestration/calendar?**", async (route) => {
    const { searchParams } = new URL(route.request().url());
    const [month, day, at] = [searchParams.get("month"), searchParams.get("day"), Number(searchParams.get("page"))];
    asked.push([month, day, at, searchParams.get("q")].join(" "));
    await route.fulfill({
      json: {
        month,
        day: day ? Number(day) : undefined,
        page: at,
        pages: 2,
        total: rows.length,
        counts: [...Array(27).fill(0), rows.length],
        changes: rows.slice((at - 1) * 30, at * 30),
      },
    });
  });
  await page.goto("/changes?view=Calendar");
  const main = page.getByRole("main");
  const filter = main.getByRole("searchbox", { name: "Filter by title or change number" });
  const day = main.getByRole("button", { name: "Day 28, 45 changes" });
  const month = main.getByRole("region", { name: "Change calendar" }).getByRole("heading", { level: 2 });
  const before = await month.textContent();
  await button(page, "Previous month").press("Enter");
  await expect(month).not.toHaveText(before!);
  const chosen = (await month.textContent())!;
  await filter.fill("branch");
  await day.press("Enter");
  await button(page, "Next page").press("Enter");
  await expect(main.getByText("Page 2 of 2")).toBeVisible();
  const row = main.getByRole("link", { name: /^#4 · Branch names v1/ });
  await row.press("Enter");

  const back = main.getByRole("link", { name: "← Back to calendar" });
  for (const goBack of [() => back.press("Enter"), () => page.evaluate(() => history.back())]) {
    await expect(page).toHaveURL("/changes/4");
    await expect(back).toBeVisible();
    await fitsPage(page);
    const reads = asked.length;
    await goBack();
    await expect(page).toHaveURL("/changes?view=Calendar");
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    await expect(month).toHaveText(chosen);
    await expect(filter).toHaveValue("branch");
    await expect(day).toHaveAttribute("aria-pressed", "true");
    await expect(main.getByText("Page 2 of 2")).toBeVisible();
    expect(asked.slice(reads)).toEqual([expect.stringMatching(/^\d{4}-\d{2} 28 2 branch$/)]);
    await fitsPage(page);
    await page.keyboard.press("Enter");
  }
  await expect(page).toHaveURL("/changes/4");
  expect(api.writes).toEqual([]);
});

test("topology: list all 151 devices and restore the map at 150", async ({ page }) => {
  const api = createTransport("empty", largeInventory());
  await signIn(page, api, "requester");
  await page.goto("/topology");
  const main = page.getByRole("main");
  const map = main.getByRole("region", { name: /^Site map/ });
  const notice = main.getByText("Showing the list. Narrow the selection to 150 devices for the map.");
  const connections = main.locator("p").filter({ hasText: "↔" });
  const backbone = "Router 001 ↔ Router 151 · Backbone";

  // Phones default to List. Request Map explicitly on every viewport.
  await button(page, "Map").press("Enter");
  await expect(main.getByRole("status")).toHaveText("151 devices · 3 documented connections");
  await expect(notice).toBeVisible();
  await expect(map).toHaveCount(0);
  // Only inventory rows include addresses; endpoint links must not count.
  const rows = main.getByRole("link", { name: /192\.0\.2\./ });
  await expect(rows).toHaveCount(151);
  await expect(rows.last()).toHaveAttribute("href", "/routers/151");
  await expect(rows.last()).toContainText("Router 151");
  await rows.last().scrollIntoViewIfNeeded();
  await expect(rows.last()).toBeInViewport();
  await expect(connections).toHaveText([
    backbone,
    "Router 001 ↔ Switch 075 · West uplink",
    "Switch 075 ↔ Router 151 · East uplink",
  ]);

  const search = main.getByRole("textbox", { name: "Search inventory" });
  await search.focus();
  await page.keyboard.type("Router");
  await expect(main.getByRole("status")).toHaveText("150 devices · 1 documented connections");
  await expect(map).toBeVisible();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Router");
  await expect(notice).toHaveCount(0);
  await expect(map.getByRole("link")).toHaveCount(150);
  await expect(map.getByRole("link", { name: /^Router 151/ })).toHaveAttribute("href", "/routers/151");
  await expect(main.getByRole("link", { name: /^Switch 075/ })).toHaveCount(0);
  await expect(connections).toHaveText([backbone]);
  await expect(map.locator("svg path")).toHaveCount(1);
  expect(api.writes).toEqual([]);
});

for (const view of ["Map", "List"]) {
  test(`topology ${view}: long sites, proposal filtering and keyboard navigation`, async ({ page }) => {
    const api = createTransport("completed");
    await signIn(page, api, "requester");
    await page.goto("/changes/4");
    await page.getByText("Reviewed path and differences").press("Enter");
    await page.getByRole("link", { name: "Locate these devices" }).press("Enter");
    await expect(page).toHaveURL("/topology?devices=1");
    const main = page.getByRole("main");
    const affected = main.getByRole("checkbox", { name: /Affected only · this proposal/ });
    await expect(affected).toBeChecked();
    await expect(main.getByRole("status")).toHaveText("1 devices · 0 documented connections");
    await expect(main.getByText(/Trunk A/)).toHaveCount(0);
    await affected.press("Space");
    await expect(affected).toBeFocused();
    await expect(main.getByRole("status")).toHaveText("3 devices · 1 documented connections");
    await expect(main.getByText(/Trunk A/)).toBeVisible();
    const site = main.getByRole("combobox", { name: "Site", exact: true });
    await site.selectOption({ label: longSite });
    await expect(main.getByRole("status")).toHaveText("2 devices · 1 documented connections");
    await expect(main.getByRole("heading", { name: "Yard" })).toHaveCount(0);
    const map = button(page, "Map");
    const list = button(page, "List");
    await map.press("Enter");
    await expect(map).toBeFocused();
    await tab(page, list);
    if (view === "List") await page.keyboard.press("Space");
    await expect(button(page, view)).toHaveAttribute("aria-pressed", "true");
    await tab(page, affected);
    const region = main.getByRole("region", { name: /^Site map/ });
    if (view === "Map") await tab(page, region);
    else await expect(region).toHaveCount(0);

    const heading = main.getByRole("heading", { name: longSite, exact: true });
    const north = main.getByRole("link", { name: /North.*192\.0\.2\.1.*Affected/ });
    const south = main.getByRole("link", { name: /South.*192\.0\.2\.2/ });
    await expect(heading).toBeVisible();
    await fitsPage(page);
    expect(await site.evaluate((s) => s.getBoundingClientRect().right <= innerWidth)).toBe(true);
    expect(
      await heading.evaluate(
        (h) => h.scrollWidth <= h.clientWidth + 1 && h.scrollHeight <= h.clientHeight + 1,
      ),
    ).toBe(true);
    await expect
      .poll(async () => {
        const [label, device] = await Promise.all([heading.boundingBox(), north.boundingBox()]);
        return label && device && label.y + label.height <= device.y + 1;
      })
      .toBe(true);
    await tab(page, north);
    await tab(page, south);
    await expect(south).toHaveAttribute("href", "/routers/2");
    await tab(page, north, true);
    await expect(north).toHaveAttribute("href", "/routers/1");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/routers/1");
    await expect(main.getByRole("heading", { name: "North", exact: true })).toBeVisible();
    expect(api.writes).toEqual([]);
  });
}

for (const view of ["Map", "List"]) {
  test(`topology ${view}: Back restores the filters, view and keyboard position`, async ({ page }) => {
    const api = createTransport("empty", largeInventory());
    await signIn(page, api, "requester");
    await page.goto("/topology");
    const main = page.getByRole("main");
    const search = main.getByRole("textbox", { name: "Search inventory" });
    const site = main.getByRole("combobox", { name: "Site", exact: true });
    const health = main.getByRole("combobox", { name: "Health", exact: true });
    const row = (n: number) => main.getByRole("link", { name: new RegExp(`Router ${n}.*192\\.0\\.2\\.${n}`) });
    await search.fill("Router 1");
    await site.selectOption("Lab");
    await health.selectOption("reachable");
    await button(page, view).press("Enter");
    await expect(main.getByRole("status")).toHaveText("52 devices · 0 documented connections");

    // Far enough down to need scrolling in both views.
    await row(140).press("Enter");
    await expect(page).toHaveURL("/routers/140");
    await expect(main.getByRole("heading", { name: "Router 140", exact: true })).toBeVisible();
    await page.evaluate(() => history.back());
    const restored = async () => {
      await expect(page).toHaveURL("/topology");
      await expect(search).toHaveValue("Router 1");
      await expect(site).toHaveValue("Lab");
      await expect(health).toHaveValue("reachable");
      await expect(button(page, view)).toHaveAttribute("aria-pressed", "true");
      await expect(main.getByRole("status")).toHaveText("52 devices · 0 documented connections");
    };
    await restored();
    await expect(row(140)).toBeFocused();
    await expect(row(140)).toBeInViewport();
    await tab(page, row(141));
    await fitsPage(page);

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/routers/141");
    // A new visit starts clean and does not change the first one.
    await page.keyboard.press("Control+k");
    await page.getByPlaceholder("Search pages…").fill("Topology");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/topology");
    await expect(search).toHaveValue("");
    await expect(main.getByRole("status")).toHaveText("151 devices · 3 documented connections");
    await page.evaluate(() => history.go(-2));
    await restored();
    await expect(row(141)).toBeFocused();
    expect(api.writes).toEqual([]);
  });
}

test("topology: Back keeps an unchecked proposal filter, and its link still starts checked", async ({ page }) => {
  const api = createTransport("completed");
  await signIn(page, api, "requester");
  await page.goto("/topology?devices=1");
  const main = page.getByRole("main");
  const affected = main.getByRole("checkbox", { name: /Affected only · this proposal/ });
  await expect(affected).toBeChecked();
  await affected.press("Space");
  await expect(main.getByRole("status")).toHaveText("3 devices · 1 documented connections");
  const north = main.getByRole("link", { name: /North.*192\.0\.2\.1/ });
  await north.press("Enter");
  await expect(main.getByRole("heading", { name: "North", exact: true })).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL("/topology?devices=1");
  await expect(affected).not.toBeChecked();
  await expect(north).toBeFocused();
  await page.goto("/changes/4");
  await page.getByText("Reviewed path and differences").press("Enter");
  await page.getByRole("link", { name: "Locate these devices" }).press("Enter");
  await expect(affected).toBeChecked();
  await expect(main.getByRole("status")).toHaveText("1 devices · 0 documented connections");
});

for (const view of ["Map", "List"]) {
  test(`topology ${view}: a refresh drops a changed device with its connections`, async ({ page }) => {
    await page.clock.install();
    const api = createTransport("empty", ringInventory());
    await signIn(page, api, "requester");
    let reads = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/orchestration/topology") reads++;
    });
    await page.goto("/topology");
    const main = page.getByRole("main");
    const health = main.getByRole("combobox", { name: "Health", exact: true });
    const connections = main.locator("p").filter({ hasText: "↔" });
    const paths = main.getByRole("region", { name: /^Site map/ }).locator("svg path");
    // Only inventory entries include addresses; endpoint links do not.
    const devices = main.getByRole("link", { name: /192\.0\.2\./ });
    const last = main.getByRole("link", { name: /Node 4.*192\.0\.2\.4/ });
    await health.selectOption("reachable");
    await button(page, view).press("Enter");
    const north = "Node 1 ↔ Node 2 · North side";
    const west = "Node 1 ↔ Node 4 · West side";
    const before = async () => {
      await expect(main.getByRole("status")).toHaveText("4 devices · 4 documented connections");
      await expect(devices).toHaveCount(4);
      await expect(connections).toHaveText([
        north,
        "Node 2 ↔ Node 3 · East side",
        "Node 3 ↔ Node 4 · South side",
        west,
      ]);
      await expect(paths).toHaveCount(view === "Map" ? 4 : 0);
    };
    await before();
    // This device comes after the one that will disappear, so it moves up.
    await last.focus();

    api.setTopology(ringInventory("stale"));
    await before();
    expect(reads).toBe(1);
    await page.clock.runFor(30_000);

    await expect(main.getByRole("status")).toHaveText("3 devices · 2 documented connections");
    await expect(devices).toHaveText([/Node 1/, /Node 2/, /Node 4/]);
    await expect(main.getByRole("link", { name: /Node 3/ })).toHaveCount(0);
    await expect(connections).toHaveText([north, west]);
    await expect(paths).toHaveCount(view === "Map" ? 2 : 0);
    await expect(health).toHaveValue("reachable");
    await expect(button(page, view)).toHaveAttribute("aria-pressed", "true");
    await expect(last).toBeFocused();
    expect(reads).toBe(2);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/routers/4");
    await expect(main.getByRole("heading", { name: "Node 4", exact: true })).toBeVisible();
    expect(api.writes).toEqual([]);
  });
}
