import { expect, test, type APIRequestContext } from "@playwright/test";
import { addAndLogIn, rowWith, stubBrowserApis } from "./helpers.ts";
import { control, MOCKS, PASSWORD, requestsOf } from "./mocks.ts";

/** E2E 11 of SPECIFICATION.md §13.2: the installation, driven by WebSocket events only (§7.7). */

stubBrowserApis();

/** Requests that only a poll could cause: data the dashboard fetches on events only. */
const dataRequests = async (request: APIRequestContext) =>
  (await requestsOf(request, MOCKS.current))
    .map((r) => `${r.method} ${r.path}`)
    .filter((r) => /^GET \/api\/(status|issues|questions|system)$/.test(r));

test("11. busy → not configured → ready → install → progress → finished → reboot", async ({
  page,
  request,
}) => {
  test.slow();
  // Recorded time × 0.02: the 9.5-minute installation takes about 11 s.
  await control(request, MOCKS.current, "reset", { preset: "initial", timeScale: 0.02 });
  await page.goto("./");
  await addAndLogIn(page, MOCKS.current, PASSWORD);
  const row = rowWith(page, "9443");
  const status = row.getByTestId("instance-status");
  await expect(status).toContainText("Not configured (2 issues)");

  // Configuration changes made on the instance arrive as events.
  await control(request, MOCKS.current, "replay", {
    recording: "select-product",
    preset: "product",
  });
  await expect(status).toContainText("Busy");
  await expect(status).toContainText("Not configured (1 issues)", { timeout: 10_000 });
  await control(request, MOCKS.current, "replay", {
    recording: "set-root-password",
    preset: "ready",
  });
  await expect(status).toContainText("Ready to install");

  // The confirmation shows the product and what happens to the disks (§7.7.1).
  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Install…" }).click();
  const dialog = page.getByRole("dialog", { name: /Install .*\?$/ });
  await expect(dialog).toContainText("openSUSE Tumbleweed");
  await expect(dialog).toContainText(
    "All data on the following devices may be lost: /dev/sda (64 GiB)",
  );
  await expect(dialog.getByRole("list", { name: "Deleted" }).getByRole("listitem")).toHaveText([
    "Delete partition /dev/sda1 (512.00 MiB)",
    "Delete partition /dev/sda2 (63.50 GiB)",
    "Delete GPT on /dev/sda",
  ]);

  // From here on, only events may update the dashboard: no status, issues or questions requests.
  await request.delete(`${MOCKS.current}/__control/requests`);
  await dialog.getByRole("button", { name: "Install", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Installation started on/)).toBeVisible();

  await expect(row.getByRole("progressbar")).toBeVisible();
  await expect(page.getByRole("status", { name: "Summary" })).toHaveText("1 installing");
  await expect(status).toContainText("Install software", { timeout: 15_000 });

  // The details drawer lists the manager steps (§7.7.2).
  await row.getByRole("button", { name: "agama", exact: true }).click();
  await page.getByRole("tab", { name: "Progress" }).click();
  const steps = page.getByRole("list", { name: "Installation steps" });
  await expect(steps.locator('[aria-current="step"]')).toContainText("Install software");

  await expect(status).toContainText("Installed", { timeout: 30_000 });
  await expect(page.getByRole("status", { name: "Summary" })).toHaveText("1 installed");
  await expect(page.getByRole("tabpanel", { name: "Progress" })).toContainText(
    "The installation has finished.",
  );
  await page.getByRole("button", { name: "Close details" }).click();

  const paths = (await requestsOf(request, MOCKS.current)).map((r) => `${r.method} ${r.path}`);
  expect(paths).toContain("POST /api/action");
  expect(await dataRequests(request)).toEqual([]);

  // Reboot: the installer goes away, which is "Rebooted", not an error (§7.7.2).
  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Reboot…" }).click();
  const reboot = page.getByRole("dialog", { name: /Reboot .*\?$/ });
  await reboot.getByRole("button", { name: "Reboot", exact: true }).click();
  await expect(row).toContainText("Rebooted (installer no longer running)", { timeout: 15_000 });
  expect(await dataRequests(request)).toEqual([]);
});
