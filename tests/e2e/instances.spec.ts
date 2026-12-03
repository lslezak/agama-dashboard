import { expect, test, type Page } from "@playwright/test";
import { control, MOCKS } from "./mocks.ts";

/** E2E 1–4 of SPECIFICATION.md §13.2, plus the registry actions of §7.1.5. */

const ORIGIN = "http://localhost:4173";

/**
 * Records clipboard writes and `window.open` calls. Reading the real clipboard needs permissions
 * that Firefox does not offer in Playwright, and a certificate-warning tab cannot be inspected.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const record = window as unknown as { __clipboard: string[]; __opened: unknown[][] };
    record.__clipboard = [];
    record.__opened = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          record.__clipboard.push(text);
          return Promise.resolve();
        },
      },
    });
    window.open = (...args: unknown[]) => {
      record.__opened.push(args);
      return null;
    };
  });
});

const recorded = (page: Page, key: "__clipboard" | "__opened") =>
  page.evaluate((key) => (window as unknown as Record<string, unknown[]>)[key], key);

/** Opens the Add wizard, enters the address and goes to the connection step. */
async function addInstance(page: Page, address?: string) {
  await page.getByRole("button", { name: "Add instance" }).click();
  const wizard = page.getByRole("dialog", { name: "Add instance" });
  if (address !== undefined) await wizard.getByRole("textbox", { name: "Address" }).fill(address);
  await wizard.getByRole("button", { name: "Next" }).click();
  return wizard;
}

test("1. the empty state shows the CORS note with this origin, and copy works", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "No instances yet" })).toBeVisible();
  const parameter = page.getByRole("textbox", { name: "Boot parameter" });
  await expect(parameter).toHaveValue(`inst.cors=${ORIGIN}`);
  // `*` is only mentioned in the collapsed troubleshooting note.
  await expect(page.getByText("inst.cors=*")).toBeHidden();

  await page.getByRole("button", { name: "Copy" }).click();
  expect(await recorded(page, "__clipboard")).toEqual([`inst.cors=${ORIGIN}`]);
});

test("2. suggests agama.local, then agama-2.local", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Add instance" }).click();
  let wizard = page.getByRole("dialog", { name: "Add instance" });
  await expect(wizard.getByRole("textbox", { name: "Address" })).toHaveValue("https://agama.local");
  await wizard.getByRole("button", { name: "Next" }).click();
  // agama.local resolves to the loopback address, where nothing listens on port 443.
  await expect(wizard.getByText("Certificate not trusted or offline")).toBeVisible();
  await wizard.getByRole("button", { name: "Close", exact: true }).click();

  await expect(page.getByRole("row", { name: "agama.local" })).toBeVisible();
  await page.getByRole("button", { name: "Add instance" }).click();
  wizard = page.getByRole("dialog", { name: "Add instance" });
  await expect(wizard.getByRole("textbox", { name: "Address" })).toHaveValue(
    "https://agama-2.local",
  );
  // A registered address is rejected.
  await wizard.getByRole("textbox", { name: "Address" }).fill("agama.local");
  await wizard.getByRole("button", { name: "Next" }).click();
  await expect(wizard.getByText("https://agama.local is already registered.")).toBeVisible();
});

test.describe("3. untrusted certificate", () => {
  test.use({ ignoreHTTPSErrors: false });

  test("shows the state and opens the instance to accept the certificate", async ({ page }) => {
    await page.goto("./");
    const wizard = await addInstance(page, MOCKS.current);
    await expect(wizard.getByText("Certificate not trusted or offline")).toBeVisible();
    await wizard.getByRole("button", { name: "Open to accept the certificate" }).click();
    expect(await recorded(page, "__opened")).toEqual([
      [`${MOCKS.current}/api/ping`, "_blank", "noopener"],
    ]);
    await wizard.getByRole("button", { name: "Close", exact: true }).click();

    const row = page.getByRole("row", { name: "localhost" });
    await expect(row.getByText("Certificate not trusted or offline")).toBeVisible();
    await expect(row.getByRole("button", { name: "Open to accept the certificate" })).toBeVisible();
  });
});

test("3. the wizard advances by itself once the instance is reachable", async ({
  page,
  request,
}) => {
  await control(request, MOCKS.current, "mode", { mode: "down" });
  try {
    await page.goto("./");
    const wizard = await addInstance(page, MOCKS.current);
    await expect(wizard.getByText("Certificate not trusted or offline")).toBeVisible();
    // Like accepting the certificate in the other tab: the next 2 s re-probe succeeds.
    await control(request, MOCKS.current, "mode", { mode: "normal" });
    await expect(wizard.getByText("Login required")).toBeVisible({ timeout: 10_000 });
    await expect(wizard.getByRole("button", { name: "Finish" })).toBeVisible();
  } finally {
    await control(request, MOCKS.current, "mode", { mode: "normal" });
  }
});

test("4. CORS disabled on the instance → corsNotEnabled", async ({ page }) => {
  await page.goto("./");
  for (const mock of [MOCKS.noCors, MOCKS.otherOrigin]) {
    const wizard = await addInstance(page, mock);
    const alert = wizard.getByRole("heading", { name: /Access from this dashboard not allowed/ });
    await expect(alert).toBeVisible();
    await expect(wizard.getByRole("textbox", { name: "Boot parameter" })).toHaveValue(
      `inst.cors=${ORIGIN}`,
    );
    await wizard.getByRole("button", { name: "Close", exact: true }).click();
  }
  await expect(page.getByText("Access from this dashboard not allowed")).toHaveCount(2);
});

test("a reachable instance needs login, and the registry survives a reload", async ({ page }) => {
  await page.goto("./");
  const wizard = await addInstance(page, "localhost:9443");
  await expect(wizard.getByText("Login required")).toBeVisible();
  await expect(wizard.getByText(MOCKS.current)).toBeVisible();
  await wizard.getByRole("button", { name: "Finish" }).click();
  await expect(wizard).toBeHidden();

  const row = page.getByRole("row", { name: "localhost" });
  await expect(row.getByText("Login required")).toBeVisible();
  await page.reload();
  await expect(row.getByText("Login required")).toBeVisible();
});

test("rename, edit the address and remove", async ({ page }) => {
  await page.goto("./");
  let wizard = await addInstance(page, MOCKS.current);
  await wizard.getByRole("button", { name: "Finish" }).click();
  wizard = await addInstance(page, MOCKS.noCors);
  await wizard.getByRole("button", { name: "Close", exact: true }).click();

  // Rename
  const first = page.getByRole("row", { name: "localhost" }).first();
  await first.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("lab-node-1");
  await page.getByRole("button", { name: "Save" }).click();
  const renamed = page.getByRole("row", { name: "lab-node-1" });
  await expect(renamed).toBeVisible();

  // Edit address: a duplicate is rejected; a new address is probed.
  await renamed.getByRole("button", { name: "Kebab toggle" }).click();
  await page.getByRole("menuitem", { name: "Edit address" }).click();
  const field = page.getByRole("textbox", { name: "Address" });
  await field.fill(MOCKS.noCors);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`${MOCKS.noCors} is already registered.`)).toBeVisible();
  await field.fill(MOCKS.otherOrigin);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(renamed.getByText("Access from this dashboard not allowed")).toBeVisible();

  // Remove both, with confirmation
  await page.getByRole("checkbox", { name: "Select all" }).check();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "Remove 2 instances?" });
  await confirm.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("heading", { name: "No instances yet" })).toBeVisible();
});
