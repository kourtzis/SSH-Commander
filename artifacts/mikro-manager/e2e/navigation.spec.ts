import { expect, test, type Page } from "@playwright/test";

// The real router and sidebar run against isolated data. No account, server
// session, background job, or connection to a network device is required.
async function fixtures(
  page: Page,
  role: "operator" | "admin",
  waiting: number,
) {
  const createdAt = "2026-01-01T00:00:00.000Z";
  const responses: Record<string, unknown> = {
    "/api/sidebar-pins": { viewerId: 1, pins: [] },
    "/api/jobs": [],
    "/api/groups": [],
    "/api/snippets": [],
    "/api/fleet/inbox": {items: [], unread: 0},
    "/api/auth/me": {
      id: 1,
      username: `test-${role}`,
      role,
      canTerminal: true,
      createdAt,
    },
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
    const first = drawer.getByRole("button", { name: /View changelog/ });
    const last = drawer.getByRole("button", { name: "Close", exact: true });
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
