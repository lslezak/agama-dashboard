import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { routes } from "../router";
import { createServices, type Services } from "../services";
import { FakeAgama } from "./fakeAgama";

/**
 * Password non-disclosure (SPECIFICATION.md §9.2): sentinel passwords go through every place that
 * takes one, and must never show up in the page, in browser storage, in the console or in the
 * "Export all data" file. Session tokens may be stored, but are never shown.
 */

const A = "https://agama.local";
const B = "https://agama-2.local";
const C = "https://agama-3.local";
const WIZARD_SECRET = "Sentinel-wizard-7f3a";
const BULK_SECRET = "Sentinel-bulk-91c2";
const SETTINGS_SECRET = "Sentinel-settings-44d0";
const WRONG_SECRET = "Sentinel-wrong-0b5e";
const SECRETS = [WIZARD_SECRET, BULK_SECRET, SETTINGS_SECRET, WRONG_SECRET];

let services: Services;
let fake: FakeAgama;
let consoleOutput: string[];
let exported: Blob[];

/** Everything the page shows or holds outside the password fields being typed into. */
function pageText(): string {
  const values = [...document.querySelectorAll("input, textarea")].map(
    (field) => (field as HTMLInputElement).value,
  );
  return [document.body.innerHTML, document.body.textContent, ...values, document.title].join("\n");
}

function storedText(): string {
  const dump = (storage: Storage) =>
    Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "")
      .map((key) => `${key}=${storage.getItem(key)}`)
      .join("\n");
  return `${dump(localStorage)}\n${dump(sessionStorage)}`;
}

function expectNoSecrets(where: string, text: string) {
  for (const secret of SECRETS) expect(text, `${secret} in ${where}`).not.toContain(secret);
}

function expectNothingDisclosed() {
  expectNoSecrets("the page", pageText());
  expectNoSecrets("browser storage", storedText());
  expectNoSecrets("the console", consoleOutput.join("\n"));
}

const tokens = () => [A, B, C].flatMap((origin) => [...fake.get(origin).validTokens]);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  fake = new FakeAgama();
  consoleOutput = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      consoleOutput.push(
        args.map((arg) => (arg instanceof Error ? arg.stack : String(arg))).join(" "),
      );
      // JSON too: objects would print as "[object Object]" above.
      consoleOutput.push(args.map((arg) => JSON.stringify(arg) ?? "").join(" "));
    });
  }
  exported = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob: Blob | MediaSource) => {
    exported.push(blob as Blob);
    return "blob:export";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("Password non-disclosure (§9.2)", () => {
  it("never shows, stores, logs or exports a password", async () => {
    const user = userEvent.setup();
    fake.add(A, { password: WIZARD_SECRET });
    fake.add(B, { password: BULK_SECRET });
    fake.add(C, { password: BULK_SECRET });
    // Real browser storage, so that what the dashboard persists can be inspected.
    services = createServices({
      discovery: null,
      storage: localStorage,
      sessionStorage,
      fetch: fake.fetch,
      createSocket: fake.createSocket,
    });
    const router = createMemoryRouter(routes, { initialEntries: ["/instances"] });
    render(<App router={router} services={services} storage={localStorage} />);

    // 1. The Add instance wizard: a wrong password, then the right one (§7.1.1).
    await user.click(screen.getByRole("button", { name: "Add" }));
    const wizard = screen.getByRole("dialog", { name: "Add instance" });
    const address = within(wizard).getByRole("textbox", { name: "Address" });
    await user.clear(address);
    await user.type(address, `${A}{Enter}`);
    const field = await within(wizard).findByLabelText(/Root password/);
    await user.type(field, WRONG_SECRET);
    await user.click(within(wizard).getByRole("button", { name: "Show password" }));
    expect(field).toHaveAttribute("type", "text");
    await user.type(field, "{Enter}");
    expect(await within(wizard).findByText("Wrong password")).toBeInTheDocument();
    // The form is replaced by a spinner while logging in, so the field is a new one.
    const retry = within(wizard).getByLabelText(/Root password/);
    expect(retry).toHaveAttribute("type", "password");
    expect(retry).toHaveValue("");
    expectNothingDisclosed();

    await user.type(retry, `${WIZARD_SECRET}{Enter}`);
    await user.click(await within(wizard).findByRole("button", { name: "Finish" }));
    await waitFor(() => expect(services.connections.getState().connections).not.toEqual({}));
    expectNothingDisclosed();

    // 2. The Login dialog with "Add to known passwords" (§7.3): the known wizard password fails
    // on both; the one entered for B then logs in C automatically (§7.3.2).
    services.instances.getState().add(B);
    services.instances.getState().add(C);
    expect(await screen.findAllByText("Login failed")).toHaveLength(2);
    const rowB = screen.getByRole("row", { name: /agama-2\.local/ });
    await user.click(within(rowB).getByRole("button", { name: "Log in" }));
    const dialog = screen.getByRole("dialog", { name: "Log in to agama-2.local" });
    const bulk = within(dialog).getByLabelText(/Root password/);
    await user.type(bulk, BULK_SECRET);
    await user.click(within(dialog).getByRole("button", { name: "Show password" }));
    await user.click(within(dialog).getByRole("button", { name: "Log in" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(
        Object.values(services.connections.getState().connections).map((c) => c.state),
      ).toEqual(["connected", "connected", "connected"]),
    );
    expect(services.credentials.getState().knownPasswords).toHaveLength(2);
    expectNothingDisclosed();

    // The session tokens may be stored (§9.3), but they are not shown.
    expect(tokens()).toHaveLength(3);
    for (const token of tokens()) expect(pageText()).not.toContain(token);
    expect(storedText()).toContain(tokens()[0]);

    // 3. Settings → Known passwords: add one with the reveal toggle on (§7.10).
    await user.click(screen.getByRole("link", { name: "Settings" }));
    await user.click(await screen.findByRole("button", { name: "Add password" }));
    const addDialog = screen.getByRole("dialog", { name: "Add password" });
    const secret = within(addDialog).getByLabelText(/^Password/, { selector: "input" });
    await user.type(secret, SETTINGS_SECRET);
    await user.click(within(addDialog).getByRole("button", { name: "Show password" }));
    expect(secret).toHaveAttribute("type", "text");
    await user.click(within(addDialog).getByRole("button", { name: "Add" }));
    // The field, and with it the secret, is gone with the dialog.
    expect(addDialog).not.toBeInTheDocument();
    expect(secret).not.toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Known passwords" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(services.credentials.getState().knownPasswords).toHaveLength(3);
    expectNothingDisclosed();

    // 4. "Export all data" (§7.10): instances, settings and profiles, no passwords or tokens, even
    // with the sessions remembered in localStorage (§9.3). Stored data is written with a debounce.
    await user.click(screen.getByRole("radio", { name: /In this browser/ }));
    await waitFor(() => {
      const stored = Object.values({ ...localStorage }).join("\n");
      expect(stored).toContain("agama-3.local");
      for (const token of tokens()) expect(stored).toContain(token);
    });
    await user.click(screen.getByRole("button", { name: "Export all data" }));
    expect(exported).toHaveLength(1);
    const file = await (exported[0] as Blob).text();
    expect(file).toContain("agama.local");
    expectNoSecrets("the export", file);
    for (const token of tokens()) expect(file).not.toContain(token);

    // Anything logged along the way did not contain a password either.
    expectNothingDisclosed();
  });
});
