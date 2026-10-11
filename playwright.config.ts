import { defineConfig, devices } from "@playwright/test";
import fs from "node:fs";

/**
 * Journey and protection tests against a production build (`npm run build` first),
 * served with a dedicated e2e database that global-setup resets and seeds.
 */
const PORT = 3100;
const E2E_DB = process.env.E2E_DATABASE_URL ?? "postgresql://postgres@localhost:54329/reasoning_lab_e2e";
const localChromium = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const launchOptions = fs.existsSync(localChromium) ? { executablePath: localChromium } : {};

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", launchOptions },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], launchOptions }, testIgnore: /mobile\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"], launchOptions }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: `node node_modules/next/dist/bin/next start -p ${PORT}`,
    // Readiness probe that needs no database: Playwright starts the server before global setup seeds it.
    url: `http://localhost:${PORT}/api/session`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      DATABASE_URL: E2E_DB,
      APP_MODE: "demo",
      STUDY_VERSION: "demo-2026-10",
      AUTH_PROVIDER: "local",
      AI_PROVIDER: "mock",
      SESSION_SECRET: "e2e-session-secret-0123456789abcdef0123456789",
      MAX_GUESTS_PER_IP_PER_HOUR: "1000",
    },
  },
});
