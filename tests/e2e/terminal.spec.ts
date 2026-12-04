import { expect, test, type Page } from "@playwright/test";
import { addAndLogIn, rowWith } from "./helpers.ts";
import { control, MOCKS, PASSWORD } from "./mocks.ts";

/**
 * E2E 17 of SPECIFICATION.md §13.2: the terminal of an instance (§7.11), against the fake shell
 * of the mock instance (tests/mock-agama/terminal.ts).
 */

test.beforeEach(async ({ request, page }) => {
  await control(request, MOCKS.current, "reset", { preset: "initial" });
  await page.goto("./");
  await addAndLogIn(page, MOCKS.current, PASSWORD);
});

async function openTerminal(page: Page) {
  const row = rowWith(page, "127.0.0.1:9443");
  await expect(row).toContainText("Product not selected");
  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Open terminal…" }).click();
  const dialog = page.getByRole("dialog", { name: /^Terminal: .*127\.0\.0\.1:9443/ });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** What the terminal shows (xterm.js renders its rows into the DOM) */
const screen = (page: Page) => page.locator(".xterm-rows");
const type = async (page: Page, line: string) => {
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
};

test("17. opens a shell of the instance in a dialog", async ({ page }) => {
  const dialog = await openTerminal(page);
  const status = dialog.getByRole("status");
  await expect(status).toHaveText("Connected");
  await expect(screen(page)).toContainText("Welcome to the terminal of mock Agama current");

  // Keystrokes reach the shell, and it knows the size of the dialog.
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await type(page, "stty size");
  const size = screen(page)
    .locator("> div")
    .filter({ hasText: /^\s*\d+ \d+\s*$/ });
  await expect(size).toHaveCount(1);
  const [rows = 0, cols = 0] = (await size.innerText()).trim().split(" ").map(Number);
  // Not the 24×80 before a resize: the size of the dialog
  expect(cols).toBeGreaterThan(80);
  expect(rows).toBeGreaterThan(10);
  expect([rows, cols]).not.toEqual([24, 80]);

  // Escape belongs to the shell while the terminal has the focus.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();

  // A killed shell keeps the dialog, with a new session on offer.
  await type(page, "kill");
  await expect(status).toHaveText("The shell was terminated by signal 9.");
  await expect(screen(page)).toContainText("[terminated by signal 9]");
  await dialog.getByRole("button", { name: "New session" }).click();
  await expect(status).toHaveText("Connected");
  await expect(dialog.getByRole("button", { name: "New session" })).toBeHidden();

  // Ctrl+Shift+L leaves the terminal for the dialog's buttons; there Escape closes the dialog.
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await page.keyboard.press("Control+Shift+L");
  await expect(
    dialog.getByRole("contentinfo").getByRole("button", { name: "Close" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // `exit` closes the dialog, like any terminal window.
  const again = await openTerminal(page);
  await expect(again.getByRole("status")).toHaveText("Connected");
  await type(page, "exit");
  await expect(again).toBeHidden();
});

test("17. a lost connection keeps the dialog open", async ({ page }) => {
  const dialog = await openTerminal(page);
  await expect(dialog.getByRole("status")).toHaveText("Connected");
  await type(page, "drop");
  await expect(dialog.getByRole("status")).toHaveText("The connection was lost.");
  await expect(screen(page)).toContainText("[connection lost]");
  await expect(dialog.getByRole("button", { name: "New session" })).toBeVisible();
  await dialog.getByRole("contentinfo").getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});
