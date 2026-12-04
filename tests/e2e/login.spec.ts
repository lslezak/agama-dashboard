import { expect, test, type Page } from "@playwright/test";
import {
  addAndLogIn,
  addInstance,
  addWithoutLogin,
  recorded,
  rowWith,
  stubBrowserApis,
} from "./helpers.ts";
import { control, MOCKS, OTHER_PASSWORD, PASSWORD, requestsOf } from "./mocks.ts";

/** E2E 5, 6, 12 and 15 of SPECIFICATION.md §13.2. */

stubBrowserApis();

test.beforeEach(async ({ request }) => {
  for (const [mock, preset] of [
    [MOCKS.current, "initial"],
    [MOCKS.legacy, "initial"],
    [MOCKS.second, "product"],
    [MOCKS.third, "ready"],
    [MOCKS.otherPassword, "initial"],
  ] as const) {
    await control(request, mock, "reset", { preset });
  }
});

/** Everything the page could have persisted: Web Storage, IndexedDB names and cookies. */
async function storedData(page: Page): Promise<string> {
  const inPage = await page.evaluate(async () => {
    const databases = (await indexedDB.databases?.()) ?? [];
    return JSON.stringify([{ ...localStorage }, { ...sessionStorage }, databases]);
  });
  return inPage + JSON.stringify(await page.context().cookies());
}

test("5. login: wrong password, then the right one; the password is never stored or rendered", async ({
  page,
}) => {
  const wrong = "wrong-secret-5";
  await page.goto("./");
  const wizard = await addInstance(page, MOCKS.otherPassword);
  const field = wizard.getByLabel("Root password");
  await field.fill(wrong);

  // The reveal toggle shows only what is being typed, and resets on submit.
  const reveal = wizard.getByRole("button", { name: "Show password" });
  await reveal.click();
  await expect(field).toHaveAttribute("type", "text");
  await expect(wizard.getByRole("button", { name: "Hide password" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The value is never mirrored into the DOM, not even while typing.
  expect(await page.content()).not.toContain(wrong);

  await wizard.locator("form").getByRole("button", { name: "Log in", exact: true }).click();
  await expect(wizard.getByText("Wrong password")).toBeVisible();
  await expect(field).toHaveAttribute("type", "password");

  await field.fill(OTHER_PASSWORD);
  await wizard.locator("form").getByRole("button", { name: "Log in", exact: true }).click();
  await expect(wizard.getByRole("button", { name: "Finish" })).toBeVisible();
  await wizard.getByRole("button", { name: "Finish" }).click();
  await expect(rowWith(page, "9449").getByText("Product not selected")).toBeVisible();

  // A second instance with another password: the known password does not work there.
  const second = await addInstance(page, MOCKS.current);
  await expect(second.getByText("None of the known passwords worked")).toBeVisible();
  await second.getByRole("button", { name: "Log in later" }).click();
  await second.getByRole("button", { name: "Finish" }).click();

  for (const secret of [wrong, OTHER_PASSWORD]) {
    expect(await page.content()).not.toContain(secret);
    expect(await storedData(page)).not.toContain(secret);
  }

  // Known passwords live in memory only: after a reload they are gone, the tab session is not.
  await page.reload();
  await expect(rowWith(page, "9449").getByText("Product not selected")).toBeVisible();
  const banner = page.getByText("Enter the known passwords to log in to 1 instance automatically");
  await expect(banner).toBeVisible();
  await page.getByRole("button", { name: "Enter passwords" }).click();
  // It opens the Add dialog in the settings, ready for typing.
  const dialog = page.getByRole("dialog", { name: "Add password" });
  await expect(dialog.getByRole("textbox", { name: "Password" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Known passwords" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Known passwords" })).toBeHidden();
});

test("6. automatic login with a known password across three instances", async ({ page }) => {
  await page.goto("./");
  for (const mock of [MOCKS.current, MOCKS.second, MOCKS.third]) {
    await addWithoutLogin(page, mock);
  }
  await expect(page.getByText("Login required")).toHaveCount(3);

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Add password" }).click();
  const dialog = page.getByRole("dialog", { name: "Add password" });
  await dialog.getByRole("textbox", { name: "Password" }).fill(PASSWORD);
  await dialog.getByRole("textbox", { name: "Label" }).fill("Lab default");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Lab default")).toBeVisible();
  expect(await page.content()).not.toContain(`value="${PASSWORD}"`);

  await page.getByRole("link", { name: "Instances", exact: true }).click();
  await expect(rowWith(page, "9443").getByText("Product not selected")).toBeVisible();
  await expect(rowWith(page, "9447").getByText("Not configured (1 issues)")).toBeVisible();
  await expect(rowWith(page, "9448").getByText("Ready to install")).toBeVisible();
  await expect(page.getByText("Login required")).toHaveCount(0);
});

test("12. Open UI (menu and monitor icon) opens the instance logged in, through /login?token=", async ({
  page,
}) => {
  await page.goto("./");
  await addAndLogIn(page, MOCKS.current, PASSWORD);
  const row = rowWith(page, "9443");
  await expect(row.getByText("Product not selected")).toBeVisible();
  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Open UI" }).click();

  const opened = (await recorded(page, "__opened")) as string[][];
  expect(opened).toHaveLength(1);
  const [url, target, features] = opened[0] ?? [];
  expect(url).toMatch(/^https:\/\/(localhost|127\.0\.0\.1):9443\/login\?token=[\w.-]+$/);
  expect([target, features]).toEqual(["_blank", "noopener,noreferrer"]);

  // The monitor icon next to the name does the same.
  await row.getByRole("button", { name: /^Open UI of .+ in a new tab$/ }).click();
  const byIcon = (await recorded(page, "__opened")) as string[][];
  expect(byIcon[1]).toEqual(opened[0]);

  // Logged out, the UI opens without a token.
  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(row.getByText("Login required")).toBeVisible();
  await row.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Open UI" }).click();
  const after = (await recorded(page, "__opened")) as string[][];
  expect(after[2]?.[0]).toMatch(/^https:\/\/(localhost|127\.0\.0\.1):9443\/$/);
});

test("15. an Agama without A1/A2 shows agamaTooOld after login, and nothing polls", async ({
  page,
  request,
}) => {
  await page.goto("./");
  const wizard = await addInstance(page, MOCKS.legacy);
  await wizard.getByLabel("Root password").fill(PASSWORD);
  await wizard.locator("form").getByRole("button", { name: "Log in", exact: true }).click();
  await expect(wizard.getByRole("heading", { name: /Agama too old/ })).toBeVisible();
  await wizard.getByRole("button", { name: "Log in later" }).click();
  await wizard.getByRole("button", { name: "Finish" }).click();

  const row = rowWith(page, "9444");
  await expect(row.getByText("Agama too old")).toBeVisible();
  await page.waitForTimeout(3_000); // proving that nothing happens
  const paths = (await requestsOf(request, MOCKS.legacy)).map((r) => `${r.method} ${r.path}`);
  expect(paths).toContain("POST /api/auth");
  expect(paths.filter((p) => /\/api\/(status|issues|questions|system)/.test(p))).toEqual([]);
});
