import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { addAndLogIn, stubBrowserApis } from "./helpers.ts";
import { control, MOCKS, PASSWORD } from "./mocks.ts";

/** E2E 9 of SPECIFICATION.md §13.2, plus "Validate on instance" (§7.8.3). */

stubBrowserApis();

const PROFILES_KEY = "agama-dashboard:v1:profiles";

/** Replaces the whole content of the Monaco editor. */
async function setEditorContent(page: Page, text: string) {
  const lines = page.locator(".monaco-editor .view-lines");
  await lines.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  // insertText avoids most of Monaco's auto-closing of brackets and quotes, but some closers may
  // still be added after the cursor: drop them.
  await page.keyboard.insertText(text);
  await page.keyboard.press("Shift+ControlOrMeta+End");
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await lines.innerText()).replace(/\u00a0/g, " ")).toBe(text);
}

const storedProfiles = (page: Page) =>
  page.evaluate(
    (key) =>
      (JSON.parse(localStorage.getItem(key) ?? "[]") as { name: string; content: string }[]).map(
        (p) => [p.name, p.content],
      ),
    PROFILES_KEY,
  );

test("9. profiles: create, edit, rename, upload, delete, export and import, persist", async ({
  page,
}) => {
  const hosts = new Set<string>();
  page.on("request", (request) => hosts.add(new URL(request.url()).host));

  await page.goto("./#/profiles");
  await expect(page.getByRole("heading", { name: "No profiles yet" })).toBeVisible();

  // Create from the bundled example; the editor opens.
  await page.getByRole("button", { name: "New profile" }).click();
  const dialog = page.getByRole("dialog", { name: "New profile" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Base");
  await dialog.getByLabel("Minimal Tumbleweed example (JSON)").check();
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: "Base", level: 1 })).toBeVisible();
  await expect(page.locator(".monaco-editor .view-lines")).toContainText('"Tumbleweed"');

  // The bundled schema flags unknown properties (§7.8.3).
  await setEditorContent(page, '{"product": {"id": "Tumbleweed"}, "bogus": 1}');
  await expect(page.getByRole("list", { name: "Problems" })).toContainText("bogus");

  // Edit, format, rename and save with Ctrl+S
  await setEditorContent(page, '{"product":{"id":"Leap"}}');
  await expect(page.getByRole("list", { name: "Problems" })).toBeHidden();
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Base Leap");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Saved Base Leap")).toBeVisible();
  await expect
    .poll(() => storedProfiles(page))
    .toEqual([["Base Leap", '{\n  "product": {\n    "id": "Leap"\n  }\n}\n']]);

  // Unsaved changes are guarded.
  await setEditorContent(page, "{}");
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link").click();
  await page
    .getByRole("dialog", { name: /Leave without saving/ })
    .getByRole("button", { name: "Discard changes" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Installation profiles", level: 1 }),
  ).toBeVisible();

  // Upload with the file picker, and by dropping a file onto the page
  await page.getByLabel("Upload").setInputFiles([
    {
      name: "lab.jsonnet",
      mimeType: "text/plain",
      buffer: Buffer.from("{ product: { id: 'Tumbleweed' } }\n"),
    },
    {
      name: "autoinst.xml",
      mimeType: "text/xml",
      buffer: Buffer.from("<?xml version='1.0'?><profile/>"),
    },
  ]);
  await expect(page.getByText(/AutoYaST profiles are not supported/)).toBeVisible();
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['{"product": {"id": "MicroOS"}}'], "micro.json"));
    return transfer;
  });
  await page.getByTestId("profiles-drop-zone").dispatchEvent("drop", { dataTransfer });
  const table = page.getByRole("grid", { name: "Profiles" });
  await expect(table.getByRole("link")).toHaveText(["Base Leap", "lab.jsonnet", "micro.json"]);
  await expect(table.getByRole("row", { name: /lab/ })).toContainText("Jsonnet");

  // Export the library as a bundle
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export all" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("agama-dashboard-profiles.json");
  const bundlePath = await download.path();
  const bundle = JSON.parse(await readFile(bundlePath, "utf8")) as { profiles: unknown[] };
  expect(bundle.profiles).toHaveLength(3);

  // Delete one profile
  await table
    .getByRole("row", { name: /micro/ })
    .getByRole("button", { name: "Kebab toggle" })
    .click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page
    .getByRole("dialog", { name: /Delete micro\.json\?/ })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(table.getByRole("link")).toHaveText(["Base Leap", "lab.jsonnet"]);

  // Import the bundle back: the deleted one returns, conflicts are resolved per name.
  await page.getByLabel("Import bundle").setInputFiles(bundlePath);
  const conflicts = page.getByRole("dialog", { name: "Import profiles" });
  await conflicts
    .getByRole("row", { name: /Base Leap/ })
    .getByRole("button", { name: "Keep both" })
    .click();
  await conflicts.getByRole("row", { name: /lab/ }).getByRole("button", { name: "Skip" }).click();
  await conflicts.getByRole("button", { name: "Import" }).click();
  await expect(table.getByRole("link")).toHaveText([
    "Base Leap",
    "Base Leap (2)",
    "lab.jsonnet",
    "micro.json",
  ]);

  // Everything persists across a reload.
  await page.reload();
  await expect(table.getByRole("link")).toHaveText([
    "Base Leap",
    "Base Leap (2)",
    "lab.jsonnet",
    "micro.json",
  ]);
  await table.getByRole("link", { name: "lab.jsonnet" }).click();
  await expect(page.locator(".monaco-editor .view-lines")).toContainText("Tumbleweed");

  // Monaco and the schema are bundled: nothing was requested from another host (§4, §9.1), except
  // the discovery server at its default address (§7.9).
  expect([...hosts].filter((host) => host !== "localhost:9580")).toEqual(["localhost:4173"]);
});

test("validate a profile on an instance (§7.8.3)", async ({ page, request }) => {
  await control(request, MOCKS.current, "reset", { preset: "initial" });
  await page.goto("./");
  await addAndLogIn(page, MOCKS.current, PASSWORD);
  await expect(page.getByText("Product not selected")).toBeVisible();

  await page.getByRole("link", { name: "Profiles" }).click();
  await page.getByRole("button", { name: "New profile" }).click();
  const dialog = page.getByRole("dialog", { name: "New profile" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Failing");
  await dialog.getByLabel("Jsonnet example").check();
  await dialog.getByRole("button", { name: "Create" }).click();
  await setEditorContent(page, 'error "no disk found"');

  await page.getByRole("button", { name: "Validate on instance…" }).click();
  const validate = page.getByRole("dialog", { name: "Validate on instance" });
  await validate.getByRole("button", { name: "Validate", exact: true }).click();
  await expect(validate.getByRole("heading", { name: /Jsonnet evaluation failed/ })).toBeVisible();
  await expect(validate.getByText(/RUNTIME ERROR: no disk found/)).toBeVisible();
  await validate.getByRole("button", { name: "Close" }).last().click();

  await setEditorContent(page, "{ product: { id: 'Tumbleweed' } }");
  await page.getByRole("button", { name: "Validate on instance…" }).click();
  await validate.getByRole("button", { name: "Validate", exact: true }).click();
  // The mock evaluates only JSON-compatible Jsonnet.
  await expect(validate.getByRole("heading", { name: /Jsonnet evaluation failed/ })).toBeVisible();
  await validate.getByRole("button", { name: "Close" }).last().click();

  await setEditorContent(page, '{"product": {"id": "Tumbleweed"}}');
  await page.getByRole("button", { name: "Validate on instance…" }).click();
  await validate.getByRole("button", { name: "Validate", exact: true }).click();
  await expect(validate.getByText("The profile is valid")).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the editor's context menu is opaque (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("./");
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
      PROFILES_KEY,
      JSON.stringify([
        {
          id: "p1",
          name: "Lab",
          format: "json",
          content: '{\n  "product": { "id": "Tumbleweed" }\n}\n',
          createdAt: "2026-12-04T10:00:00.000Z",
          updatedAt: "2026-12-04T10:00:00.000Z",
        },
      ]),
    ] as const);
    // The profiles are read when the page loads.
    await page.goto("./#/profiles/p1");
    await page.reload();
    const lines = page.locator(".monaco-editor .view-lines");
    await expect(lines).toContainText("Tumbleweed");
    await lines.click({ button: "right" });

    // Monaco's menu takes the theme's colors (CSS variables of the page): not transparent, and
    // without PatternFly's link underline.
    const menu = page.locator(".monaco-menu-container");
    const item = menu.getByRole("menuitem", { name: /^Command Palette/ });
    await expect(item).toBeVisible();
    await expect(menu).not.toHaveCSS("box-shadow", "none");
    await expect(menu.locator(".monaco-scrollable-element").first()).not.toHaveCSS(
      "background-color",
      "rgba(0, 0, 0, 0)",
    );
    await expect(item.locator("a, .action-label").first()).toHaveCSS(
      "text-decoration-line",
      "none",
    );
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });
}
