import { defineConfig } from "@playwright/test";

/** Runs in CI only (the `browser` job), which starts the databases and the API first. */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "*.e2e.ts",
  // One database, and the tests build on it.
  workers: 1,
  forbidOnly: true,
  use: { baseURL: "http://localhost:3000", channel: "chrome", trace: "retain-on-failure" },
  webServer: { command: "npm run start", url: "http://localhost:3000/settings" },
});
