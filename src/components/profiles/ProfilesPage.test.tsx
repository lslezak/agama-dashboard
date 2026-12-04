import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { createBundle, type Profile } from "../../model/profile";
import { routes } from "../../router";
import { createServices, type Services } from "../../services";
import { FakeAgama } from "../../test/fakeAgama";

// Monaco cannot run in jsdom: a textarea stands in for the code editor.
vi.mock("./editor/ProfileCodeEditor", () => ({
  ProfileCodeEditor: ({
    value,
    onChange,
    onMarkers,
  }: {
    value: string;
    onChange?: (value: string) => void;
    onMarkers?: (markers: unknown[]) => void;
  }) => (
    <>
      <textarea
        aria-label="Profile content"
        value={value}
        onChange={(event) => onChange?.(event.target.value)}
      />
      <button
        type="button"
        onClick={() =>
          onMarkers?.([
            { severity: "error", line: 2, column: 1, message: "Property x is not allowed." },
          ])
        }
      >
        mark
      </button>
    </>
  ),
}));

let services: Services;
let downloads: { name: string; text: string }[];

function renderApp(path = "/profiles", fake = new FakeAgama()) {
  services = createServices({
    discovery: null,
    storage: localStorage,
    sessionStorage: null,
    fetch: fake.fetch,
    createSocket: fake.createSocket,
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} services={services} storage={localStorage} />);
  return router;
}

const file = (name: string, text: string) => new File([text], name);
const textOf = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
  });

beforeEach(() => {
  localStorage.clear();
  downloads = [];
  // Records downloads (§7.8.2) instead of navigating.
  const blobs = new Map<string, Blob>();
  let n = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const url = `blob:${++n}`;
    blobs.set(url, blob as Blob);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const blob = blobs.get(this.href);
    if (blob) void textOf(blob).then((text) => downloads.push({ name: this.download, text }));
  });
});
afterEach(() => vi.restoreAllMocks());

describe("Profiles page (§7.8.1, §7.8.2)", () => {
  it("uploads files, rejects AutoYaST, exports, searches and deletes", async () => {
    // `accept` is only a hint in browsers (and drag & drop ignores it).
    const user = userEvent.setup({ applyAccept: false });
    renderApp();
    expect(screen.getByRole("heading", { name: "No profiles yet" })).toBeInTheDocument();

    await user.upload(screen.getByLabelText("Upload"), [
      file("lab.jsonnet", "{ product: { id: 'Tumbleweed' } }"),
      file("base.json", '{"product": {"id": "Leap"}}'),
      file("autoinst.xml", "<?xml version='1.0'?><profile/>"),
    ]);
    expect(await screen.findByText("Uploaded 2 profiles")).toBeInTheDocument();
    expect(screen.getByText(/AutoYaST profiles are not supported/)).toBeInTheDocument();
    const table = screen.getByRole("grid", { name: "Profiles" });
    expect(
      within(table)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["base.json", "lab.jsonnet"]);
    expect(within(table).getByText("Jsonnet")).toBeInTheDocument();
    expect(services.profiles.getState().profiles[0]?.source).toEqual({ fileName: "lab.jsonnet" });

    // A second upload of the same name gets a suffix.
    await user.upload(screen.getByLabelText("Upload"), [file("base.json", "{}")]);
    expect(await within(table).findByRole("link", { name: "base.json (2)" })).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Search by name" }), "LAB");
    expect(
      within(table)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["lab.jsonnet"]);
    expect(screen.getByRole("status", { name: "Filter results" })).toHaveTextContent(
      "Displaying 1 of 3 profiles",
    );
    await user.clear(screen.getByRole("textbox", { name: "Search by name" }));
    expect(screen.queryByRole("status", { name: "Filter results" })).not.toBeInTheDocument();

    // Sorting by name, descending
    await user.click(within(table).getByRole("button", { name: "Name" }));
    expect(
      within(table)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["lab.jsonnet", "base.json (2)", "base.json"]);

    // Single export: the raw content; the name already ends with the extension of its format
    const lab = within(table).getByRole("row", { name: /lab/ });
    await user.click(within(lab).getByRole("button", { name: "Kebab toggle" }));
    await user.click(screen.getByRole("menuitem", { name: "Export" }));
    await waitFor(() =>
      expect(downloads).toEqual([
        { name: "lab.jsonnet", text: "{ product: { id: 'Tumbleweed' } }" },
      ]),
    );

    await user.click(within(lab).getByRole("button", { name: "Kebab toggle" }));
    await user.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(within(table).getByRole("link", { name: "lab.jsonnet (copy)" })).toBeInTheDocument();

    // Bulk delete with confirmation
    await user.click(within(table).getByRole("checkbox", { name: /Select all/ }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog", { name: /Delete 4 profiles\?/ });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("heading", { name: "No profiles yet" })).toBeInTheDocument();
  });

  it("sorts by every column, the size by bytes; an upload keeps the file's date", async () => {
    const user = userEvent.setup();
    renderApp();
    const { create } = services.profiles.getState();
    // As text, "1.5 KiB" < "20 B" < "900 B"; in bytes, 20 < 900 < 1536.
    create({ name: "a-large", format: "json", content: "x".repeat(1536), description: "zeta" });
    create({ name: "b-small", format: "json", content: "x".repeat(20), description: "Alpha" });
    create({ name: "c-medium", format: "jsonnet", content: "x".repeat(900) });
    const table = await screen.findByRole("grid", { name: "Profiles" });
    // jsdom's localStorage holds 5,000,000 characters.
    await waitFor(() =>
      expect(screen.getByTestId("profiles-storage")).toHaveTextContent(
        /^Used 2.4 KiB \(1%\), free 4\.\d MiB$/,
      ),
    );
    const names = () =>
      within(table)
        .getAllByRole("link")
        .map((l) => l.textContent);
    const sortBy = (column: string) =>
      user.click(within(table).getByRole("button", { name: column }));

    expect(names()).toEqual(["a-large", "b-small", "c-medium"]);
    await sortBy("Size");
    expect(names()).toEqual(["b-small", "c-medium", "a-large"]);
    await sortBy("Size");
    expect(names()).toEqual(["a-large", "c-medium", "b-small"]);
    await sortBy("Format");
    expect(names()).toEqual(["a-large", "b-small", "c-medium"]);
    await sortBy("Description");
    expect(names()).toEqual(["c-medium", "b-small", "a-large"]);

    const modified = Date.UTC(2025, 0, 2, 3, 4, 5);
    await user.upload(screen.getByLabelText("Upload"), [
      new File(["{}"], "old.json", { lastModified: modified }),
    ]);
    expect(await within(table).findByRole("link", { name: "old.json" })).toBeInTheDocument();
    await sortBy("Last modified");
    expect(names()[0]).toBe("old.json");
    expect(
      within(within(table).getByRole("row", { name: /old\.json/ })).getByText(
        new Date(modified).toLocaleString(),
      ),
    ).toBeInTheDocument();
  });

  it("exports the library and imports it back, asking per conflict", async () => {
    const user = userEvent.setup();
    renderApp();
    services.profiles.getState().create({ name: "Base", format: "json", content: "{}" });
    services.profiles.getState().create({ name: "Lab", format: "json", content: "{}" });
    await user.click(await screen.findByRole("button", { name: "Export all" }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const exported = downloads[0];
    expect(exported?.name).toBe("agama-dashboard-profiles.json");
    const bundle = JSON.parse(exported?.text ?? "") as { profiles: Profile[] };
    expect(bundle.profiles.map((p) => p.name)).toEqual(["Base", "Lab"]);

    services.profiles.getState().update(services.profiles.getState().profiles[0]?.id ?? "", {
      content: "changed",
    });
    const incoming = createBundle([
      ...bundle.profiles,
      { ...(bundle.profiles[0] as Profile), name: "Fresh" },
    ]);
    await user.upload(screen.getByLabelText("Import bundle"), [
      file("bundle.json", JSON.stringify(incoming)),
    ]);
    const dialog = await screen.findByRole("dialog", { name: "Import profiles" });
    expect(within(dialog).getByText(/contains 3 profiles/)).toBeInTheDocument();
    const base = within(dialog).getByRole("row", { name: /Base/ });
    await user.click(within(base).getByRole("button", { name: "Replace" }));
    const labRow = within(dialog).getByRole("row", { name: /Lab/ });
    await user.click(within(labRow).getByRole("button", { name: "Skip" }));
    await user.click(within(dialog).getByRole("button", { name: "Import" }));

    expect(await screen.findByText("Imported 2 profiles")).toBeInTheDocument();
    expect(services.profiles.getState().profiles.map((p) => [p.name, p.content])).toEqual([
      ["Base", "{}"],
      ["Lab", "{}"],
      ["Fresh", "{}"],
    ]);

    // An invalid bundle is reported.
    await user.upload(screen.getByLabelText("Import bundle"), [file("x.json", "[1]")]);
    expect(await screen.findByText("Cannot import x.json")).toBeInTheDocument();
  });

  it("creates a profile from an example and from an instance's configuration", async () => {
    const user = userEvent.setup();
    const fake = new FakeAgama();
    fake.add("https://agama.local");
    const router = renderApp("/profiles", fake);
    services.credentials.getState().add("Lab", "agama");
    services.instances.getState().add("https://agama.local");
    await waitFor(() =>
      expect(
        services.connections.getState().connections[
          services.instances.getState().instances[0]?.id ?? ""
        ]?.state,
      ).toBe("connected"),
    );

    await user.click(screen.getByRole("button", { name: "New profile" }));
    let dialog = screen.getByRole("dialog", { name: "New profile" });
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(within(dialog).getByText("The name is required.")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: /Name/ }), "Example");
    await user.click(within(dialog).getByRole("radio", { name: /Jsonnet example/ }));
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/profiles\/.+/));
    const example = services.profiles.getState().profiles[0];
    expect(example).toMatchObject({ name: "Example", format: "jsonnet" });
    expect(example?.content).toContain("import 'hw.libsonnet'");

    await router.navigate("/profiles");
    await user.click(await screen.findByRole("button", { name: "New profile" }));
    dialog = screen.getByRole("dialog", { name: "New profile" });
    await user.type(within(dialog).getByRole("textbox", { name: /Name/ }), "example");
    await user.tab();
    expect(within(dialog).getByText("A profile named example already exists.")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: /Name/ }), " clone");
    await user.click(within(dialog).getByRole("radio", { name: /Configuration of an instance/ }));
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(services.profiles.getState().profiles).toHaveLength(2));
    expect(services.profiles.getState().profiles[1]).toMatchObject({
      name: "example clone",
      format: "json",
      content: "{}\n",
    });
  });
});

describe("Profile editor (§7.8.3)", () => {
  it("edits, formats, saves, reverts and guards unsaved changes", async () => {
    const user = userEvent.setup();
    const router = renderApp("/profiles");
    const { id } = services.profiles.getState().create({
      name: "Base",
      format: "json",
      content: '{"product":{"id":"Leap"}}',
    });
    services.profiles.getState().create({ name: "Other", format: "json", content: "{}" });
    await router.navigate(`/profiles/${id}`);

    const content = await screen.findByRole("textbox", { name: "Profile content" });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Format" }));
    expect(content).toHaveValue('{\n  "product": {\n    "id": "Leap"\n  }\n}\n');
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    const name = screen.getByRole("textbox", { name: /Name/ });
    await user.clear(name);
    await user.type(name, "other");
    expect(screen.getByText("A profile named other already exists.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(name, " lab");
    await user.type(screen.getByRole("textbox", { name: "Description" }), "For the lab");
    await user.keyboard("{Control>}s{/Control}");
    expect(services.profiles.getState().profiles[0]).toMatchObject({
      name: "other lab",
      description: "For the lab",
      content: '{\n  "product": {\n    "id": "Leap"\n  }\n}\n',
    });
    expect(screen.getByText("Saved other lab")).toBeInTheDocument();

    // Invalid JSON cannot be formatted.
    await user.clear(content);
    await user.type(content, "{{");
    await user.click(screen.getByRole("button", { name: "Format" }));
    expect(screen.getByText("Cannot format: the content is not valid JSON")).toBeInTheDocument();

    // Editor markers are listed.
    await user.click(screen.getByRole("button", { name: "mark" }));
    expect(
      within(screen.getByRole("list", { name: "Problems" })).getByText(
        "Property x is not allowed.",
      ),
    ).toBeInTheDocument();

    // Leaving with unsaved changes asks first.
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    await user.click(within(breadcrumb).getByRole("link", { name: "Profiles" }));
    const guard = screen.getByRole("dialog", { name: /Leave without saving\?/ });
    await user.click(within(guard).getByRole("button", { name: "Stay" }));
    expect(router.state.location.pathname).toBe(`/profiles/${id}`);
    await user.click(screen.getByRole("button", { name: "Revert" }));
    expect(content).toHaveValue('{\n  "product": {\n    "id": "Leap"\n  }\n}\n');
    await user.click(within(breadcrumb).getByRole("link", { name: "Profiles" }));
    expect(router.state.location.pathname).toBe("/profiles");

    await router.navigate("/profiles/missing");
    expect(await screen.findByRole("heading", { name: "Profile not found" })).toBeInTheDocument();
  });

  it("validates on a connected instance", async () => {
    const user = userEvent.setup();
    const fake = new FakeAgama();
    fake.add("https://agama.local");
    const router = renderApp("/profiles", fake);
    const { id } = services.profiles.getState().create({
      name: "Base",
      format: "json",
      content: "{",
    });
    await router.navigate(`/profiles/${id}`);
    await user.click(await screen.findByRole("button", { name: "Validate on instance…" }));
    let dialog = screen.getByRole("dialog", { name: "Validate on instance" });
    expect(within(dialog).getByText(/No instance is connected/)).toBeInTheDocument();
    await user.click(within(dialog).getAllByRole("button", { name: "Close" })[0] as HTMLElement);

    services.credentials.getState().add("Lab", "agama");
    services.instances.getState().add("https://agama.local");
    await waitFor(() =>
      expect(Object.values(services.connections.getState().connections)[0]?.state).toBe(
        "connected",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Validate on instance…" }));
    dialog = screen.getByRole("dialog", { name: "Validate on instance" });
    await user.click(within(dialog).getByRole("button", { name: "Validate" }));
    expect(await within(dialog).findByText("The result is not valid JSON")).toBeInTheDocument();
  });
});
