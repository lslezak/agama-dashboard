import { expect, test, type Locator, type Page } from "@playwright/test";

export const ORIGIN = "http://localhost:4173";

/**
 * Records clipboard writes and `window.open` calls. Reading the real clipboard needs permissions
 * that Firefox does not offer in Playwright, and a certificate-warning tab cannot be inspected.
 */
export function stubBrowserApis(): void {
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
}

export const recorded = (page: Page, key: "__clipboard" | "__opened") =>
  page.evaluate((key) => (window as unknown as Record<string, unknown[]>)[key], key);

/** Opens the Add wizard, enters the address and goes to the connection step. */
export async function addInstance(page: Page, address?: string): Promise<Locator> {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const wizard = page.getByRole("dialog", { name: "Add instance" });
  if (address !== undefined) await wizard.getByRole("textbox", { name: "Address" }).fill(address);
  await wizard.getByRole("button", { name: "Next" }).click();
  return wizard;
}

/** Adds a reachable instance without logging in ("Log in later", then Finish). */
export async function addWithoutLogin(page: Page, address: string): Promise<void> {
  const wizard = await addInstance(page, address);
  await wizard.getByRole("button", { name: "Log in later" }).click();
  await wizard.getByRole("button", { name: "Finish" }).click();
  await expect(wizard).toBeHidden();
}

/** Adds an instance and logs in through the wizard's login step. */
export async function addAndLogIn(page: Page, address: string, password: string): Promise<void> {
  const wizard = await addInstance(page, address);
  await wizard.getByLabel("Root password").fill(password);
  await wizard.locator("form").getByRole("button", { name: "Log in", exact: true }).click();
  await wizard.getByRole("button", { name: "Finish" }).click();
  await expect(wizard).toBeHidden();
}

/** The instance row whose address line contains `text`, e.g. a port. */
export const rowWith = (page: Page, text: string) =>
  page
    .getByRole("row")
    .filter({ has: page.getByTestId("instance-addresses").filter({ hasText: text }) });
