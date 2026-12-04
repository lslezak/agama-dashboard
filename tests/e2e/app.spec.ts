import { expect, test } from "@playwright/test";

test.describe("app shell", () => {
  test("loads from the sub-path with the CSP and no errors", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      // Looking for the discovery server, which does not run at its default address here (§7.9)
      const discovery = /localhost:9580\b/.test(`${message.location().url} ${message.text()}`);
      if (message.type() === "error" && !discovery) problems.push(`console: ${message.text()}`);
    });
    page.on("response", (response) => {
      if (response.status() >= 400) problems.push(`HTTP ${response.status()}: ${response.url()}`);
    });

    await page.goto("./");
    await expect(page).toHaveURL(/\/agama-dashboard\/#\/instances$/);
    await expect(page.getByRole("heading", { level: 1, name: "Agama instances" })).toBeVisible();
    await expect(page.getByLabel("Dashboard origin")).toHaveText("http://localhost:4173");

    const csp = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute("content");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain(
      "connect-src 'self' https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*",
    );
    expect(csp).not.toContain("frame-ancestors");
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "./favicon.svg");

    expect(problems).toEqual([]);
  });

  test("navigates with hash routes", async ({ page }) => {
    await page.goto("./");
    await page.getByRole("link", { name: "Profiles" }).click();
    await expect(page).toHaveURL(/#\/profiles$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Installation profiles" }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/#\/settings$/);

    // A reload keeps the route (no server-side rewrites needed).
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard settings" })).toBeVisible();
  });

  test("loads no resources from other hosts", async ({ page }) => {
    const foreign: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      // The dashboard itself, and the discovery server at its default address (§7.9, §9.1)
      if (!["localhost:4173", "localhost:9580"].includes(url.host)) foreign.push(request.url());
    });
    await page.goto("./");
    await page.getByRole("link", { name: "Profiles" }).click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    expect(foreign).toEqual([]);
  });
});
