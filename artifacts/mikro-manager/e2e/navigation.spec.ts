import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import Excel from "exceljs";

// The real router and sidebar run against isolated data. No account, server
// session, background job, or connection to a network device is required.
type Saved = Record<number, Record<string, boolean>>;
async function fixtures(
  page: Page,
  role: "operator" | "admin",
  waiting: number,
  // Menu sections by account. Two browsers can share one server.
  saved: Saved = {},
) {
  const createdAt = "2026-01-01T00:00:00.000Z";
  const account = (id: number, role: "operator" | "admin") =>
    ({ id, username: `test-${role}`, role, canTerminal: true, createdAt });
  const session: { me: ReturnType<typeof account> | null } = { me: account(1, role) };
  const responses: Record<string, unknown> = {
    "/api/sidebar-pins": { viewerId: 1, pins: [] },
    "/api/jobs": [],
    "/api/groups": [],
    "/api/snippets": [],
    "/api/fleet/inbox": {items: [], unread: 0},
    "/api/tasks/parked": Array.from({ length: waiting }, (_, i) => ({
      taskId: i + 1,
    })),
    "/api/routers": [
      {
        id: 42,
        name: "Example router",
        sshUsername: "operator",
        ipAddress: "192.0.2.42",
        sshPort: 22,
      },
    ],
    "/api/jobs/17": {
      id: 17,
      name: "Example job",
      status: "completed",
      createdAt,
      completedAt: createdAt,
      autoConfirm: true,
      tasks: [],
      totalTasks: 0,
      completedTasks: 0,
      failedTasks: 0,
      scriptCode: "",
    },
  };
  await page.route("**/api/**", (route) => {
    const key = new URL(route.request().url()).pathname;
    if (key === "/api/routers/check-reachability") return route.fulfill({json:{}});
    if (key === "/api/jobs/resolve-count") return route.fulfill({json:{count:1}});
    if (key === "/api/sidebar-pins" && route.request().method() === "PUT") {
      responses[key] = route.request().postDataJSON();
      return route.fulfill({ json: responses[key] });
    }
    if (key === "/api/auth/me")
      return route.fulfill(session.me ? { json: session.me } : { status: 401, json: { error: "Not authenticated" } });
    if (key === "/api/auth/logout") {
      session.me = null;
      return route.fulfill({ json: { message: "Logged out" } });
    }
    if (key === "/api/auth/login") {
      session.me = account(2, "operator");
      return route.fulfill({ json: { user: session.me, message: "Login successful" } });
    }
    if (key === "/api/sidebar-sections" && session.me) {
      const { id } = session.me;
      if (route.request().method() === "PATCH") {
        const { viewerId, sections } = route.request().postDataJSON();
        if (viewerId !== id) return route.fulfill({ status: 403, json: { error: "Forbidden" } });
        const next = Object.entries({ ...saved[id], ...sections }).filter(([, open]) => open !== null);
        saved[id] = Object.fromEntries(next) as Saved[number];
      }
      return route.fulfill({ json: { viewerId: id, sections: saved[id] ?? {} } });
    }
    if (!(key in responses) || route.request().method() !== "GET")
      return route.abort();
    return route.fulfill({ json: responses[key] });
  });
  await page.route("https://fonts.**", (route) => route.abort());
}

// Match the sidebar's 768px breakpoint, not a project name or touch support:
// the 768px tablet has a touchscreen but uses the persistent sidebar.
function usesDrawer(page: Page) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Navigation checks require a fixed viewport");
  return viewport.width < 768;
}

async function openMenu(page: Page, phone: boolean, useTouch = false) {
  const trigger = page.getByRole("button", { name: /^Open menu/ });
  if (phone) {
    if (useTouch) await trigger.tap();
    else await trigger.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Main navigation" }),
    ).toBeVisible();
  } else {
    await expect(
      page.getByRole("complementary").getByRole("navigation", { name: "Main" }),
    ).toBeVisible();
    await expect(trigger).toBeHidden();
  }
  return page.getByRole("navigation", { name: "Main" });
}

test("Stay preserves job edits, and Back discards only after confirmation", async ({page}) => {
  await fixtures(page, "operator", 0);
  await page.goto("/jobs");
  await page.getByRole("link",{name:"New Job",exact:true}).click();
  const field = page.getByPlaceholder("e.g. Firmware Update Q3");
  await field.fill("Sample draft");
  const target = page.getByRole("checkbox", {name:/Example router/});
  await target.check();
  await field.focus();
  await page.evaluate(() => history.back());
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("button", {name:"Stay"})).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Sample draft");
  await expect(target).toBeChecked();
  await page.evaluate(() => history.back());
  await dialog.getByRole("button", {name:"Discard", exact:true}).click();
  await expect(page).toHaveURL("/jobs");
  await expect(page.getByRole("link",{name:"New Job",exact:true})).toBeVisible();
});

test("schedule edits after Save & Schedule survive Back, reload, menu and a failed save", async ({
  page,
  hasTouch,
}) => {
  const phone = usesDrawer(page);
  await fixtures(page, "admin", 0);
  const createdAt = "2026-01-01T00:00:00.000Z";
  const job = { id: 18, name: "Sample job", status: "scheduled", createdAt, tasks: [], targetRouterIds: [42], targetGroupIds: [] };
  const writes: { path: string; body: Record<string, unknown> }[] = [];
  let down = true;
  for (const path of ["/api/jobs", "/api/schedules"])
    await page.route(`**${path}`, (route) => {
      const saved = writes.some((write) => write.path === "/api/jobs") ? [job] : [];
      if (route.request().method() === "GET") return route.fulfill({ json: path === "/api/jobs" ? saved : [] });
      const body = route.request().postDataJSON();
      writes.push({ path, body });
      if (path === "/api/jobs") return route.fulfill({ json: job });
      if (down) return route.fulfill({ status: 503, json: { error: "Not saved" } });
      return route.fulfill({ json: { id: 5, enabled: true, runCount: 0, createdAt, ...body } });
    });
  const native: string[] = [];
  page.on("dialog", (dialog) => {
    native.push(dialog.type());
    void dialog.dismiss();
  });
  const press = async (name: string) => {
    const control = page.getByRole("button", { name, exact: true });
    if (hasTouch) await control.tap();
    else await control.press("Enter");
  };

  await page.goto("/jobs");
  await page.getByRole("link", { name: "New Job", exact: true }).click();
  await page.getByPlaceholder("e.g. Firmware Update Q3").fill("Sample job");
  await press("Add Code Block");
  await page.locator("main textarea").fill("sample");
  await page.getByRole("checkbox", { name: /Example router/ }).check();
  await press("Save & Schedule");
  await expect(page).toHaveURL("/scheduler/new?jobId=18");
  const name = page.getByPlaceholder("e.g. Nightly backup config push");
  await expect(name).toHaveValue("Schedule: Sample job");
  await page.reload();
  await expect(name).toHaveValue("Schedule: Sample job");
  expect(native).toEqual([]);

  await page.getByRole("button", { name: /^Recurring/ }).press("Enter");
  await page.getByRole("button", { name: /^Weekly/ }).press("Enter");
  await press("Sat");
  await press("Mon");
  const time = page.locator('main input[type="time"]');
  await time.fill("23:45");
  await time.focus();
  const dialog = page.getByRole("alertdialog");
  const kept = async () => {
    await expect(page).toHaveURL("/scheduler/new?jobId=18");
    await expect(time).toHaveValue("23:45");
    for (const [day, on] of [["Mon", false], ["Tue", true], ["Sat", true]] as const)
      await expect(page.getByRole("button", { name: day, exact: true })).toHaveClass(on ? /bg-primary / : /bg-black/);
  };
  await page.evaluate(() => history.back());
  await expect(dialog.getByRole("heading")).toHaveText("Discard unsaved schedule changes?");
  await expect(dialog.getByRole("button", { name: "Stay" })).toBeFocused();
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(time).toBeFocused();
  await kept();

  await page.evaluate(() => void setTimeout(() => location.reload()));
  await expect.poll(() => native).toEqual(["beforeunload"]);
  await kept();

  await openMenu(page, phone, hasTouch);
  const jobs = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Batch Jobs" });
  if (hasTouch) await jobs.tap();
  else await jobs.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await kept();
  await openMenu(page, phone, hasTouch);
  await press("Sign Out");
  await expect(dialog.getByRole("heading")).toHaveText("Discard schedule changes and sign out?");
  await press("Stay");
  await expect(dialog).toBeHidden();
  if (phone) await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await kept();

  await press("Create Schedule");
  await expect(page.getByText("Failed to create schedule", { exact: true })).toBeVisible();
  await page.evaluate(() => history.back());
  await dialog.getByRole("button", { name: "Stay" }).press("Enter");
  await expect(dialog).toBeHidden();
  await kept();
  down = false;
  await press("Create Schedule");
  await expect(page).toHaveURL("/scheduler");
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Scheduler", exact: true })).toBeVisible();
  expect(native).toEqual(["beforeunload"]);
  expect(writes.map((write) => write.path)).toEqual(["/api/jobs", "/api/schedules", "/api/schedules"]);
  expect(writes[2].body).toEqual(writes[1].body);
  expect(writes[2].body).toMatchObject({ jobId: 18, type: "weekly", daysOfWeek: [2, 3, 4, 5, 6], timeOfDay: "23:45" });
});

test("keyboard and touch: order pins, reload and restore the menu", async ({page, hasTouch}) => {
  const phone = usesDrawer(page);
  await fixtures(page, "operator", 2);
  await page.goto("/jobs/17");
  const nav = await openMenu(page, phone, hasTouch);
  const action = async (name: string) => {
    const control = page.getByRole("button", {name, exact: true});
    if (hasTouch) await control.tap();
    else await control.press("Enter");
  };
  await action("Pin pages");
  await action("Pin Devices");
  await action("Pin Batch Jobs");
  await action("Move Batch Jobs up");
  await expect(page.getByRole("button", {name:"Move Batch Jobs down"})).toBeFocused();
  await action("Save pins");
  const pins = nav.getByRole("region", {name: "Personal shortcuts"}).getByRole("link");
  await expect(pins).toHaveCount(2);
  await page.reload();
  await openMenu(page, phone, hasTouch);
  await expect(pins.first()).toHaveAttribute("href", "/jobs");
  await expect(pins.first().locator('[title="2 devices waiting for input"]')).toBeVisible();
  await expect(pins.last()).toHaveAttribute("href", "/routers");
  await action("Edit pinned pages");
  await action("Restore defaults");
  await action("Save pins");
  await expect(pins).toHaveCount(0);
  await expect(nav.locator('#nav-Automation a[href="/jobs"]')).toBeVisible();
});

test("menu sections follow the account to another browser, not the next person here", async ({
  page,
  browser,
  hasTouch,
}, info) => {
  const phone = usesDrawer(page);
  const saved: Saved = {};
  const sections = (on: Page) => {
    const nav = on.getByRole("navigation", { name: "Main" });
    const section = (name: string) => nav.getByRole("button", { name: new RegExp(name) });
    return {
      section,
      toggle: (name: string) => (hasTouch ? section(name).tap() : section(name).press("Enter")),
      expectOpen: async (expected: Record<string, boolean>) => {
        for (const [name, open] of Object.entries(expected))
          await expect(section(name)).toHaveAttribute("aria-expanded", String(open));
      },
      reset: on.getByRole("button", { name: "Reset menu sections" }),
    };
  };
  await fixtures(page, "admin", 3, saved);
  await page.goto("/jobs/17");
  await openMenu(page, phone, hasTouch);
  const here = sections(page);
  await here.expectOpen({ Fleet: true, Automation: true, Maintenance: true, Administration: false });
  await expect(here.reset).toHaveCount(0);
  await here.toggle("Fleet");
  await here.toggle("Administration");
  const chosen = { Fleet: false, Automation: true, Maintenance: true, Administration: true };
  await here.expectOpen(chosen);
  await expect.poll(() => saved[1]).toEqual({ fleet: false, administration: true });
  if (phone) {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await openMenu(page, phone, hasTouch);
    await here.expectOpen(chosen);
  }

  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: page.viewportSize(),
    hasTouch,
    serviceWorkers: "block",
  });
  const other = await context.newPage();
  await fixtures(other, "admin", 3, saved);
  await other.goto("/jobs/17");
  await openMenu(other, phone, hasTouch);
  const there = sections(other);
  await there.expectOpen(chosen);
  // A closed section still shows what is waiting, and a link into it opens it
  // without changing the saved choice.
  await there.toggle("Automation");
  await there.expectOpen({ ...chosen, Automation: false });
  const badge = '[title="3 devices waiting for input"]';
  await expect(there.section("Automation").locator(badge)).toBeVisible();
  await expect.poll(() => saved[1]?.automation).toBe(false);
  await other.goto("/jobs/17");
  await openMenu(other, phone, hasTouch);
  await there.expectOpen(chosen);
  expect(saved[1].automation).toBe(false);

  // Someone else signs in on the first browser.
  await page.getByRole("button", { name: "Sign Out" }).press("Enter");
  await expect(page).toHaveURL("/login");
  await page.getByLabel("Username", { exact: true }).fill("test-operator");
  await page.getByLabel("Password", { exact: true }).fill("sample");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/");
  await openMenu(page, phone, hasTouch);
  await here.expectOpen({ Fleet: true, Automation: true, Maintenance: true });
  await expect(here.section("Administration")).toHaveCount(0);
  expect(saved[2]).toBeUndefined();
  await here.toggle("Maintenance");
  await expect.poll(() => saved[2]).toEqual({ maintenance: false });
  expect(saved[1]).toEqual({ fleet: false, automation: false, administration: true });

  await there.reset.press("Enter");
  await there.expectOpen({ Fleet: true, Automation: true, Maintenance: true, Administration: false });
  await expect(there.section("Fleet")).toBeFocused();
  await expect(there.reset).toHaveCount(0);
  await expect.poll(() => saved[1]).toEqual({});
  expect(saved[2]).toEqual({ maintenance: false });
  await context.close();
});

test("sign-in labels stay visible while typing and Tab follows the form", async ({ page }) => {
  await fixtures(page, "operator", 0);
  let me: object | null = null;
  const sent: unknown[] = [];
  await page.route("**/api/auth/me", (route) =>
    route.fulfill(me ? { json: me } : { status: 401, json: { error: "Not authenticated" } }));
  await page.route("**/api/auth/login", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { totpRequired: true, message: "Two-factor code required" } });
  });
  await page.route("**/api/auth/totp/verify", (route) => {
    sent.push(route.request().postDataJSON());
    me = { id: 1, username: "test-operator", role: "operator", createdAt: "2026-01-01T00:00:00.000Z" };
    return route.fulfill({ json: { user: me, message: "Login successful" } });
  });
  // The label is what names the field, and it sits above it at every size.
  const labelled = async (name: string, autocomplete: string) => {
    const field = page.getByLabel(name, { exact: true });
    await expect(field).toHaveAttribute("autocomplete", autocomplete);
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    const label = (await page.getByText(name, { exact: true }).boundingBox())!;
    const box = (await field.boundingBox())!;
    expect(label.y + label.height).toBeLessThanOrEqual(box.y);
    expect(label.x).toBeGreaterThanOrEqual(0);
    expect(label.x + label.width).toBeLessThanOrEqual(box.x + box.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    return field;
  };

  await page.goto("/login");
  const username = await labelled("Username", "username");
  await username.focus();
  await page.keyboard.type("test-operator");
  await page.keyboard.press("Tab");
  const password = await labelled("Password", "current-password");
  await expect(password).toBeFocused();
  await page.keyboard.type("sample");
  await labelled("Username", "username");
  await labelled("Password", "current-password");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Sign In" })).toBeFocused();
  await page.keyboard.press("Enter");

  const code = await labelled("Verification or recovery code", "one-time-code");
  await expect(code).toBeFocused();
  await page.keyboard.type("abcde-12345");
  await labelled("Verification or recovery code", "one-time-code");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Verify" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Back to sign in" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/");
  expect(sent).toEqual([{ username: "test-operator", password: "sample" }, { code: "abcde-12345" }]);
});

test("device templates download blank, keep typed values and send nothing", async ({ page, hasTouch }) => {
  await fixtures(page, "admin", 0);
  const compared: unknown[] = [];
  await page.route("**/api/routers/import-preview", (route) => {
    const { routers } = route.request().postDataJSON();
    compared.push(routers);
    const results = routers.map(({ sourceRow }: { sourceRow: number }, index: number) => ({ index, sourceRow, status: "new" }));
    return route.fulfill({ json: { total: routers.length, created: 0, skipped: 0, failed: 0, results } });
  });
  await page.goto("/routers");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const columns = dialog.getByRole("list", { name: "Template columns" }).getByRole("listitem");
  await expect(columns).toHaveCount(6);
  await expect(columns.filter({ hasText: "Required" })).toHaveText([/^name/, /^ipAddress/]);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  const literal = ["007", "2001:db8::1", "0022", "+1e5", " =1+2 ", "1/2"];
  for (const type of ["XLSX", "CSV"]) {
    const writes: string[] = [];
    const watch = (request: { method(): string; url(): string }) => {
      if (request.method() !== "GET") writes.push(request.url());
    };
    page.on("request", watch);
    const started = page.waitForEvent("download");
    const control = dialog.getByRole("button", { name: `${type} template` });
    if (hasTouch) await control.tap();
    else await control.press("Enter");
    const download = await started;
    const name = `ssh-commander-devices.${type.toLowerCase()}`;
    expect(download.suggestedFilename()).toBe(name);
    await expect(dialog.getByRole("status")).toContainText("No devices were added");
    page.off("request", watch);
    expect(writes).toEqual([]);

    const blank = await readFile(await download.path());
    let filled = Buffer.concat([blank, Buffer.from(`${literal.join(",")}\r\n`)]);
    if (type === "XLSX") {
      const book = new Excel.Workbook();
      await book.xlsx.readFile(await download.path());
      const sheet = book.worksheets[0];
      expect(sheet.rowCount).toBe(1);
      expect(sheet.getCell("F10001").numFmt).toBe("@");
      sheet.getRow(2).values = literal;
      filled = Buffer.from(await book.xlsx.writeBuffer());
    }
    const input = dialog.getByLabel("Device spreadsheet");
    await input.setInputFiles({ name, mimeType: "", buffer: blank });
    await expect(dialog.getByRole("alert")).toContainText("No data rows found");
    await input.setInputFiles({ name, mimeType: "", buffer: filled });
    await expect(dialog.getByText("1 of 1 selected")).toBeVisible();
    // The comparison never includes the password column.
    const [device, ipAddress, sshPort, sshUsername, , description] = literal;
    expect(compared.pop()).toEqual([{ sourceRow: 2, name: device, ipAddress, sshPort, sshUsername, description }]);
    expect(compared).toEqual([]);
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
  }
});

test("the search button opens the page switcher and returns focus", async ({page, hasTouch}) => {
  const phone = usesDrawer(page);
  await fixtures(page, "operator", 0);
  await page.goto("/jobs/17");
  await expect(page.getByRole("heading", { name: "Example job" })).toBeVisible();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const switcher = page.getByRole("dialog", { name: "Jump to page" });
  const field = switcher.getByPlaceholder("Search pages…");
  const search = page.getByRole("button", { name: "Search pages" });
  const opener = phone ? page.getByRole("button", { name: "Open menu" }) : search;
  const openSearch = async () => {
    await openMenu(page, phone, hasTouch);
    if (hasTouch) await search.tap();
    else await search.click();
    await expect(field).toBeFocused();
    await expect(drawer).toHaveCount(0);
  };

  await openSearch();
  await page.keyboard.press("Escape");
  await expect(switcher).toBeHidden();
  await expect(opener).toBeFocused();

  await openSearch();
  await field.fill("schedules");
  await expect(switcher.getByRole("option")).toHaveText(["Scheduler"]);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/scheduler");
  await expect(switcher).toBeHidden();
  await expect(page.locator("main")).toBeFocused();
});

test("choosing a page closes the drawer, even when it is already open", async ({page, hasTouch}) => {
  test.skip(!usesDrawer(page), "Persistent sidebar at tablet and desktop widths");
  await fixtures(page, "operator", 0);
  await page.goto("/jobs/17");
  const job = page.getByRole("heading", { name: "Example job" });
  await expect(job).toBeVisible();
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  // The sheet backdrop is a separate, unlabelled portal beside the dialog.
  const overlay = page.locator("body > .fixed.inset-0[data-state]");
  const nav = page.getByRole("navigation", { name: "Main" });
  const devices = nav.getByRole("link", { name: "Devices", exact: true });
  const current = nav.locator("[aria-current]");
  const chooseDevices = async () => {
    await expect(overlay).toBeVisible();
    if (hasTouch) await devices.tap();
    else await devices.click();
    await expect(drawer).toHaveCount(0);
    await expect(overlay).toHaveCount(0);
    await expect(page).toHaveURL("/routers");
    await expect(page.getByRole("heading", { name: "Devices", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Example router", exact: true })).toBeVisible();
  };

  await openMenu(page, true, hasTouch);
  await expect(current).toHaveAttribute("href", "/jobs");
  await chooseDevices();
  await expect(job).toHaveCount(0);

  await openMenu(page, true, hasTouch);
  await expect(current).toHaveCount(1);
  await expect(devices).toHaveAttribute("aria-current", "page");
  // The address does not change here, so only the link itself can close it.
  await chooseDevices();
  await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
});

test("closing release notes returns to the drawer, then to the menu button", async ({page, hasTouch}) => {
  test.skip(!usesDrawer(page), "Persistent sidebar at tablet and desktop widths");
  await fixtures(page, "operator", 0);
  await page.goto("/jobs/17");
  const heading = page.getByRole("heading", { name: "Example job" });
  await expect(heading).toBeVisible();
  await openMenu(page, true, hasTouch);
  const drawer = page.getByRole("dialog", { name: "Main navigation" });
  const opener = drawer.getByRole("button", { name: /View changelog/ });
  const notes = page.getByRole("dialog", { name: "Changelog" });
  await opener.press("Enter");
  await expect(notes).toBeVisible();
  await expect(notes.locator(":focus")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(notes).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await expect(opener).toBeFocused();

  // Tab through the whole drawer and back round to the same button.
  let steps = 0;
  do {
    await page.keyboard.press("Tab");
    await expect(drawer.locator(":focus")).toHaveCount(1);
    steps++;
  } while (steps < 60 && !(await opener.evaluate((el) => el === document.activeElement)));
  await expect(opener).toBeFocused();
  expect(steps).toBeGreaterThan(5);

  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(page.locator("body > .fixed.inset-0[data-state]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
  await expect(page).toHaveURL("/jobs/17");
  await expect(heading).toBeVisible();
});

for (const role of ["admin", "operator"] as const) {
  test(`${role}: role links, keyboard disclosures and bookmarked pages`, async ({
    page,
    hasTouch,
  }) => {
    const phone = usesDrawer(page);
    await fixtures(page, role, 3);
    await page.goto("/routers/42/terminal");
    await expect(
      page.getByRole("heading", { name: /Example router/ }),
    ).toBeVisible();
    if (phone)
      await expect(
        page.getByRole("button", { name: /Open menu, 3 waiting/ }),
      ).toBeVisible();
    const nav = await openMenu(page, phone, hasTouch);
    const link = (name: string) => nav.getByRole("link", { name, exact: true });
    for (const name of ["Dashboard", "Alerts", "Devices", "Groups"])
      await expect(link(name)).toBeVisible();
    await expect(nav.locator("[aria-current]")).toHaveAttribute(
      "href",
      "/routers",
    );
    await expect(
      page.getByRole("link", { name: "Account & Security" }),
    ).toHaveAttribute("href", "/security");
    const admin = nav.getByRole("button", { name: /Administration/ });
    if (role === "admin") {
      await admin.press("Enter");
      for (const name of ["Credentials", "Terminals", "Users", "Audit Log"])
        await expect(link(name)).toBeVisible();
    } else {
      await expect(admin).toHaveCount(0);
      await expect(
        nav.locator(
          'a:is([href="/credentials"],[href="/admin/terminals"],[href="/users"],[href="/audit"])',
        ),
      ).toHaveCount(0);
    }
    const automation = nav.getByRole("button", { name: /Automation/ });
    const jobs = nav.getByRole("link", { name: /Batch Jobs/ });
    const badge = '[title="3 devices waiting for input"]';
    await expect(jobs.locator(badge)).toBeVisible();
    await automation.press("Space");
    await expect(automation).toBeFocused();
    await expect(automation).toHaveAttribute("aria-expanded", "false");
    await expect(automation.locator(badge)).toBeVisible();
    await expect(jobs).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(automation).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Tab");
    await expect(jobs).toBeFocused();
    await expect(jobs.locator(badge)).toBeVisible();
    await automation.press("Space");
    await nav.getByRole("button", { name: /Fleet/ }).press("Enter");
    await expect(link("Devices")).toBeHidden();

    // Deep links must reveal their own section even after an explicit collapse.
    await page.goto("/jobs/17");
    await expect(
      page.getByRole("heading", { name: "Example job" }),
    ).toBeVisible();
    await openMenu(page, phone);
    await expect(automation).toHaveAttribute("aria-expanded", "true");
    await expect(nav.locator("[aria-current]")).toHaveAttribute(
      "href",
      "/jobs",
    );
    await expect(jobs.locator(badge)).toBeVisible();
    await expect(link("Devices")).toBeHidden();
    await page.goto("/routers/42/terminal");
    await openMenu(page, phone);
    await expect(link("Devices")).toHaveAttribute("aria-current", "location");
  });

  test(`${role}: drawer traps focus and Escape returns it`, async ({
    page,
  }) => {
    test.skip(
      !usesDrawer(page),
      "Persistent sidebar at tablet and desktop widths",
    );
    await fixtures(page, role, 0);
    await page.goto("/routers/42/terminal");
    const trigger = page.getByRole("button", {
      name: "Open menu",
      exact: true,
    });
    await expect(trigger).toBeVisible();
    const nav = await openMenu(page, true);
    await expect(nav.locator('[title$="waiting for input"]')).toHaveCount(0);
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    const first = drawer.getByRole("button", { name: "Close", exact: true });
    const last = drawer.locator('a[href="https://itsf.tech"]');
    await expect(first).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(last).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(first).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test(`${role}: tablet rotation preserves the page and collapsed groups`, async ({
    page,
  }, info) => {
    test.skip(info.project.use.viewport?.width !== 768, "Tablet profile only");
    const portrait = { width: 767, height: 768 };
    await page.setViewportSize(portrait);
    await fixtures(page, role, 0);
    await page.goto("/jobs/17");
    const heading = page.getByRole("heading", { name: "Example job" });
    await expect(heading).toBeVisible();

    const trigger = page.getByRole("button", { name: "Open menu" });
    const drawer = page.getByRole("dialog", { name: "Main navigation" });
    // The sheet backdrop is a separate, unlabelled portal beside the dialog.
    const overlay = page.locator("body > .fixed.inset-0[data-state]");
    const desktop = page.getByRole("complementary");
    const nav = await openMenu(page, true);
    const fleet = nav.getByRole("button", { name: "Fleet" });
    const devices = nav.getByRole("link", { name: "Devices" });
    async function expectCollapsedFleet() {
      await expect(fleet).toHaveAttribute("aria-expanded", "false");
      await expect(devices).toBeHidden();
    }

    await expect(overlay).toBeVisible();
    await expect(devices).toBeVisible();
    await fleet.press("Space");
    await expectCollapsedFleet();
    await expect(fleet).toBeFocused();

    await page.setViewportSize({ width: 768, height: 767 });
    await openMenu(page, false);
    await expect(drawer).toBeHidden();
    await expect(overlay).toHaveCount(0);
    await expectCollapsedFleet();
    await expect(page).toHaveURL("/jobs/17");
    await expect(heading).toBeVisible();

    // Tab from the dismissed drawer, without forcing focus onto the sidebar.
    const focusedItem = desktop.locator("nav :focus");
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Tab");
      if (await focusedItem.count()) break;
    }
    await expect(focusedItem).toBeVisible();

    await page.setViewportSize(portrait);
    await expect(desktop).toBeHidden();
    await expect(trigger).toBeVisible();
    await expect(drawer).toBeHidden();
    await expect(overlay).toHaveCount(0);
    await expect(page).toHaveURL("/jobs/17");
    await openMenu(page, true);
    await expect(overlay).toBeVisible();
    await expectCollapsedFleet();
    await fleet.press("Enter");
    await expect(devices).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(overlay).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(page).toHaveURL("/jobs/17");
    await expect(heading).toBeVisible();
  });
}
