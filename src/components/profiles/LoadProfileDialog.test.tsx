import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { routes } from "../../router";
import { createServices, type Services } from "../../services";
import { FakeAgama } from "../../test/fakeAgama";
import { PROFILE_DRAG_TYPE } from "../instances/ProfilesQuickList";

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
    discovery: null,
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

    // "Load profile…" in the row menu: the instance is pre-selected.
    const labRow = screen.getByRole("row", { name: /^agama\.local/ });
    const loadFromRow = async () => {
      await user.click(within(labRow).getByRole("button", { name: "Kebab toggle" }));
      await user.click(screen.getByRole("menuitem", { name: "Load profile…" }));
    };
    await loadFromRow();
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

    // Another profile for the same instance; merged as stored.
    await loadFromRow();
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

  it("offers Merge, Replace and Edit when a profile is dropped onto a row (§7.8.5)", async () => {
    const user = userEvent.setup();
    await renderApp("/instances");
    const { id } = services.profiles.getState().create({
      name: "Base",
      format: "json",
      content: '{"product": {"id": "Tumbleweed"}}',
      description: "The lab setup",
    });
    fake.get(LAB).config = { root: { password: "old" } };
    const row = screen.getByRole("row", { name: /^agama\.local/ });
    const busyRow = screen.getByRole("row", { name: /agama-2\.local/ });

    // The description is shown on hover, and hidden when the drag starts.
    const entry = await screen.findByTestId("draggable-profile");
    await user.hover(entry);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("The lab setup");
    expect(entry).toHaveAccessibleDescription("The lab setup");
    const dataTransfer = dragData();
    fireEvent.dragStart(entry, { dataTransfer });
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());
    expect(row).toHaveAttribute("data-drop-target", "candidate");
    expect(busyRow).not.toHaveAttribute("data-drop-target");
    fireEvent.dragOver(row, { dataTransfer });
    expect(row).toHaveAttribute("data-drop-target", "active");
    fireEvent.drop(row, { dataTransfer, clientX: 300, clientY: 200 });
    expect(row).not.toHaveAttribute("data-drop-target");

    // Not selected: a menu instead of the dialog. Escape closes it without loading.
    let menu = await screen.findByRole("menu", { name: "Load Base into agama.local" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([
      "MergeMerges it into the current configuration",
      "ReplaceReplaces the whole configuration",
      "Edit before loading…",
    ]);
    expect(screen.queryByRole("dialog", { name: "Load profile" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(menu).not.toBeInTheDocument());
    expect(fake.get(LAB).requests).not.toContain("PUT /api/config");

    // Replace loads at once; a toast reports it.
    dropOn(row, id);
    menu = await screen.findByRole("menu", { name: "Load Base into agama.local" });
    await user.click(within(menu).getByRole("menuitem", { name: /^Replace/ }));
    expect(await screen.findByText("Loaded Base into agama.local")).toBeInTheDocument();
    expect(fake.get(LAB).config).toEqual({ product: { id: "Tumbleweed" } });
    expect(fake.get(LAB).requests).toContain("PUT /api/config");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Load profile" })).not.toBeInTheDocument();

    // Edit before loading: the dialog at the review step, editing a copy.
    dropOn(row, id);
    menu = await screen.findByRole("menu", { name: "Load Base into agama.local" });
    await user.click(within(menu).getByRole("menuitem", { name: "Edit before loading…" }));
    const dialog = screen.getByRole("dialog", { name: "Load profile" });
    expect(within(dialog).getByRole("switch", { name: "Edit before loading" })).toBeChecked();
    expect(
      await within(dialog).findByRole("textbox", { name: "Profile content" }),
    ).not.toHaveAttribute("readonly");
    await user.click(within(dialog).getByRole("button", { name: "Back" }));
    expect(within(dialog).getByRole("combobox", { name: /Profile/ })).toHaveValue(id);
    expect(within(dialog).getByRole("checkbox", { name: /^agama\.local/ })).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  });

  it("opens the Load dialog for the selection when dropped onto a selected row", async () => {
    const user = userEvent.setup();
    await renderApp("/instances");
    const { id } = services.profiles.getState().create({
      name: "Base",
      format: "json",
      content: "{}",
    });
    const row = screen.getByRole("row", { name: /^agama\.local/ });
    await user.click(within(row).getByRole("checkbox"));
    dropOn(row, id);

    const dialog = screen.getByRole("dialog", { name: "Load profile" });
    expect(within(dialog).getByRole("combobox", { name: /Profile/ })).toHaveValue(id);
    expect(within(dialog).getByRole("checkbox", { name: /^agama\.local/ })).toBeChecked();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  describe("a file dropped from the desktop", () => {
    const labFile = () =>
      new File(['{"product": {"id": "Tumbleweed"}}'], "lab.json", { type: "application/json" });

    it("is loaded without being stored in the library", async () => {
      const user = userEvent.setup();
      await renderApp("/instances");
      fake.get(LAB).config = { root: { password: "kept" } };
      const row = screen.getByRole("row", { name: /^agama\.local/ });
      const busyRow = screen.getByRole("row", { name: /agama-2\.local/ });

      // Files over the page: the rows that can take them are highlighted.
      const dataTransfer = dragData(undefined, [labFile()]);
      fireEvent.dragEnter(document.body, { dataTransfer });
      expect(row).toHaveAttribute("data-drop-target", "candidate");
      expect(busyRow).not.toHaveAttribute("data-drop-target");
      fireEvent.dragOver(row, { dataTransfer });
      expect(row).toHaveAttribute("data-drop-target", "active");
      fireEvent.drop(row, { dataTransfer, clientX: 300, clientY: 200 });
      expect(row).not.toHaveAttribute("data-drop-target");

      // The same menu as for a profile; Merge loads it at once.
      const menu = await screen.findByRole("menu", { name: "Load lab.json into agama.local" });
      await user.click(within(menu).getByRole("menuitem", { name: /^Merge/ }));
      expect(await screen.findByText("Loaded lab.json into agama.local")).toBeInTheDocument();
      expect(fake.get(LAB).config).toEqual({
        root: { password: "kept" },
        product: { id: "Tumbleweed" },
      });
      expect(services.profiles.getState().profiles).toEqual([]);
    });

    it("can be edited before loading, but not saved back", async () => {
      const user = userEvent.setup();
      await renderApp("/instances");
      services.profiles.getState().create({ name: "Base", format: "json", content: "{}" });
      dropFilesOn(screen.getByRole("row", { name: /^agama\.local/ }), [labFile()]);
      const menu = await screen.findByRole("menu", { name: "Load lab.json into agama.local" });
      await user.click(within(menu).getByRole("menuitem", { name: "Edit before loading…" }));

      const dialog = screen.getByRole("dialog", { name: "Load profile" });
      expect(await within(dialog).findByRole("textbox", { name: "Profile content" })).toHaveValue(
        '{"product": {"id": "Tumbleweed"}}',
      );
      expect(within(dialog).getByText(/The file stays unchanged/)).toBeInTheDocument();
      expect(within(dialog).queryByRole("checkbox", { name: /Save changes back/ })).toBeNull();
      await user.click(within(dialog).getByRole("button", { name: "Back" }));
      const select = within(dialog).getByRole("combobox", { name: /Profile/ });
      expect(
        within(select)
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["Choose a profile", "lab.json (dropped file)", "Base"]);
      expect(select).toHaveDisplayValue("lab.json (dropped file)");
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(services.profiles.getState().profiles.map((p) => p.name)).toEqual(["Base"]);
    });

    it("opens the Load dialog for the selection when dropped onto a selected row", async () => {
      const user = userEvent.setup();
      await renderApp("/instances");
      const row = screen.getByRole("row", { name: /^agama\.local/ });
      await user.click(within(row).getByRole("checkbox"));
      dropFilesOn(row, [labFile()]);

      const dialog = await screen.findByRole("dialog", { name: "Load profile" });
      expect(within(dialog).getByRole("combobox", { name: /Profile/ })).toHaveDisplayValue(
        "lab.json (dropped file)",
      );
      expect(within(dialog).getByRole("checkbox", { name: /^agama\.local/ })).toBeChecked();
    });

    it("is refused elsewhere on the page, so that the browser does not open it", async () => {
      await renderApp("/instances");
      const dataTransfer = dragData(undefined, [labFile()]);
      const heading = screen.getByRole("heading", { level: 1 });
      // fireEvent returns false when the default action was prevented.
      expect(fireEvent.dragOver(heading, { dataTransfer })).toBe(false);
      expect(dataTransfer.dropEffect).toBe("none");
      expect(fireEvent.drop(heading, { dataTransfer })).toBe(false);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      // A profile dragged from the list is not affected.
      expect(fireEvent.dragOver(heading, { dataTransfer: dragData("p1") })).toBe(true);
    });

    it.each([
      ["two files", () => [labFile(), labFile()], "Drop one file at a time", undefined],
      [
        "a profile bundle",
        () => [new File([JSON.stringify({ version: 1, profiles: [] })], "bundle.json")],
        "Cannot load bundle.json",
        "This is a bundle of profiles. Import it on the Profiles page.",
      ],
      [
        "an AutoYaST profile",
        () => [new File(["<?xml version='1.0'?><profile/>"], "autoinst.xml")],
        "Cannot load autoinst.xml",
        /AutoYaST profiles are not supported/,
      ],
    ])("refuses %s", async (_name, files, title, detail) => {
      await renderApp("/instances");
      dropFilesOn(screen.getByRole("row", { name: /^agama\.local/ }), files());
      expect(await screen.findByText(title)).toBeInTheDocument();
      if (detail) expect(screen.getByText(detail)).toBeInTheDocument();
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});

/** A DataTransfer stand-in: jsdom has none. Files as dragged from the desktop. */
function dragData(profileId?: string, files: File[] = []) {
  const data = new Map<string, string>();
  const transfer = {
    files,
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    get types() {
      return [...data.keys(), ...(files.length > 0 ? ["Files"] : [])];
    },
    effectAllowed: "",
    dropEffect: "",
  };
  if (profileId) transfer.setData(PROFILE_DRAG_TYPE, profileId);
  return transfer;
}

/** Drops the profile onto the row, as a finished drag from the quick list. */
function dropOn(row: HTMLElement, profileId: string) {
  const dataTransfer = dragData(profileId);
  fireEvent.dragOver(row, { dataTransfer });
  fireEvent.drop(row, { dataTransfer, clientX: 300, clientY: 200 });
}

/** Drops files onto the row, as dragged from the desktop. */
function dropFilesOn(row: HTMLElement, files: File[]) {
  const dataTransfer = dragData(undefined, files);
  fireEvent.dragOver(row, { dataTransfer });
  fireEvent.drop(row, { dataTransfer, clientX: 300, clientY: 200 });
}
