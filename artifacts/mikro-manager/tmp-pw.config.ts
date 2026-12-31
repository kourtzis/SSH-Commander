import base from "./playwright.config";
export default {
  ...base,
  use: { ...base.use, launchOptions: { executablePath: process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE } },
  projects: base.projects!.filter((p) => (p.use?.browserName ?? "chromium") === "chromium"),
};
