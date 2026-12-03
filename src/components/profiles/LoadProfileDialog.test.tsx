import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { routes } from "../../router";
import { createServices, type Services } from "../../services";
import { FakeAgama } from "../../test/fakeAgama";

// Monaco cannot run in jsdom: a textarea stands in for the code editor.
vi.mock("./editor/ProfileCodeEditor", () => ({
  ProfileCodeEditor: ({
    value,
    onChange,
    isReadOnly,
  }: {
    value: string;
    onChange?: (value: string) => void;
    isReadOnly?: boolean;
  }) => (
    <textarea
      aria-label="Profile content"
      value={value}
      readOnly={isReadOnly}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

const LAB = "https://agama.local";
const BUSY = "https://agama-2.local";

let services: Services;
let fake: FakeAgama;

async function renderApp(path: string) {
  services = createServices({
    storage: localStorage,
    sessionStorage: null,
    fetch: fake.fetch,
    createSocket: fake.createSocket,
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} services={services} storage={localStorage} />);
  services.credentials.getState().add("Lab", "agama");
  services.instances.getState().add(LAB);
  services.instances.getState().add(BUSY);
  await waitFor(() =>
    expect(Object.values(services.connections.getState().connections).map((c) => c.state)).toEqual([
      "connected",
      "connected",
    ]),
  );
  return router;
}

const next = (dialog: HTMLElement) =>
  userEvent.click(within(dialog).getByRole("button", { name: "Next" }));

beforeEach(() => {
  localStorage.clear();
  fake = new FakeAgama();
  fake.add(LAB);
  fake.add(BUSY, { status: { stage: "installing", tasks: [], progresses: [] } });
});

describe("Load dialog (§7.8.5)", () => {
  it("loads an edited copy into the chosen instances, replacing the configuration", async () => {
    const user = userEvent.setup();
    await renderApp("/profiles");
    services.profiles.getState().create({
      name: "Base",
      format: "json",
      content: '{"product": {"id": "Tumbleweed"}}',
    });
    fake.get(LAB).config = { root: { password: "old" } };

    await user.click(await screen.findByRole("button", { name: "Kebab toggle" }));
    await user.click(screen.getByRole("menuitem", { name: "Load into…" }));
    const dialog = screen.getByRole("dialog", { name: "Load profile" });
    expect(within(dialog).getByRole("combobox", { name: /Profile/ })).toHaveValue(
      services.profiles.getState().profiles[0]?.id,
    );
    // Nothing is pre-selected; the installing instance cannot be chosen.
    const nextButton = within(dialog).getByRole("button", { name: "Next" });
    expect(nextButton).toBeDisabled();
    expect(within(dialog).getByRole("checkbox", { name: /agama-2\.local/ })).toBeDisabled();
    expect(within(dialog).getByText("The installation is running")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: /^agama\.local/ }));
    await next(dialog);

    // Review: read-only until "Edit before loading"; then a copy, saved back on request.
    const editor = await within(dialog).findByRole("textbox", { name: "Profile content" });
    expect(editor).toHaveAttribute("readonly");
    await user.click(within(dialog).getByRole("switch", { name: "Edit before loading" }));
    await user.clear(editor);
    await user.click(editor);
    await user.paste('{"product": {"id": "MicroOS"}}');
    await user.click(
      within(dialog).getByRole("checkbox", { name: "Save changes back to the profile" }),
    );
    await next(dialog);

    expect(
      within(dialog).getByText("The edited copy of Base will be loaded into 1 instances."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Replace" }));
    await user.click(within(dialog).getByRole("button", { name: "Load" }));

    const results = within(dialog).getByRole("list", { name: "Results" });
    expect(await within(results).findByText("Loaded")).toBeInTheDocument();
    expect(fake.get(LAB).config).toEqual({ product: { id: "MicroOS" } });
    expect(fake.get(LAB).requests).toContain("PUT /api/config");
    expect(fake.get(BUSY).requests).not.toContain("PUT /api/config");
    expect(services.profiles.getState().profiles[0]?.content).toBe(
      '{"product": {"id": "MicroOS"}}',
    );
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Load profile" })).not.toBeInTheDocument();
  });

  it("starts from the instances, shows Jsonnet errors and merges as stored", async () => {
    const user = userEvent.setup();
    await renderApp("/instances");
    services.profiles.getState().create({
      name: "Broken",
      format: "jsonnet",
      content: 'error "no disk found"',
    });
    services.profiles.getState().create({
      name: "Base",
      format: "json",
      content: '{"product": {"id": "Tumbleweed"}}',
    });
    fake.get(LAB).config = { root: { password: "kept" } };

    // The row action is disabled while installing.
    const busyRow = screen.getByRole("row", { name: /agama-2\.local/ });
    await user.click(within(busyRow).getByRole("button", { name: "Kebab toggle" }));
    expect(screen.getByRole("menuitem", { name: "Load profile…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");

    // Toolbar "Load profile…" for the selection
    await user.click(screen.getByRole("checkbox", { name: "Select row 0" }));
    await user.click(screen.getByRole("button", { name: "Load profile…" }));
    let dialog = screen.getByRole("dialog", { name: "Load profile" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: /Profile/ }), "Broken");
    expect(within(dialog).getByRole("checkbox", { name: /^agama\.local/ })).toBeChecked();
    await next(dialog);
    await next(dialog);
    await user.click(within(dialog).getByRole("button", { name: "Load" }));
    expect(await within(dialog).findByText("Jsonnet evaluation failed")).toBeInTheDocument();
    expect(within(dialog).getByText(/RUNTIME ERROR: no disk found/)).toBeInTheDocument();
    expect(within(dialog).getByText("Loaded into 0 of 1 instances.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Close" }));

    // Another profile for the same selection; merged as stored.
    await user.click(screen.getByRole("button", { name: "Load profile…" }));
    dialog = screen.getByRole("dialog", { name: "Load profile" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: /Profile/ }), "Base");
    await next(dialog);
    await next(dialog);
    expect(within(dialog).getByRole("radio", { name: "Merge" })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Load" }));
    expect(await within(dialog).findByText("Loaded")).toBeInTheDocument();
    expect(fake.get(LAB).config).toEqual({
      root: { password: "kept" },
      product: { id: "Tumbleweed" },
    });

    // The quick list can be hidden.
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Hide profiles" }));
    expect(screen.queryByRole("list", { name: "Profiles to load" })).not.toBeInTheDocument();
  });

  it("opens when a profile is dropped onto an instance row", async () => {
    const user = userEvent.setup();
    await renderApp("/instances");
    const { id } = services.profiles.getState().create({
      name: "Base",
      format: "json",
      content: "{}",
      description: "The lab setup",
    });
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type) ?? "",
      get types() {
        return [...data.keys()];
      },
      effectAllowed: "",
      dropEffect: "",
    };
    const row = screen.getByRole("row", { name: /^agama\.local/ });
    const busyRow = screen.getByRole("row", { name: /agama-2\.local/ });

    // The description is shown on hover, and hidden when the drag starts.
    const entry = await screen.findByTestId("draggable-profile");
    await user.hover(entry);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("The lab setup");
    expect(entry).toHaveAccessibleDescription("The lab setup");
    fireEvent.dragStart(entry, { dataTransfer });
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    expect(row).toHaveAttribute("data-drop-target", "candidate");
    expect(busyRow).not.toHaveAttribute("data-drop-target");
    fireEvent.dragOver(row, { dataTransfer });
    expect(row).toHaveAttribute("data-drop-target", "active");
    fireEvent.drop(row, { dataTransfer });

    const dialog = screen.getByRole("dialog", { name: "Load profile" });
    expect(within(dialog).getByRole("combobox", { name: /Profile/ })).toHaveValue(id);
    expect(within(dialog).getByRole("checkbox", { name: /^agama\.local/ })).toBeChecked();
    expect(row).not.toHaveAttribute("data-drop-target");
  });
});
