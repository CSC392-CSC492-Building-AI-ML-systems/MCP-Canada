import { defineConfig, devices } from "@playwright/test";

/** End-to-end tests for the main user flows (see e2e/README.md).
 * They need the Django backend running with data loaded; Playwright starts the frontend if it isn't running. */
const baseURL = process.env.E2E_BASE_URL || "http://localhost:3000";

export default defineConfig({
  testDir: "e2e",
  // Scoring all 158 neighbourhoods and loading map data takes a while on a dev server.
  timeout: 120_000,
  expect: { timeout: 30_000 },
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: "npm run dev", url: baseURL, reuseExistingServer: true, timeout: 180_000,
  },
});
