import { expect, test } from "@playwright/test";

test.describe("app shell", () => {
  test("loads from the sub-path with the CSP and no errors", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`console: ${message.text()}`);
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
    expect(csp).toContain("connect-src 'self' https: wss:");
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

    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/#\/settings$/);

    // A reload keeps the route (no server-side rewrites needed).
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard settings" })).toBeVisible();
  });

  test("loads no resources from other hosts", async ({ page }) => {
    const foreign: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.host !== "localhost:4173") foreign.push(request.url());
    });
    await page.goto("./");
    await page.getByRole("link", { name: "Profiles" }).click();
    await page.getByRole("link", { name: "Settings" }).click();
    expect(foreign).toEqual([]);
  });
});
