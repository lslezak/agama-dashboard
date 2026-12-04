import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import { routes } from "../../router";
import { createServices, type Services } from "../../services";
import { FakeAgama } from "../../test/fakeAgama";

let services: Services;

function renderApp(path: string, fake: FakeAgama) {
  services = createServices({
    discovery: null,
    storage: null,
    sessionStorage: null,
    fetch: fake.fetch,
    createSocket: fake.createSocket,
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} services={services} storage={localStorage} />);
}

afterEach(() => localStorage.clear());

describe("Login (§7.3)", () => {
  it("logs in to several instances at once and reports the failures", async () => {
    const user = userEvent.setup();
    const fake = new FakeAgama();
    fake.add("https://a.local");
    fake.add("https://b.local", { password: "other" });
    renderApp("/instances", fake);
    services.instances.getState().add("https://a.local");
    services.instances.getState().add("https://b.local");
    await waitFor(() => expect(screen.getAllByText("Login required")).toHaveLength(2));

    await user.click(screen.getByRole("checkbox", { name: /Select all/ }));
    await user.click(screen.getByRole("button", { name: "Log in…" }));
    const dialog = screen.getByRole("dialog", { name: "Log in to 2 instances" });
    const field = within(dialog).getByLabelText(/Root password/);
    await user.type(field, "agama");
    await user.click(within(dialog).getByRole("button", { name: "Show password" }));
    expect(field).toHaveAttribute("type", "text");
    expect(document.body.innerHTML).not.toContain('value="agama"');
    await user.click(within(dialog).getByRole("button", { name: "Log in" }));

    expect(await within(dialog).findByText("Login failed on 1 instances")).toBeInTheDocument();
    expect(within(dialog).getByText(/b\.local: Wrong password/)).toBeInTheDocument();
    expect(field).toHaveAttribute("type", "password");
    expect(services.credentials.getState().knownPasswords).toHaveLength(1);

    await user.type(field, "other{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText("Login required")).not.toBeInTheDocument();
    expect(services.credentials.getState().knownPasswords).toHaveLength(2);
  });
});

describe("Settings → Known passwords (§7.10)", () => {
  it("adds, relabels, reorders and deletes passwords without showing them", async () => {
    const user = userEvent.setup();
    renderApp("/settings#known-passwords", new FakeAgama());

    // "Enter passwords" links here: the Add dialog is open, with the password field focused.
    let dialog = screen.getByRole("dialog", { name: "Add password" });
    let secret = within(dialog).getByLabelText(/^Password/, { selector: "input" });
    await waitFor(() => expect(secret).toHaveFocus());
    expect(within(dialog).getByRole("button", { name: "Add" })).toBeDisabled();
    await user.type(secret, "s3cret-one");
    await user.type(within(dialog).getByRole("textbox", { name: "Label" }), "First");
    await user.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(dialog).not.toBeInTheDocument();
    expect(screen.getByText("First")).toBeInTheDocument();

    // Cancel adds nothing; Enter in the password field adds it with the default label.
    await user.click(screen.getByRole("button", { name: "Add password" }));
    dialog = screen.getByRole("dialog", { name: "Add password" });
    await user.type(within(dialog).getByLabelText(/^Password/, { selector: "input" }), "x");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(services.credentials.getState().knownPasswords).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Add password" }));
    dialog = screen.getByRole("dialog", { name: "Add password" });
    secret = within(dialog).getByLabelText(/^Password/, { selector: "input" });
    await waitFor(() => expect(secret).toHaveFocus());
    await user.type(secret, "s3cret-two{Enter}");
    expect(dialog).not.toBeInTheDocument();
    expect(screen.getByText("Password 2")).toBeInTheDocument();
    expect(document.body.innerHTML).not.toMatch(/s3cret/);

    await user.click(screen.getByRole("button", { name: "Move Password 2 up" }));
    expect(services.credentials.getState().knownPasswords.map((p) => p.label)).toEqual([
      "Password 2",
      "First",
    ]);
    await user.click(screen.getByRole("button", { name: "Rename First" }));
    const label = screen.getAllByRole("textbox", { name: "Label" })[0] as HTMLElement;
    await user.clear(label);
    await user.type(label, "Lab{Enter}");
    expect(screen.getByText("Lab")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete Lab" }));
    expect(services.credentials.getState().knownPasswords.map((p) => p.label)).toEqual([
      "Password 2",
    ]);

    await user.click(screen.getByRole("switch", { name: /Log in automatically/ }));
    await user.click(screen.getByRole("radio", { name: /In this browser/ }));
    expect(services.settings.getState().settings).toMatchObject({
      autoLogin: false,
      rememberSessions: "browser",
    });
  });
});
