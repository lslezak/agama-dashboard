import { expect, test, type Locator, type Page } from "@playwright/test";
import { addAndLogIn, addInstance, rowWith, stubBrowserApis } from "./helpers.ts";
import { control, MOCKS, PASSWORD } from "./mocks.ts";

/** E2E 7, 8 and 16 of SPECIFICATION.md §13.2. */

stubBrowserApis();

test.beforeEach(async ({ request }) => {
  await control(request, MOCKS.current, "reset", { preset: "initial" });
  await control(request, MOCKS.second, "reset", { preset: "product" });
});

/** Adds an instance that logs in automatically with the known password (no login step). */
async function addKnown(page: Page, address: string) {
  const wizard = await addInstance(page, address);
  await wizard.getByRole("button", { name: "Finish" }).click();
  await expect(wizard).toBeHidden();
}

/** A value in the Hardware column of `row`, by its term (§7.5). */
const hardware = (row: Locator, term: string) =>
  row.locator(`td[data-label="Hardware"] dt:text-is("${term}") + dd`);

test("7. the Hardware column and the details drawer show the fixture values", async ({ page }) => {
  await page.goto("./");
  await addAndLogIn(page, MOCKS.current, PASSWORD);
  await addKnown(page, MOCKS.second);

  // Before a product is selected, storage is not probed yet: no disks (§7.5).
  const initial = rowWith(page, "9443");
  await expect(hardware(initial, "Model")).toHaveText("innotek GmbH 1.2");
  await expect(hardware(initial, "CPU")).toHaveText("AMD Ryzen 9 7950X3D 16-Core Processor");
  await expect(hardware(initial, "RAM")).toHaveText("4 GiB");
  const noDisks = hardware(initial, "Disks");
  await expect(noDisks).toHaveText("Disks are detected after a product is selected");
  await noDisks.locator("span").first().hover();
  await expect(page.getByRole("tooltip")).toHaveText(
    "Disks are detected after a product is selected",
  );
  await expect(hardware(initial, "Network")).toHaveText("1 × Ethernet");

  const product = rowWith(page, "9447");
  await expect(hardware(product, "Disks")).toHaveText("1 × 64 GiB");

  await product.getByRole("button", { name: "agama", exact: true }).click();
  await page.getByRole("tab", { name: "Hardware" }).click();
  const disks = page
    .getByRole("grid", { name: "Disks" })
    .or(page.getByRole("table", { name: "Disks" }));
  await expect(disks.getByRole("row", { name: /\/dev\/sda/ })).toContainText("64 GiB");
  await expect(disks.getByRole("row", { name: /\/dev\/sda/ })).toContainText("VBOX VBOX HARDDISK");
  await expect(disks.getByRole("row", { name: /\/dev\/sda/ })).toContainText("IDE");
  const nics = page
    .getByRole("grid", { name: "Network interfaces" })
    .or(page.getByRole("table", { name: "Network interfaces" }));
  await expect(nics.getByRole("row", { name: /enp0s3/ })).toContainText("08:00:27:94:AE:70");
  await expect(nics.getByRole("row", { name: /enp0s3/ })).toContainText("Ethernet");

  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByText("Pending questions")).toBeVisible();
  await page.getByRole("button", { name: "Close details" }).click();
  await expect(page.getByRole("tab", { name: "Overview" })).toBeHidden();
});

test("8. the IP address becomes active, and the .local name is hidden without discovery", async ({
  page,
}) => {
  await page.goto("./");
  await addAndLogIn(page, "https://agama.local:9443", PASSWORD);
  const row = rowWith(page, "127.0.0.1:9443");
  const addresses = row.getByTestId("instance-addresses");
  // The mock reports 127.0.0.1 as the IP of its NIC (advertiseIp). The .local name the instance was
  // added with is not shown: no discovery server announces it here (§7.9.2).
  await expect(addresses).toHaveText("127.0.0.1:9443");
  await expect(addresses.locator("strong")).toHaveText("127.0.0.1:9443");
  await expect(row.getByText(/Not configured/)).toBeVisible();
});

test.describe("16. a lost connection shows reconnecting, then resyncs", () => {
  test("the WebSocket drops (reboot-like)", async ({ page, request }) => {
    await page.goto("./");
    await addAndLogIn(page, MOCKS.current, PASSWORD);
    const row = rowWith(page, "9443");
    await expect(row.getByText("Not configured (2 issues)")).toBeVisible();

    await control(request, MOCKS.current, "mode", { mode: "down" });
    await expect(row.getByText("Reconnecting…")).toBeVisible();
    await expect(row.getByTestId("instance-status")).toHaveAttribute("data-stale", "true");
    await expect(row.getByText("Not configured (2 issues)")).toBeVisible();

    // Changed while the dashboard cannot see it
    await control(request, MOCKS.current, "state", { preset: "ready" });
    await control(request, MOCKS.current, "mode", { mode: "normal" });
    await expect(row.getByText("Ready to install")).toBeVisible({ timeout: 20_000 });
    await expect(row.getByText("Reconnecting…")).toBeHidden();
    await expect(row.getByTestId("instance-status")).not.toHaveAttribute("data-stale");
  });

  test("the instance stops answering without closing the socket", async ({ page, request }) => {
    await page.clock.install();
    await page.goto("./");
    await addAndLogIn(page, MOCKS.current, PASSWORD);
    const row = rowWith(page, "9443");
    await expect(row.getByText("Not configured (2 issues)")).toBeVisible();

    await control(request, MOCKS.current, "mode", { mode: "hang" });
    // The liveness ping runs every 60 s and gives up after 5 s.
    await page.clock.fastForward("01:00");
    await page.clock.fastForward("00:06");
    await expect(row.getByText("Reconnecting…")).toBeVisible();
    await expect(row.getByTestId("instance-status")).toHaveAttribute("data-stale", "true");

    await control(request, MOCKS.current, "state", { preset: "ready" });
    await control(request, MOCKS.current, "mode", { mode: "normal" });
    await page.clock.fastForward("00:30");
    await expect(row.getByText("Ready to install")).toBeVisible({ timeout: 20_000 });
    await expect(row.getByText("Reconnecting…")).toBeHidden();
  });
});
