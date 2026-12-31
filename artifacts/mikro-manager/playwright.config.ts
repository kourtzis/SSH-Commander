import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4183";
const browsers = ["chromium", "firefox", "webkit"] as const;
const screens = [
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true },
  { name: "tablet", viewport: { width: 768, height: 1024 }, hasTouch: true },
  { name: "desktop", viewport: { width: 1440, height: 900 }, hasTouch: false },
];

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["navigation.spec.ts", "runbooks.spec.ts", "template-impact.spec.ts"],
  outputDir: "./.cache/navigation-results",
  use: { baseURL, serviceWorkers: "block", trace: "retain-on-failure" },
  webServer: {
    command: "pnpm exec vite --host 127.0.0.1 --strictPort",
    env: { PORT: "4183", BASE_PATH: "/" },
    url: baseURL,
    reuseExistingServer: false,
  },
  projects: browsers.flatMap((browserName) =>
    screens.map(({ name, viewport, hasTouch }) => ({
      // Keep the original Chromium project names for existing CLI users.
      name: browserName === "chromium" ? name : `${browserName}-${name}`,
      use: { browserName, viewport, hasTouch },
    })),
  ),
});
