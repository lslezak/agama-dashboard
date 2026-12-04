import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests (SPECIFICATION.md §13.2): Chromium and Firefox against the production build, served
 * from a sub-path like on GitHub Pages, the mock Agama instances and the mock discovery server
 * (§13.3).
 */
const DASHBOARD_PORT = 4173;
const isCI = Boolean(process.env["CI"]);
/**
 * The suggested instance names resolve to the loopback address, where nothing listens on port 443,
 * so tests never reach a real Agama announced on the local network.
 */
const MDNS_NAMES = ["agama.local", "agama-2.local", "agama-3.local"];

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${DASHBOARD_PORT}/agama-dashboard/`,
    // The mock instances use self-signed certificates.
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 800 },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        launchOptions: {
          args: [`--host-resolver-rules=${MDNS_NAMES.map((n) => `MAP ${n} 127.0.0.1`).join(", ")}`],
        },
      },
    },
    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        viewport: { width: 1280, height: 800 },
        launchOptions: { firefoxUserPrefs: { "network.dns.localDomains": MDNS_NAMES.join(",") } },
      },
    },
  ],
  webServer: [
    {
      // Built app from a sub-path: guards the relative `base` (§12).
      command: `npm run build && npx vite preview --port ${DASHBOARD_PORT} --strictPort --base /agama-dashboard/`,
      url: `http://localhost:${DASHBOARD_PORT}/agama-dashboard/`,
      reuseExistingServer: !isCI,
      timeout: 120_000,
    },
    {
      command: "node tests/mock-agama/cli.ts --instances tests/e2e/mock-instances.json",
      url: "https://localhost:9443/api/ping",
      ignoreHTTPSErrors: true,
      reuseExistingServer: !isCI,
    },
    {
      // A mock discovery server (§7.9), not on the default port: one the developer runs there for
      // real use does not interfere, and the default address shows the "not running" hint.
      command:
        "node tests/mock-discovery/cli.ts --port 9589 --fake tests/e2e/discovery-instances.json --scan-ms 500",
      url: "http://localhost:9589/api/v1/info",
      reuseExistingServer: !isCI,
    },
  ],
});
