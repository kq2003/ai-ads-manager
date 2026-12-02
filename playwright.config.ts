import { defineConfig, devices } from "@playwright/test";

// End-to-end tests (Technical Design section 8). They drive the real UI with real Firecrawl and
// AI Gateway calls, so each run costs a little.
//   Local (default): starts `next dev` on :3100 against the local Supabase stack (Docker).
//   Preview: E2E_BASE_URL=<preview url> VERCEL_AUTOMATION_BYPASS_SECRET=<secret> npx playwright test
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

export default defineConfig({
  testDir: "e2e",
  timeout: 360_000,
  expect: { timeout: 120_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    extraHTTPHeaders: bypass
      ? { "x-vercel-protection-bypass": bypass, "x-vercel-set-bypass-cookie": "true" }
      : undefined,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "scripts/with-local-supabase.sh npx next dev -p 3100",
        // The suite shares the local database with the integration tests; don't trip the demo limit.
        env: { GENERATIONS_PER_HOUR: "1000", GENERATIONS_PER_DAY: "5000" },
        url: "http://localhost:3100",
        reuseExistingServer: true,
        // Server errors (e.g. "[tool researchStore] …") show up in the Playwright output.
        stdout: "pipe",
        timeout: 180_000,
      },
});
