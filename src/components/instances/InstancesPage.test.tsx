import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import type { ProbeResult } from "../../api/probe";
import type { ConnectionState, Instance } from "../../model/instance";
import { routes } from "../../router";
import { createServices, type Services } from "../../services";

/** Probe results per address; unknown addresses are unreachable. */
let results: Record<string, ConnectionState>;
let services: Services;

function renderPage() {
  services = createServices({
    storage: null,
    probe: (instance: Instance) =>
      Promise.resolve<ProbeResult>({
        state: results[instance.activeAddress] ?? "unreachableOrUntrusted",
      }),
  });
  const router = createMemoryRouter(routes, { initialEntries: ["/instances"] });
  render(<App router={router} services={services} storage={localStorage} />);
}

beforeEach(() => {
  localStorage.clear();
  results = {};
});
afterEach(() => vi.restoreAllMocks());

describe("Instances page", () => {
  it("shows the CORS note with this origin when empty (§7.1.2)", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "No instances yet" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Boot parameter" })).toHaveValue(
      `inst.cors=${window.location.origin}`,
    );
  });

  it("adds a reachable instance: suggestion, validation, connection, summary (§7.1.1)", async () => {
    const user = userEvent.setup();
    results["https://agama.local"] = "needsLogin";
    renderPage();
    await user.click(screen.getByRole("button", { name: "Add instance" }));
    const wizard = screen.getByRole("dialog", { name: "Add instance" });
    const field = within(wizard).getByRole("textbox", { name: "Address" });
    expect(field).toHaveValue("https://agama.local");

    await user.clear(field);
    await user.type(field, "ftp://x{Enter}");
    expect(within(wizard).getByText("Only https:// addresses are supported.")).toBeInTheDocument();
    expect(services.instances.getState().instances).toHaveLength(0);

    await user.clear(field);
    await user.type(field, "agama.local{Enter}");
    // The probe succeeds, so the connection step advances to the login step by itself.
    const later = await within(wizard).findByRole("button", { name: "Log in later" });
    expect(within(wizard).getByLabelText(/Root password/)).toHaveAttribute("type", "password");
    await user.click(later);
    expect(await within(wizard).findByRole("button", { name: "Finish" })).toBeInTheDocument();
    expect(within(wizard).getByText("Login required")).toBeInTheDocument();
    expect(services.instances.getState().instances.map((i) => i.addedUrl)).toEqual([
      "https://agama.local",
    ]);

    await user.click(within(wizard).getByRole("button", { name: "Finish" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const row = screen.getByRole("row", { name: "agama.local" });
    expect(within(row).getByText("Login required")).toBeInTheDocument();
  });

  it("guides through the certificate flow and advances on Retry (§7.2.2)", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    renderPage();
    await user.click(screen.getByRole("button", { name: "Add instance" }));
    const wizard = screen.getByRole("dialog", { name: "Add instance" });
    await user.click(within(wizard).getByRole("button", { name: "Next" }));

    expect(
      await within(wizard).findByText("Certificate not trusted or offline"),
    ).toBeInTheDocument();
    expect(within(wizard).getByRole("button", { name: "Next" })).toBeDisabled();
    await user.click(
      within(wizard).getByRole("button", { name: "Open to accept the certificate" }),
    );
    expect(open).toHaveBeenCalledWith("https://agama.local/api/ping", "_blank", "noopener");

    results["https://agama.local"] = "needsLogin";
    await user.click(within(wizard).getByRole("button", { name: "Retry" }));
    expect(await within(wizard).findByRole("button", { name: "Log in later" })).toBeInTheDocument();
  });

  it("shows the boot parameter for corsNotEnabled, and keeps the instance when closed early", async () => {
    const user = userEvent.setup();
    results["https://agama.local"] = "corsNotEnabled";
    renderPage();
    await user.click(screen.getByRole("button", { name: "Add instance" }));
    const wizard = screen.getByRole("dialog", { name: "Add instance" });
    await user.click(within(wizard).getByRole("button", { name: "Next" }));
    expect(
      await within(wizard).findByText(/Instance reachable but does not allow access/),
    ).toBeInTheDocument();
    expect(within(wizard).getByRole("textbox", { name: "Boot parameter" })).toHaveValue(
      `inst.cors=${window.location.origin}`,
    );
    await user.click(within(wizard).getByRole("button", { name: "Close" }));

    const row = screen.getByRole("row", { name: "agama.local" });
    expect(within(row).getByText("Access from this dashboard not allowed")).toBeInTheDocument();
  });

  it("renames, edits the address and removes instances (§7.1.5)", async () => {
    const user = userEvent.setup();
    results["https://agama.local"] = "needsLogin";
    renderPage();
    services.instances.getState().add("https://agama.local");
    services.instances.getState().add("https://agama-2.local");

    const row = await screen.findByRole("row", { name: "agama.local" });
    await user.click(within(row).getByRole("button", { name: "Kebab toggle" }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "lab-1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const renamed = screen.getByRole("row", { name: "lab-1" });

    await user.click(within(renamed).getByRole("button", { name: "Kebab toggle" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit address" }));
    const field = screen.getByRole("textbox", { name: "Address" });
    await user.clear(field);
    await user.type(field, "agama-2.local{Enter}");
    expect(screen.getByText("https://agama-2.local is already registered.")).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, "10.0.0.5{Enter}");
    expect(
      within(screen.getByRole("row", { name: "lab-1" })).getByText("10.0.0.5"),
    ).toBeInTheDocument();

    await user.click(within(screen.getByRole("row", { name: "lab-1" })).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const confirm = screen.getByRole("dialog", { name: /Remove instance\?/ });
    await user.click(within(confirm).getByRole("button", { name: "Remove" }));
    expect(services.instances.getState().instances.map((i) => i.addedUrl)).toEqual([
      "https://agama-2.local",
    ]);
    expect(await screen.findByText("Removed lab-1")).toBeInTheDocument();
  });
});
