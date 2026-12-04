import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { routes } from "../../router";
import { createServices, type Services } from "../../services";
import { FakeAgama } from "../../test/fakeAgama";

const A = "https://agama.local";
const B = "https://agama-2.local";
const C = "https://agama-3.local";

const SYSTEM = {
  products: [{ id: "Tumbleweed", name: "openSUSE Tumbleweed" }],
  storage: {
    devices: [
      {
        sid: 1,
        name: "/dev/vda",
        class: "drive",
        block: { size: 2 ** 30 },
        partitions: [{ sid: 2 }],
      },
    ],
  },
};
const PROPOSAL = {
  storage: {
    actions: [
      { device: 2, delete: true, text: "Delete partition /dev/vda1" },
      { device: 2, resize: true, text: "Shrink partition /dev/vda2" },
    ],
  },
};
const finished = { stage: "finished", tasks: [], progresses: [] };

let services: Services;
let fake: FakeAgama;

async function renderApp(origins: string[], settings: { confirmBulkActions?: boolean } = {}) {
  services = createServices({
    discovery: null,
    storage: null,
    sessionStorage: null,
    fetch: fake.fetch,
    createSocket: fake.createSocket,
  });
  services.settings.getState().update(settings);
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

const row = (name: RegExp) => screen.getByRole("row", { name });

beforeEach(() => {
  localStorage.clear();
  fake = new FakeAgama();
});

describe("Install (§7.7.1)", () => {
  it("installs on the ready instances after typing their number, skipping the others", async () => {
    const user = userEvent.setup();
    fake.add(A, { system: SYSTEM, config: { product: { id: "Tumbleweed" } }, proposal: PROPOSAL });
    fake.add(B, { system: SYSTEM, config: {} });
    fake.add(C, { issues: [{ scope: "users", class: "noAuth", description: "No root password" }] });
    await renderApp([A, B, C]);

    await user.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    await user.click(screen.getByRole("button", { name: "Install…" }));
    const dialog = screen.getByRole("dialog", { name: /Install on 2 instances\?/ });

    const first = within(dialog).getByRole("region", { name: /^agama\.local/ });
    expect(await within(first).findByText("openSUSE Tumbleweed")).toBeInTheDocument();
    expect(
      within(first).getByText("All data on the following devices may be lost: /dev/vda (1 GiB)"),
    ).toBeInTheDocument();
    expect(within(first).getByText("Delete partition /dev/vda1")).toBeInTheDocument();
    expect(within(first).getByText("Shrink partition /dev/vda2")).toBeInTheDocument();
    const second = within(dialog).getByRole("region", { name: /agama-2\.local/ });
    expect(await within(second).findByText("No storage changes planned")).toBeInTheDocument();
    expect(
      within(within(dialog).getByRole("list", { name: "Skipped" })).getByText(
        /agama-3\.local.*: The configuration has 1 issues/,
      ),
    ).toBeInTheDocument();

    const install = within(dialog).getByRole("button", { name: "Install" });
    expect(install).toBeDisabled();
    await user.type(within(dialog).getByRole("textbox", { name: /Type 2 to confirm/ }), "2");
    await user.click(install);

    expect(await screen.findByText("Installation started on 2 instances")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /Install/ })).not.toBeInTheDocument();
    expect(fake.get(A).actions).toEqual([{ install: null }]);
    expect(fake.get(B).actions).toEqual([{ install: null }]);
    expect(fake.get(C).actions).toEqual([]);
  });

  it("opens the confirmation from the Ready to install badge", async () => {
    const user = userEvent.setup();
    fake.add(A, { system: SYSTEM, config: { product: { id: "Tumbleweed" } } });
    fake.add(B, { system: SYSTEM });
    await renderApp([A, B]);

    const badge = within(row(/agama\.local/)).getByRole("button", { name: "Ready to install" });
    await user.hover(badge);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Install…");
    await user.click(badge);
    const dialog = screen.getByRole("dialog", { name: /Install agama\.local\?/ });
    expect(await within(dialog).findByText("openSUSE Tumbleweed")).toBeInTheDocument();
    // Only this instance, not the others that are ready too.
    expect(
      within(dialog).queryByRole("region", { name: /agama-2\.local/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps the dialog open with the error when the instance rejects the request", async () => {
    const user = userEvent.setup();
    fake.add(A, {
      actionError: { status: 422, title: "Action rejected", detail: "The installer is busy" },
    });
    await renderApp([A]);

    await user.click(within(row(/agama\.local/)).getByRole("button", { name: "Kebab toggle" }));
    await user.click(screen.getByRole("menuitem", { name: "Install…" }));
    const dialog = screen.getByRole("dialog", { name: /Install agama\.local\?/ });
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Install" }));
    expect(
      await within(dialog).findByText("The installation could not be started"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Action rejected: The installer is busy")).toBeInTheDocument();
    // The footer's Cancel becomes Close (the modal's × is also named Close).
    expect(within(dialog).getAllByRole("button", { name: "Close" })).toHaveLength(2);
  });
});

describe("Finish actions (§7.7.2)", () => {
  it("reboots one instance after confirmation", async () => {
    const user = userEvent.setup();
    fake.add(A, { status: structuredClone(finished) });
    await renderApp([A]);
    expect(screen.getByRole("status", { name: "Summary" })).toHaveTextContent("1 installed");

    await user.click(within(row(/agama\.local/)).getByRole("button", { name: "Kebab toggle" }));
    expect(screen.getByRole("menuitem", { name: "Install…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(screen.getByRole("menuitem", { name: "Reboot…" }));
    const dialog = screen.getByRole("dialog", { name: /Reboot agama\.local\?/ });
    await user.click(within(dialog).getByRole("button", { name: "Reboot" }));
    expect(await screen.findByText("Reboot sent to 1 instances")).toBeInTheDocument();
    expect(fake.get(A).actions).toEqual([{ finish: "reboot" }]);
  });

  it("offers the finish actions from the Installed badge", async () => {
    const user = userEvent.setup();
    fake.add(A, { status: structuredClone(finished) });
    await renderApp([A]);

    const link = within(row(/agama\.local/)).getByRole("button", { name: "Installed" });
    expect(link).toHaveAttribute("aria-haspopup", "menu");
    await user.click(link);
    // The menu opens in a popper, asynchronously.
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Reboot…",
      "Power off…",
      "Halt…",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Power off…" }));
    const dialog = await screen.findByRole("dialog", { name: /Power off agama\.local\?/ });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    await user.click(within(dialog).getByRole("button", { name: "Power off" }));
    expect(await screen.findByText("Power off sent to 1 instances")).toBeInTheDocument();
    expect(fake.get(A).actions).toEqual([{ finish: "poweroff" }]);
  });

  it("powers off a selection without asking when bulk confirmation is off", async () => {
    const user = userEvent.setup();
    fake.add(A, { status: structuredClone(finished) });
    fake.add(B, { status: structuredClone(finished) });
    fake.add(C);
    await renderApp([A, B, C], { confirmBulkActions: false });

    await user.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Power off…" }));
    expect(await screen.findByText("Power off sent to 2 instances")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fake.get(A).actions).toEqual([{ finish: "poweroff" }]);
    expect(fake.get(B).actions).toEqual([{ finish: "poweroff" }]);
    expect(fake.get(C).actions).toEqual([]);
  });

  it("offers the logs of a failed installation", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn((_blob: Blob) => "blob:logs");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fake.add(A, { status: { stage: "failed", tasks: [], progresses: [] } });
    await renderApp([A]);

    expect(screen.getByRole("status", { name: "Summary" })).toHaveTextContent("1 failed");
    await user.click(screen.getByRole("button", { name: "Download logs" }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe(
      "agama-logs-agama.local.tar.gz",
    );
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});
