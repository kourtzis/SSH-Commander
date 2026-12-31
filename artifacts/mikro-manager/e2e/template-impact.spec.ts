import { expect, test, type Locator, type Page } from "@playwright/test";
import type { TemplateImpact } from "@workspace/api-client-react";

const createdAt = "2026-01-01T00:00:00.000Z";
const template = {
  id: 12,
  revision: 3,
  definition: {
    name: "Branch identity",
    scriptCode: "/system identity set name=north",
    inputs: [],
    targetRouterIds: [],
    targetGroupIds: [],
    autoConfirm: true,
    timeoutSeconds: 30,
    retryCount: 0,
    retryBackoffSeconds: 5,
    settings: {
      strategy: "staged",
      canary: 1,
      batchSize: 5,
      stopAt: 1,
      requireContinue: true,
      delaySeconds: 0,
      preBackup: false,
      validateContains: "",
      notify: "failures",
    },
  },
};
// 12 affected and 3 outdated versions, including a title without a line break.
function impact(page: number): TemplateImpact {
  const items = Array.from({ length: 15 }, (_, i) => ({
    id: 100 - i,
    title: i ? `Edge identity ${i}` : "W".repeat(90),
    version: 1,
    latest: i % 2 === 0,
    state: i < 12 ? ("affected" as const) : ("outdated" as const),
    templateRevision: i < 12 ? 3 : 2,
  }));
  return {
    templateId: 12,
    revision: 3,
    affected: 12,
    outdated: 3,
    unknown: 0,
    page,
    pages: 2,
    items: items.slice((page - 1) * 10, page * 10),
  };
}

async function open(page: Page) {
  const writes: string[] = [];
  const responses: Record<string, unknown> = {
    "/api/auth/me": { id: 1, username: "owner", role: "operator", createdAt },
    "/api/sidebar-pins": { viewerId: 1, pins: [] },
    "/api/fleet/inbox": { items: [], total: 0, unread: 0 },
    "/api/tasks/parked": [],
    "/api/job-templates": [template],
    "/api/groups-counts": {},
  };
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== "GET") {
      writes.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ json: { id: 12 } });
    }
    return route.fulfill({
      json:
        url.pathname === "/api/job-templates/impact"
          ? impact(Number(url.searchParams.get("page")))
          : (responses[url.pathname] ?? []),
    });
  });
  await page.goto("/jobs/templates");
  return writes;
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function tab(page: Page, target: Locator) {
  await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
}
async function fitsPage(page: Page) {
  const extra = await page
    .locator("main")
    .evaluate((main) =>
      Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth),
    );
  expect(extra).toBeLessThanOrEqual(1);
}

test("retirement impact is keyboard accessible and separate from the confirmation", async ({
  page,
  browserName,
}) => {
  // Safari's default Tab order skips links. Buttons are covered on all engines.
  const links = browserName !== "webkit";
  const writes = await open(page);
  await button(page, "Retire").press("Enter");
  await expect(page.getByRole("heading", { name: "Retire Branch identity · Revision 3" })).toBeFocused();
  const region = page.getByRole("region", { name: "Runbooks using this template" });
  await expect(region.getByText("12 runbook versions use revision 3.")).toBeVisible();
  await fitsPage(page);
  if (links) for (const link of await region.getByRole("link").all()) await tab(page, link);
  await tab(page, button(page, "Previous"));
  const next = button(page, "Next");
  await tab(page, next);
  await page.keyboard.press("Enter");
  await expect(region.getByText("Page 2 of 2")).toBeVisible();
  await expect(region.getByRole("region", { name: "Already outdated" }).getByRole("listitem")).toHaveCount(3);
  await expect(next).toBeFocused();
  await fitsPage(page);
  await tab(page, button(page, "Retire template"));
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page, "Retire template")).toBeFocused();
  await tab(page, button(page, "Back to templates"));
  await page.keyboard.press("Enter");
  await expect(button(page, "Retire")).toBeFocused();
  expect(writes).toEqual([]);
});

test("save impact sits between the edited settings and Save", async ({ page, browserName }) => {
  const writes = await open(page);
  await button(page, "Edit").press("Enter");
  const region = page.getByRole("region", { name: "Runbooks using this template" });
  await expect(region.getByText("Saving creates revision 4.")).toBeVisible();
  const name = page.getByRole("textbox", { name: "Template name" });
  await name.fill("Unsaved name");
  await fitsPage(page);
  await button(page, "Next").focus();
  await tab(page, button(page, "Save template"));
  // Opening a runbook keeps the unsaved edit in this tab.
  if (browserName === "chromium") {
    const popup = page.waitForEvent("popup");
    await region.getByRole("link").first().press("Enter");
    await (await popup).close();
  }
  await expect(name).toHaveValue("Unsaved name");
  expect(writes).toEqual([]);
});
