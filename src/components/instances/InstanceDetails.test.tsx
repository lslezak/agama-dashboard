import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { routes } from "../../router";
import { createServices, type Services } from "../../services";
import { FakeAgama } from "../../test/fakeAgama";

const A = "https://agama.local";
const B = "https://192.168.1.50";

let services: Services;
let fake: FakeAgama;

async function renderApp(origins: string[]) {
  services = createServices({
    discovery: null,
    storage: null,
    sessionStorage: null,
    fetch: fake.fetch,
    createSocket: fake.createSocket,
  });
  const router = createMemoryRouter(routes, { initialEntries: ["/instances"] });
  render(<App router={router} services={services} storage={localStorage} />);
  services.credentials.getState().add("Lab", "agama");
  for (const origin of origins) services.instances.getState().add(origin);
  await waitFor(() =>
    expect(Object.values(services.connections.getState().connections).map((c) => c.state)).toEqual(
      origins.map(() => "connected"),
    ),
  );
}

beforeEach(() => {
  localStorage.clear();
  fake = new FakeAgama();
});
afterEach(() => vi.restoreAllMocks());

describe("Instances page (§8.2)", () => {
  it("switches to the IP address when the user comes back from trusting it (§7.2.4)", async () => {
    const user = userEvent.setup();
    const system = {
      hostname: { hostname: "agama" },
      network: {
        devices: [{ name: "eth0", type: "ethernet", ipConfig: { addresses: ["192.168.1.50/24"] } }],
      },
    };
    // The IP does not answer yet: its certificate is not trusted.
    const named = fake.add(A, { system });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await renderApp([A]);

    await user.click(await screen.findByRole("button", { name: "Trust IP address 192.168.1.50" }));
    expect(open).toHaveBeenCalledWith(`${B}/api/ping`, "_blank", "noopener");
    expect(services.instances.getState().instances[0]?.activeAddress).toBe(A);

    // Accepted in the other tab; back in the dashboard, the IP is tested again and used.
    fake.add(B, { validTokens: named.validTokens, system });
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(services.instances.getState().instances[0]?.activeAddress).toBe(B));
    expect(screen.queryByRole("button", { name: /^Trust IP address/ })).not.toBeInTheDocument();
  });

  it("filters the rows; select all and bulk actions apply to the rows shown", async () => {
    const user = userEvent.setup();
    fake.add(A);
    fake.add(B);
    await renderApp([A, B]);

    const filter = screen.getByRole("textbox", { name: "Filter instances" });
    expect(screen.queryByRole("status", { name: "Filter results" })).not.toBeInTheDocument();
    await user.type(filter, "192.168");
    expect(screen.getByRole("status", { name: "Filter results" })).toHaveTextContent(
      "Displaying 1 of 2 instances",
    );
    expect(screen.queryByRole("row", { name: /agama\.local/ })).not.toBeInTheDocument();
    expect(screen.getByRole("row", { name: /192\.168\.1\.50/ })).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    await user.click(screen.getByRole("button", { name: "Install…" }));
    expect(screen.getByRole("dialog", { name: /Install 192\.168\.1\.50\?/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.clear(filter);
    await user.type(filter, "nothing");
    expect(screen.getByText("No instance matches “nothing”.")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Filter results" })).toHaveTextContent(
      "Displaying 0 of 2 instances",
    );
  });

  it("links the issue count of a not configured instance to the list of issues (§7.4)", async () => {
    const user = userEvent.setup();
    fake.add(A, {
      issues: [
        { scope: "users", class: "noAuth", description: "No root password" },
        { scope: "storage", class: "noRoot", description: "No root file system" },
      ],
    });
    await renderApp([A]);

    const status = screen.getByTestId("instance-status");
    expect(status).toHaveTextContent("Not configured (2 issues)");
    await user.click(within(status).getByRole("button", { name: "Show 2 issues" }));
    const popover = await screen.findByRole("dialog", { name: "Issues" });
    expect(within(popover).getByText("No root password")).toBeInTheDocument();
    expect(within(popover).getByText("No root file system")).toBeInTheDocument();
  });

  it("shows Product not selected instead of the issues without a product (§7.4)", async () => {
    fake.add(A, {
      issues: [
        { scope: "users", class: "noAuth", description: "No root password" },
        { scope: "manager", class: "noProduct", description: "No product selected" },
      ],
    });
    await renderApp([A]);
    const status = screen.getByTestId("instance-status");
    await waitFor(() => expect(status).toHaveTextContent("Product not selected"));
    expect(within(status).queryByRole("button")).not.toBeInTheDocument();
  });

  it("resets the configuration after a confirmation (§7.8.6)", async () => {
    const user = userEvent.setup();
    const C = "https://agama-2.local";
    fake.add(A, { config: { product: { id: "Tumbleweed" }, root: { password: "secret" } } });
    fake.add(C, { status: { stage: "installing", tasks: [], progresses: [] } });
    await renderApp([A, C]);
    const resetItem = () => screen.getByRole("menuitem", { name: "Reset configuration…" });

    // Not while installing: the same guard as loading.
    const busyRow = screen.getByRole("row", { name: /agama-2\.local/ });
    await user.click(within(busyRow).getByRole("button", { name: "Kebab toggle" }));
    expect(resetItem()).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");

    // Cancel changes nothing.
    const row = screen.getByRole("row", { name: /^agama\.local/ });
    await user.click(within(row).getByRole("button", { name: "Kebab toggle" }));
    await user.click(resetItem());
    let dialog = screen.getByRole("dialog", { name: /Reset the configuration of agama\.local\?$/ });
    expect(dialog).toHaveTextContent(/including the selected product/);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(dialog).not.toBeInTheDocument();
    expect(fake.get(A).requests).not.toContain("PUT /api/config");

    // Reset loads an empty profile, replacing the configuration.
    await user.click(within(row).getByRole("button", { name: "Kebab toggle" }));
    await user.click(resetItem());
    dialog = screen.getByRole("dialog", { name: /Reset the configuration of agama\.local\?$/ });
    await user.click(within(dialog).getByRole("button", { name: "Reset" }));
    expect(
      await screen.findByText("The configuration of agama.local was reset"),
    ).toBeInTheDocument();
    expect(dialog).not.toBeInTheDocument();
    expect(fake.get(A).requests).toContain("PUT /api/config");
    expect(fake.get(A).config).toEqual({});
  });

  it("shows None for no issues and no pending questions, like the Issues value", async () => {
    const user = userEvent.setup();
    fake.add(A);
    await renderApp([A]);

    await user.click(screen.getByRole("button", { name: "agama.local" }));
    const value = (term: string) =>
      screen
        .getByText(term, { selector: "dt *" })
        .closest(".pf-v6-c-description-list__group")
        ?.querySelector("dd")?.textContent;
    await waitFor(() => expect(value("Pending questions")).toBe("None"));
    expect(value("Issues")).toBe("None");

    // An answered question does not count.
    fake.get(A).questions = [
      { id: 1, text: "Unlock the disk?" },
      { id: 2, text: "Trust the key?", answer: { action: "yes" } },
    ];
    for (const socket of fake.openSockets(A)) socket.emit({ type: "QuestionAdded", id: 1 });
    await waitFor(() => expect(value("Pending questions")).toBe("1"));
  });

  it("shows the configuration read-only, follows ConfigChanged and saves it as a profile", async () => {
    const user = userEvent.setup();
    fake.add(A, { config: { product: { id: "Tumbleweed" } } });
    await renderApp([A]);

    await user.click(screen.getByRole("button", { name: "agama.local" }));
    await user.click(screen.getByRole("tab", { name: "Configuration" }));
    const code = await screen.findByText(/"Tumbleweed"/);
    expect(code.textContent).toBe('{\n  "product": {\n    "id": "Tumbleweed"\n  }\n}\n');
    expect(fake.get(A).requests.filter((r) => r === "GET /api/config")).toHaveLength(1);

    // A configuration change on the instance arrives as an event and refreshes the open tab.
    fake.get(A).config = { product: { id: "MicroOS" } };
    for (const socket of fake.openSockets(A)) socket.emit({ type: "ConfigChanged" });
    expect(await screen.findByText(/"MicroOS"/)).toBeInTheDocument();

    // Save as profile asks for the name, suggesting a free one, and a description.
    services.profiles
      .getState()
      .create({ name: "agama.local configuration", format: "json", content: "{}" });
    await user.click(screen.getByRole("button", { name: "Save as profile…" }));
    const dialog = screen.getByRole("dialog", { name: "Save configuration as profile" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("agama.local configuration (2)");
    await waitFor(() => expect(name).toHaveFocus());
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeEnabled();

    // An existing profile is not overwritten: a taken name (in any case) is refused.
    await user.clear(name);
    await user.type(name, "AGAMA.local configuration");
    expect(name).toHaveAccessibleDescription(
      /^A profile named AGAMA\.local configuration already exists\./,
    );
    expect(save).toBeDisabled();
    await user.keyboard("{Enter}");
    expect(services.profiles.getState().profiles).toHaveLength(1);
    await user.clear(name);
    expect(within(dialog).getByText("The name is required.")).toBeInTheDocument();
    expect(save).toBeDisabled();

    await user.type(name, "Lab MicroOS");
    await user.type(
      within(dialog).getByRole("textbox", { name: "Description" }),
      "Saved from the lab machine",
    );
    await user.click(save);
    expect(dialog).not.toBeInTheDocument();
    expect(screen.getByText("Saved as profile Lab MicroOS")).toBeInTheDocument();
    expect(services.profiles.getState().profiles).toMatchObject([
      { name: "agama.local configuration", content: "{}" },
      {
        name: "Lab MicroOS",
        description: "Saved from the lab machine",
        format: "json",
        content: '{\n  "product": {\n    "id": "MicroOS"\n  }\n}\n',
      },
    ]);

    // Cancel saves nothing.
    await user.click(screen.getByRole("button", { name: "Save as profile…" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Save configuration as profile" })).getByRole(
        "button",
        { name: "Cancel" },
      ),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(services.profiles.getState().profiles).toHaveLength(2);
    // The installation progress is in the Status column, not in the drawer.
    expect(screen.queryByRole("tab", { name: "Progress" })).not.toBeInTheDocument();
  });
});
