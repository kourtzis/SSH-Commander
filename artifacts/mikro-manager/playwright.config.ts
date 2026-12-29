import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4183";
export default defineConfig({
  testDir: "./e2e",
  testMatch: "navigation.spec.ts",
  outputDir: "./.cache/navigation-results",
  use: { baseURL, serviceWorkers: "block", trace: "retain-on-failure" },
  webServer: {
    command: "pnpm exec vite --host 127.0.0.1 --strictPort",
    env: { PORT: "4183", BASE_PATH: "/" },
    url: baseURL,
    reuseExistingServer: false,
  },
  projects: [
    {
      name: "phone",
      use: { viewport: { width: 390, height: 844 }, hasTouch: true },
    },
    {
      name: "tablet",
      use: { viewport: { width: 768, height: 1024 }, hasTouch: true },
    },
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  ],
});
