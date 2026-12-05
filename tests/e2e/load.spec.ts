import { expect, test, type Page } from "@playwright/test";
import { addAndLogIn, rowWith, stubBrowserApis } from "./helpers.ts";
import { control, MOCKS, PASSWORD } from "./mocks.ts";

/** E2E 10 of SPECIFICATION.md §13.2: loading profiles (§7.8.5). */

stubBrowserApis();

const PROFILES_KEY = "agama-dashboard:v1:profiles";
const STORED = '{"product": {"id": "Tumbleweed"}}';
const EDITED = '{"product": {"id": "Tumbleweed"}, "root": {"password": "edited-secret"}}';

const profile = (id: string, name: string, format: string, content: string) => ({
  id,
  name,
  format,
  content,
  createdAt: "2026-12-03T10:00:00.000Z",
  updatedAt: "2026-12-03T10:00:00.000Z",
});

/** Replaces the whole content of the Monaco editor (see profiles.spec.ts). */
async function setEditorContent(page: Page, text: string) {
  const lines = page.locator(".monaco-editor .view-lines");
  await lines.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.insertText(text);
  await page.keyboard.press("Shift+ControlOrMeta+End");
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await lines.innerText()).replace(/\u00a0/g, " ")).toBe(text);
}

test("10. load a profile: edited JSON merged, Jsonnet error shown", async ({ page, request }) => {
  await control(request, MOCKS.current, "reset", { preset: "initial" });
  await page.goto("./");
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
    PROFILES_KEY,
    JSON.stringify([
      profile("p1", "Base", "json", STORED),
      profile("p2", "Broken", "jsonnet", 'error "no disk found"'),
    ]),
  ] as const);
  await page.reload();
  await addAndLogIn(page, MOCKS.current, PASSWORD);
  const row = rowWith(page, "9443");
  await expect(row.getByText("Product not selected")).toBeVisible();

  // "Load profile…" on the row: the instance is pre-selected.
  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Load profile…" }).click();
  const dialog = page.getByRole("dialog", { name: "Load profile" });
  await expect(dialog.getByRole("checkbox")).toBeChecked();
  await dialog.getByLabel("Profile").selectOption({ label: "Base" });
  await dialog.getByRole("button", { name: "Next" }).click();

  // Edit a temporary copy.
  await expect(page.locator(".monaco-editor .view-lines")).toContainText("Tumbleweed");
  await dialog.getByText("Edit before loading").click();
  await expect(dialog.getByRole("switch", { name: "Edit before loading" })).toBeChecked();
  await setEditorContent(page, EDITED);
  await dialog.getByRole("button", { name: "Next" }).click();

  // Merge is the default; the mock receives the edited content.
  await expect(dialog.getByRole("radio", { name: "Merge" })).toBeChecked();
  const [patch] = await Promise.all([
    page.waitForRequest((r) => r.method() === "PATCH" && r.url().endsWith("/api/config")),
    dialog.getByRole("button", { name: "Load" }).click(),
  ]);
  expect(patch.postDataJSON()).toEqual({ update: JSON.parse(EDITED) as unknown });
  const results = dialog.getByRole("list", { name: "Results" });
  await expect(results.getByRole("listitem")).toContainText("Loaded");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();

  // The stored profile is unchanged; the configuration changed on the instance.
  const stored = await page.evaluate((key) => localStorage.getItem(key), PROFILES_KEY);
  expect((JSON.parse(stored ?? "[]") as { content: string }[])[0]?.content).toBe(STORED);
  const state = (await (await request.get(`${MOCKS.current}/__control/state`)).json()) as {
    config: unknown;
  };
  expect(state.config).toMatchObject(JSON.parse(EDITED) as Record<string, unknown>);

  // Drag the Jsonnet profile from the quick list onto the row (not selected): a menu at the drop
  // point; Merge loads at once, and the toast shows the evaluation error.
  const quickList = page.getByRole("list", { name: "Profiles to load" });
  const dragOnto = (name: string) =>
    quickList
      .getByRole("listitem", { name })
      .getByTestId("draggable-profile")
      // Grabbed at the grip
      .dragTo(row, { sourcePosition: { x: 5, y: 5 } });
  await dragOnto("Broken");
  const menu = page.getByRole("menu", { name: /^Load Broken into / });
  await expect(menu.getByRole("menuitem", { name: /^Merge/ })).toBeFocused();
  await menu.getByRole("menuitem", { name: /^Merge/ }).click();
  await expect(menu).toBeHidden();
  const toast = page.getByRole("heading", { name: /Loading Broken into .* failed/ }).locator("..");
  await expect(toast).toContainText(/Jsonnet evaluation failed:\s+RUNTIME ERROR: no disk found/);
  await expect(dialog).toBeHidden();

  // "Edit before loading…" opens the dialog at the review step, editing a copy.
  await dragOnto("Base");
  await page
    .getByRole("menu", { name: /^Load Base into / })
    .getByRole("menuitem", { name: "Edit before loading…" })
    .click();
  await expect(dialog.getByRole("switch", { name: "Edit before loading" })).toBeChecked();
  await expect(page.locator(".monaco-editor .view-lines")).toContainText("Tumbleweed");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByLabel("Profile")).toHaveValue("p1");
  await expect(dialog.getByRole("checkbox")).toBeChecked();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // "Reset configuration…" (§7.8.6): confirmed, an empty profile replaces the configuration.
  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Reset configuration…" }).click();
  const reset = page.getByRole("dialog", { name: /Reset the configuration of .*\?$/ });
  const [put] = await Promise.all([
    page.waitForRequest((r) => r.method() === "PUT" && r.url().endsWith("/api/config")),
    reset.getByRole("button", { name: "Reset" }).click(),
  ]);
  expect(put.postDataJSON()).toEqual({});
  await expect(reset).toBeHidden();
  await expect(page.getByText(/The configuration of .* was reset/)).toBeVisible();
  const after = (await (await request.get(`${MOCKS.current}/__control/state`)).json()) as {
    config: unknown;
  };
  expect(after.config).toEqual({});
});

test("a JSON file dropped from the desktop onto a row is loaded, not stored", async ({
  page,
  request,
}) => {
  await control(request, MOCKS.current, "reset", { preset: "initial" });
  await page.goto("./");
  await addAndLogIn(page, MOCKS.current, PASSWORD);
  const row = rowWith(page, "9443");
  await expect(row.getByText("Product not selected")).toBeVisible();

  // The browser's own DataTransfer, with a file in it, as the desktop gives it
  const files = await page.evaluateHandle((content) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], "lab.json", { type: "application/json" }));
    return transfer;
  }, STORED);
  await page.locator("body").dispatchEvent("dragenter", { dataTransfer: files });
  await expect(row).toHaveAttribute("data-drop-target", "candidate");
  await row.dispatchEvent("dragover", { dataTransfer: files });
  await expect(row).toHaveAttribute("data-drop-target", "active");
  await row.dispatchEvent("drop", { dataTransfer: files });

  const menu = page.getByRole("menu", { name: /^Load lab\.json into / });
  const [patch] = await Promise.all([
    page.waitForRequest((r) => r.method() === "PATCH" && r.url().endsWith("/api/config")),
    menu.getByRole("menuitem", { name: /^Merge/ }).click(),
  ]);
  expect(patch.postDataJSON()).toEqual({ update: JSON.parse(STORED) as unknown });
  await expect(page.getByRole("heading", { name: /Loaded lab\.json into / })).toBeVisible();
  await expect(row.getByText("Product not selected")).toBeHidden();
  expect(await page.evaluate((key) => localStorage.getItem(key), PROFILES_KEY)).toBeNull();
});
