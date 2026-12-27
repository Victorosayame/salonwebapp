import { defineConfig } from "@playwright/test";

const webPort = Number(process.env.P6_BROWSER_WEB_PORT ?? 3191);
const webOrigin =
  process.env.P6_BROWSER_WEB_ORIGIN ?? `http://localhost:${webPort}`;
const retaining = process.env.P6_REAL_BROWSER === "1";

export default defineConfig({
  testDir: "./e2e",
  outputDir: retaining
    ? "./.next/playwright-retaining-results"
    : "./.next/playwright-results",
  preserveOutput: retaining ? "never" : "always",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: retaining ? "./e2e/retaining-reporter.ts" : "dot",
  use: {
    baseURL: webOrigin,
    channel: "msedge",
    actionTimeout: 45_000,
    navigationTimeout: 60_000,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: process.env.P6_BROWSER_WEB_ORIGIN
    ? undefined
    : {
        command: `node ../node_modules/next/dist/bin/next start --hostname localhost --port ${webPort}`,
        url: webOrigin,
        timeout: 120_000,
      },
});
