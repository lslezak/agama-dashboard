import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addInstance, ORIGIN, rowWith, stubBrowserApis } from "./helpers.ts";
import { control, DISCOVERY, discoveryControl, MOCKS, PASSWORD } from "./mocks.ts";

/**
 * Hardening (SPECIFICATION.md §15, M6): E2E 14 (no request leaves the allowed hosts) and the
 * accessibility audit (§1.3), both over a tour of every page and dialog.
 */

stubBrowserApis();

const PROFILES_KEY = "agama-dashboard:v1:profiles";
const profile = (id: string, name: string, format: string, content: string) => ({
  id,
  name,
  format,
  content,
  createdAt: "2026-12-03T10:00:00.000Z",
  updatedAt: "2026-12-03T10:00:00.000Z",
});

test.beforeEach(async ({ request }) => {
  await control(request, MOCKS.third, "reset", { preset: "ready" });
  await discoveryControl(request, "reset");
});

/**
 * Walks through the dashboard: the empty instance list with the discovery popover, how to start the
 * discovery server, the Add wizard with login, the populated list, every drawer tab, the Load and Install dialogs, the profile list and editor, Settings and
 * the Appearance popover.
 * `visit` is called on each screen once it has settled.
 */
async function tour(page: Page, visit: (screen: string) => Promise<void>): Promise<void> {
  await page.goto("./");
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
    PROFILES_KEY,
    JSON.stringify([
      profile("p1", "Base", "json", '{"product": {"id": "Tumbleweed"}}'),
      profile("p2", "Lab", "jsonnet", '{ product: { id: "Tumbleweed" } }'),
    ]),
  ] as const);
  await page.reload();
  await expect(page.getByRole("heading", { name: "No instances yet" })).toBeVisible();
  await visit("instances, empty");
  // Nothing listens on the default discovery server address, so discovery stays off (§7.9.1).
  // Switched on, a warning in the masthead, with the hint how to start it in its popover.
  const discoverySwitch = page.getByRole("switch", { name: "mDNS discovery", exact: true });
  await expect(discoverySwitch).not.toBeChecked();
  await page.getByText("mDNS discovery", { exact: true }).click();
  await expect(discoverySwitch).toBeChecked();
  // Away from the switch: its status popover closes
  let discovery = page.getByRole("dialog", { name: /discovery server/i });
  await discoverySwitch.blur();
  await page.mouse.move(0, 0);
  await expect(discovery).toBeHidden();
  await page.getByRole("button", { name: "Discovery server problem" }).click();
  await expect(discovery.getByRole("textbox", { name: "Command" })).toBeVisible();
  // The popover fades in; axe would measure the contrast of the half-transparent text.
  await expect(discovery).toHaveCSS("opacity", "1");
  await visit("discovery popover, not running");
  await page.keyboard.press("Escape");
  await expect(discovery).toBeHidden();

  const wizard = await addInstance(page, MOCKS.third);
  const password = wizard.getByLabel("Root password");
  await expect(password).toBeVisible();
  await visit("Add wizard, login step");
  await password.fill(PASSWORD);
  await wizard.locator("form").getByRole("button", { name: "Log in", exact: true }).click();
  await expect(wizard.getByRole("button", { name: "Finish" })).toBeVisible();
  await visit("Add wizard, summary step");
  await wizard.getByRole("button", { name: "Finish" }).click();
  await expect(wizard).toBeHidden();

  const row = rowWith(page, "9448");
  await expect(row.getByTestId("instance-status")).toContainText("Ready to install");
  await visit("instances, populated");

  await row.getByRole("button", { name: "agama", exact: true }).click();
  for (const tab of ["Overview", "Hardware", "Configuration"]) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByRole("tabpanel", { name: tab })).toBeVisible();
    await visit(`details drawer, ${tab} tab`);
    if (tab === "Configuration") {
      await page.getByRole("button", { name: "Save as profile…" }).click();
      const save = page.getByRole("dialog", { name: "Save configuration as profile" });
      await expect(save.getByRole("textbox", { name: "Name" })).toBeFocused();
      await visit("Save as profile dialog");
      await save.getByRole("button", { name: "Cancel" }).click();
      await expect(save).toBeHidden();
    }
  }
  await page.getByRole("button", { name: "Close details" }).click();

  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Load profile…" }).click();
  const load = page.getByRole("dialog", { name: "Load profile" });
  await load.getByLabel("Profile").selectOption({ label: "Base" });
  await visit("Load dialog, targets step");
  await load.getByRole("button", { name: "Next" }).click();
  await expect(page.locator(".monaco-editor .view-lines")).toContainText("Tumbleweed");
  await visit("Load dialog, review step");
  await load.getByRole("button", { name: "Cancel" }).click();
  await expect(load).toBeHidden();

  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Install…" }).click();
  const install = page.getByRole("dialog", { name: /Install .*\?$/ });
  await expect(install).toContainText("openSUSE Tumbleweed");
  await visit("Install dialog");
  await install.getByRole("button", { name: "Cancel" }).click();
  await expect(install).toBeHidden();

  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Open terminal…" }).click();
  const terminal = page.getByRole("dialog", { name: /^Terminal: / });
  await expect(terminal.getByRole("status")).toHaveText("Connected");
  await expect(page.locator(".xterm-rows")).toContainText("mock:~ #");
  await visit("terminal dialog");
  await terminal.getByRole("contentinfo").getByRole("button", { name: "Close" }).click();
  await expect(terminal).toBeHidden();

  await page.getByRole("link", { name: "Profiles" }).click();
  await expect(page.getByRole("grid", { name: "Profiles" })).toBeVisible();
  await visit("profiles");
  await page.getByRole("link", { name: "Lab" }).click();
  await expect(page.locator(".monaco-editor .view-lines")).toContainText("Tumbleweed");
  await visit("profile editor");

  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "About" })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "About Agama Dashboard" }),
  ).toBeVisible();
  await visit("about");

  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Settings" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard settings" })).toBeVisible();
  await visit("settings");

  // The mock discovery server (§7.9): it finds 9448, added above, and adds 9447, which logs in
  // with the password known from the wizard.
  const address = page.getByRole("textbox", { name: "Server address" });
  await address.fill(DISCOVERY);
  await address.press("Enter");
  await expect(page.getByText(/Connected to the discovery server/)).toBeVisible();
  await visit("settings, discovery server connected");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Instances" })
    .click();
  await expect(rowWith(page, "127.0.0.1:9447")).toContainText("Not configured");
  await expect(page.getByRole("grid", { name: "Instances" }).getByRole("row")).toHaveCount(3);
  await visit("instances, discovered");
  // The status popover of the masthead switch, shown when the switch has the focus
  await page.getByRole("switch", { name: "mDNS discovery", exact: true }).focus();
  discovery = page.getByRole("dialog", { name: /discovery server/i });
  await expect(discovery.getByText(/2 instances found in the network/)).toBeVisible();
  await expect(discovery).toHaveCSS("opacity", "1");
  await visit("discovery status popover");
  await page.getByRole("switch", { name: "mDNS discovery", exact: true }).blur();
  await expect(discovery).toBeHidden();

  await page.getByRole("button", { name: "Appearance" }).click();
  const appearance = page.getByRole("dialog", { name: "Appearance" });
  await expect(appearance.getByRole("group", { name: "Color scheme" })).toBeVisible();
  // The popover fades in; axe would measure the contrast of the half-transparent text.
  await expect(appearance).toHaveCSS("opacity", "1");
  await visit("Appearance popover");
  await page.keyboard.press("Escape");
  await expect(appearance).toBeHidden();
}

/**
 * The hosts the dashboard may talk to: its own origin, the mock instances, by name or by the IP
 * address they report (§13.3), and the discovery server at its configured address: the default
 * one, where nothing listens, and the mock's (§9.1). `agama*.local` resolve to the loopback address
 * (§13.2 E2E 2). `blob:` and `data:` URLs never leave the browser.
 */
function isAllowed(url: string): boolean {
  const { protocol, origin, host, hostname, port } = new URL(url);
  if (protocol === "blob:" || protocol === "data:") return true;
  if (origin === ORIGIN) return true;
  if (["http:", "ws:"].includes(protocol)) {
    return ["localhost:9580", new URL(DISCOVERY).host].includes(host);
  }
  const mockPort = /^944[3-9]$/.test(port);
  if (["localhost", "127.0.0.1"].includes(hostname)) return mockPort;
  return /^agama(-\d+)?\.local$/.test(hostname);
}

test("14. no request leaves the allowed hosts", async ({ page }) => {
  test.slow();
  const seen: string[] = [];
  page.context().on("request", (request) => seen.push(request.url()));
  page.on("websocket", (socket) => seen.push(socket.url()));
  page.on("worker", (worker) => seen.push(worker.url()));

  await tour(page, () => Promise.resolve());

  // The tour reached both the dashboard and the instance, over HTTP and the event stream.
  expect(seen.some((url) => url.startsWith(ORIGIN))).toBe(true);
  expect(seen.some((url) => /^https:\/\/(localhost|127\.0\.0\.1):9448\/api\//.test(url))).toBe(
    true,
  );
  expect(seen.some((url) => url.startsWith("wss://"))).toBe(true);
  expect(seen).toContain(`${DISCOVERY}/api/v1/info`);
  expect(seen).toContain(`${DISCOVERY.replace("http:", "ws:")}/api/v1/events`);
  expect(seen.filter((url) => !isAllowed(url))).toEqual([]);
});

test("accessibility: no serious or critical WCAG 2.1 AA violations (§1.3)", async ({
  page,
  browserName,
}) => {
  // axe checks the DOM, which is the same in both browsers. In Firefox, the content process
  // crashes when axe runs on a page with the Monaco editor.
  test.skip(browserName === "firefox", "Chromium only: Firefox crashes running axe next to Monaco");
  test.slow();
  const found: string[] = [];
  await tour(page, async (screen) => {
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      // Monaco's internals (hidden textareas, overflow guards) are outside the dashboard's control.
      .exclude(".monaco-editor")
      .analyze();
    for (const violation of results.violations) {
      if (violation.impact !== "serious" && violation.impact !== "critical") continue;
      const targets = violation.nodes.map((node) => node.target.join(" ")).join(", ");
      found.push(`${screen}: ${violation.id} (${violation.impact}) ${violation.help} → ${targets}`);
    }
  });
  expect(found).toEqual([]);
});

/**
 * Presses Tab (or Shift+Tab, for a control before the focus) until `target` has the focus, like a
 * keyboard user looking for a control.
 */
async function tabTo(
  page: Page,
  target: Locator,
  { backwards = false, maxPresses = 60 } = {},
): Promise<void> {
  for (let i = 0; i < maxPresses; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
  }
  throw new Error(`Tab never reached ${target.toString()}`);
}

test("keyboard only: add, log in, open the details and load a profile (§1.3)", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("./");
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
    PROFILES_KEY,
    JSON.stringify([profile("p1", "Base", "json", '{"product": {"id": "Tumbleweed"}}')]),
  ] as const);
  await page.reload();

  await tabTo(page, page.getByRole("button", { name: "Add", exact: true }));
  await page.keyboard.press("Enter");
  const wizard = page.getByRole("dialog", { name: "Add instance" });
  const address = wizard.getByRole("textbox", { name: "Address" });
  await expect(address).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(MOCKS.third);
  await page.keyboard.press("Enter");
  const password = wizard.getByLabel("Root password");
  await expect(password).toBeFocused();
  await page.keyboard.insertText(PASSWORD);
  await page.keyboard.press("Enter");
  const finish = wizard.getByRole("button", { name: "Finish" });
  await tabTo(page, finish);
  await page.keyboard.press("Enter");
  await expect(wizard).toBeHidden();

  const row = rowWith(page, "9448");
  await expect(row.getByTestId("instance-status")).toContainText("Ready to install");
  await tabTo(page, row.getByRole("button", { name: "agama", exact: true }));
  await page.keyboard.press("Enter");
  // PatternFly tabs are separate Tab stops.
  await tabTo(page, page.getByRole("tab", { name: "Hardware" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tabpanel", { name: "Hardware" })).toBeVisible();
  // Just before the tabs; headless Firefox does not wrap from the end of the page to its start.
  await tabTo(page, page.getByRole("button", { name: "Close details" }), { backwards: true });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Hardware" })).toBeHidden();

  // Loading a profile from the row menu, the keyboard alternative to dragging.
  await tabTo(page, row.getByRole("button", { name: "Kebab toggle" }));
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Load profile…" });
  for (let i = 0; i < 20; i++) {
    if (await item.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("ArrowDown");
  }
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
  const load = page.getByRole("dialog", { name: "Load profile" });
  await expect(load.getByRole("checkbox")).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(load).toBeHidden();
  // e.g. focus-trap throws when the dialog's initial focus target disappears between wizard steps
  expect(errors).toEqual([]);
});
