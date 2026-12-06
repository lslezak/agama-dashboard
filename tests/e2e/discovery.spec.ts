import { expect, test, type Page } from "@playwright/test";
import { rowWith, stubBrowserApis } from "./helpers.ts";
import { control, DISCOVERY, discoveryControl, MOCKS, PASSWORD } from "./mocks.ts";

/**
 * Discovery (SPECIFICATION.md §7.9, E2E 13) with the mock discovery server: its fake instances
 * (tests/e2e/discovery-instances.json) are the mock Agama instances "second" (agama-2, port 9447)
 * and "third" (agama-3, port 9448), announced with the loopback address.
 */

stubBrowserApis();

const SETTINGS_KEY = "agama-dashboard:v1:settings";

const observation = (name: string, port: number, extra: Record<string, unknown> = {}) => ({
  name: `Agama Installer (https://${name}.local)`,
  host: `${name}.local`,
  port,
  addresses: ["127.0.0.1"],
  ...extra,
});
const INITIAL = [observation("agama-2", 9447), observation("agama-3", 9448)];

async function openWithDiscovery(page: Page): Promise<void> {
  await page.goto("./");
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
    SETTINGS_KEY,
    JSON.stringify({ discoveryAddress: DISCOVERY }),
  ] as const);
  await page.reload();
}

/** A link of the main navigation (the discovery status line has a "Settings" link too) */
const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name });

/** Whether the row menu's Remove item is disabled; closes the menu again. */
async function removeDisabled(page: Page, port: string): Promise<boolean> {
  await rowWith(page, `127.0.0.1:${port}`).getByRole("button", { name: "Kebab toggle" }).click();
  const remove = page.getByRole("menuitem", { name: "Remove" });
  const disabled = (await remove.getAttribute("aria-disabled")) === "true";
  await page.keyboard.press("Escape");
  await expect(remove).toBeHidden();
  return disabled;
}

test.beforeEach(async ({ request }) => {
  await discoveryControl(request, "reset");
  await control(request, MOCKS.current, "reset");
  await control(request, MOCKS.second, "reset", { preset: "product" });
  await control(request, MOCKS.third, "reset", { preset: "ready" });
});

test("13. adds discovered instances automatically and keeps them while they are listed", async ({
  page,
  request,
}) => {
  await openWithDiscovery(page);
  await expect(page.getByText("Added 2 instances found by the discovery server")).toBeVisible();
  for (const port of ["9447", "9448"]) {
    await expect(rowWith(page, `127.0.0.1:${port}`)).toContainText("Login required");
  }
  await expect(rowWith(page, "127.0.0.1:9447")).toContainText("agama-2.local:9447");
  // Named after their mDNS names, though both mocks report the host name "agama"
  for (const [port, name] of [
    ["9447", "agama-2"],
    ["9448", "agama-3"],
  ]) {
    await expect(
      rowWith(page, `127.0.0.1:${port}`).getByRole("button", { name, exact: true }),
    ).toBeVisible();
  }
  // The status is in the popover of the masthead switch, shown on hover; no icon while connected.
  await expect(page.getByRole("button", { name: "Discovery server problem" })).toBeHidden();
  await page.getByText("mDNS discovery", { exact: true }).hover();
  const status = page.getByRole("dialog", { name: /discovery server/i });
  await expect(status.getByRole("heading", { name: "Discovery server 1.0.0-mock" })).toBeVisible();
  await expect(status).toContainText(
    "2 instances found in the network, added to the list. (fake source)",
  );
  // The title opens the server's status page in a new tab.
  const [statusPage] = await Promise.all([
    page.context().waitForEvent("page"),
    status.getByRole("link", { name: "Discovery server 1.0.0-mock" }).click(),
  ]);
  await expect(statusPage).toHaveURL(`${DISCOVERY}/`);
  await statusPage.close();
  await page.mouse.move(0, 400);
  await expect(status).toBeHidden();

  // Logging in adds the addresses from the instance; it stays one row.
  await rowWith(page, "127.0.0.1:9447").getByRole("button", { name: "Log in" }).click();
  const login = page.getByRole("dialog", { name: /Log in to/ });
  await login.getByLabel("Root password").fill(PASSWORD);
  await login.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(login).toBeHidden();
  await expect(rowWith(page, "127.0.0.1:9447")).toContainText("Not configured");
  await expect(page.getByRole("grid", { name: "Instances" }).getByRole("row")).toHaveCount(3);

  // Found while the page is open (the event stream, no reload)
  await discoveryControl(request, "instances", {
    instances: [...INITIAL, observation("agama-4", 9443)],
  });
  await expect(page.getByText("Added agama-4, found by the discovery server")).toBeVisible();
  await expect(rowWith(page, "127.0.0.1:9443")).toBeVisible();

  // Listed: not removable, it would be added again.
  expect(await removeDisabled(page, "9447")).toBe(true);
  expect(await removeDisabled(page, "9443")).toBe(true);

  // Gone from the network (a goodbye): it stays, and can be removed now.
  await discoveryControl(request, "instances", { instances: INITIAL });
  await expect.poll(() => removeDisabled(page, "9443")).toBe(false);
  await rowWith(page, "127.0.0.1:9443").getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await page
    .getByRole("dialog", { name: /Remove instance\?/ })
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(rowWith(page, "127.0.0.1:9443")).toBeHidden();

  // A scan: the button waits for its end (500 ms with the mock).
  const scan = page.getByRole("button", { name: /Scan$/ });
  await page.getByRole("button", { name: "Scan", exact: true }).click();
  await expect(scan).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Scan", exact: true })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(page.getByRole("grid", { name: "Instances" }).getByRole("row")).toHaveCount(3);
});

test("13. removes discovered instances once discovery is switched off at the top", async ({
  page,
}) => {
  await openWithDiscovery(page);
  await expect(rowWith(page, "127.0.0.1:9448")).toBeVisible();
  await page.getByRole("checkbox", { name: "Select all rows" }).check();
  await expect(page.getByRole("button", { name: "Remove" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );

  // The switch's input is covered by its toggle: click the label, like a user.
  const discovery = page.getByRole("switch", { name: "mDNS discovery", exact: true });
  await page.getByText("mDNS discovery", { exact: true }).click();
  await expect(discovery).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Scan", exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: /^Discovery server/ })).toBeHidden();
  await page.getByRole("button", { name: "Remove" }).click();
  await page
    .getByRole("dialog", { name: /Remove 2 instances\?/ })
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(page.getByRole("heading", { name: "No instances yet" })).toBeVisible();
});

test("13. explains how to start the discovery server, and finds it once started", async ({
  page,
}) => {
  // Nothing listens on the default address in the tests: discovery stays off (§7.9.1).
  await page.goto("./");
  const discovery = page.getByRole("switch", { name: "mDNS discovery", exact: true });
  await expect(discovery).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Scan", exact: true })).toBeHidden();
  await page.getByText("mDNS discovery", { exact: true }).click();
  await expect(discovery).toBeChecked();
  // Away from the switch: its status popover closes
  const problem = page.getByRole("dialog", { name: /discovery server/i });
  await discovery.blur();
  await page.mouse.move(0, 0);
  await expect(problem).toBeHidden();
  await expect(page.getByRole("button", { name: "Scan", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.getByRole("button", { name: "Discovery server problem" }).click();
  await expect(
    problem.getByRole("heading", { name: /The discovery server is not running/ }),
  ).toBeVisible();
  const command = page.getByRole("textbox", { name: "Command" });
  await expect(command).toHaveValue("npx agama-discovery-server@latest");
  await expect(problem.getByText(/looks for it at http:\/\/localhost:9580/)).toBeVisible();

  await problem.getByRole("link", { name: "Settings" }).click();
  await expect(problem).toBeHidden();
  const field = page.getByRole("textbox", { name: "Server address" });
  await field.fill("localhost:9599");
  await field.press("Enter");
  await expect(field).toHaveValue("http://localhost:9599");
  await expect(command).toHaveValue("npx agama-discovery-server@latest --port 9599");

  // "Started" at another address
  await field.fill(DISCOVERY);
  await field.press("Enter");
  await expect(
    page.getByText("Connected to the discovery server 1.0.0-mock. It has found 2 instances."),
  ).toBeVisible();
  await nav(page, "Instances").click();
  await expect(rowWith(page, "127.0.0.1:9447")).toBeVisible();
});
