import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import type { DiscoveryTransport } from "../../api/discovery";
import type { ProbeResult } from "../../api/probe";
import type { ConnectionState, Instance } from "../../model/instance";
import { routes } from "../../router";
import { createServices, type Services } from "../../services";

/** A discovery server's event stream: only what the dashboard uses. */
class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((message: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  sent: string[] = [];
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(data);
  }
  close() {}
  message(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}

const discovered = (hostname: string, ip: string) => ({
  id: `agama installer (https://${hostname}.local)._https._tcp.local`,
  name: `Agama Installer (https://${hostname}.local)`,
  host: `${hostname}.local`,
  hostname,
  port: 433,
  url: `https://${hostname}.local`,
  addresses: [{ address: ip, family: "IPv4", scope: "private" }],
  state: "active",
});

let running: boolean;
let fetched: string[];
let sockets: FakeSocket[];
let results: Record<string, ConnectionState>;
let services: Services;

const transport: DiscoveryTransport = {
  fetch: (input) => {
    fetched.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (!running) return Promise.reject(new TypeError("Failed to fetch"));
    const info = { service: "agama-discovery-server", version: "1.2.0", apiVersion: 1 };
    return Promise.resolve(new Response(JSON.stringify(info)));
  },
  createSocket: (url) => {
    const socket = new FakeSocket(url);
    sockets.push(socket);
    return socket as unknown as WebSocket;
  },
};

function renderAt(path: string) {
  services = createServices({
    storage: null,
    discovery: transport,
    probe: (instance: Instance) =>
      Promise.resolve<ProbeResult>({
        state: results[instance.activeAddress] ?? "unreachableOrUntrusted",
      }),
  });
  // Switched on by the user: the discovery server need not answer at start (§7.9.1)
  services.settings.getState().update({ discovery: true, discoveryChosen: true });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} services={services} storage={localStorage} />);
}

/** Opens the popover of the discovery state icon in the masthead. */
async function openDiscoveryPopover(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog", { name: /discovery server/i });
}

const discoverySwitch = () => screen.getByRole("switch", { name: "mDNS discovery" });

/** Shows the status popover of the masthead switch, by hovering it. */
async function hoverStatus(user: ReturnType<typeof userEvent.setup>) {
  await user.hover(discoverySwitch());
  return screen.findByRole("dialog", { name: /discovery/i });
}

/** Waits for the event stream and sends the hello. */
async function hello(instances: unknown[]) {
  await waitFor(() => expect(sockets).toHaveLength(1));
  sockets[0]?.message({ type: "hello", apiVersion: 1, instances, scanning: false });
}

beforeEach(() => {
  localStorage.clear();
  running = true;
  fetched = [];
  sockets = [];
  results = {};
});

describe("Discovery status and automatic adding (§7.9)", () => {
  it("explains how to start the discovery server when it is not running", async () => {
    const user = userEvent.setup();
    running = false;
    renderAt("/instances");
    // A warning in the masthead, the details in its popover; Scan is not available.
    const popover = await openDiscoveryPopover(user, "Discovery server problem");
    expect(
      within(popover).getByRole("heading", { name: /The discovery server is not running/ }),
    ).toBeInTheDocument();
    expect(within(popover).getByRole("textbox", { name: "Command" })).toHaveValue(
      "npx agama-discovery-server@latest",
    );
    expect(
      within(popover).getByText(/looks for it at http:\/\/localhost:9580/),
    ).toBeInTheDocument();
    expect(within(popover).getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/settings#discovery",
    );
    expect(screen.getByRole("button", { name: "Scan" })).toHaveAttribute("aria-disabled", "true");

    expect(discoverySwitch()).toHaveAccessibleDescription(
      "The discovery server is not running. Start it on this computer to find the Agama instances.",
    );
    // One popover: the switch shows the same details as the icon.
    await user.unhover(screen.getByRole("button", { name: "Discovery server problem" }));
    await waitFor(() => expect(popover).not.toBeInTheDocument());
    const details = await hoverStatus(user);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(
      within(details).getByRole("heading", { name: /The discovery server is not running/ }),
    ).toBeInTheDocument();
    // The keyboard reaches its buttons: the switch, the icon, then the popover.
    await user.unhover(discoverySwitch());
    await waitFor(() => expect(details).not.toBeInTheDocument());
    discoverySwitch().focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Discovery server problem" })).toHaveFocus();
    await user.tab();
    const focused = await screen.findByRole("dialog", { name: /discovery server/i });
    expect(focused).toContainElement(document.activeElement as HTMLElement);
    const checkAgain = within(focused).getByRole("button", { name: "Check again" });
    while (document.activeElement !== checkAgain) await user.tab();
    expect(focused).toBeInTheDocument();

    running = true;
    await user.click(checkAgain);
    await hello([]);
    // Connected: no icon; the status is in the popover of the switch.
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Discovery server problem" }),
      ).not.toBeInTheDocument(),
    );
    const status = await hoverStatus(user);
    expect(
      within(status).getByRole("heading", { name: "Discovery server 1.2.0" }),
    ).toBeInTheDocument();
    // The title opens the server's status page in a new tab.
    const page = within(status).getByRole("link", { name: "Discovery server 1.2.0" });
    expect(page).toHaveAttribute("href", "http://localhost:9580/");
    expect(page).toHaveAttribute("target", "_blank");
    expect(page).toHaveAttribute("rel", "noopener noreferrer");
    expect(
      within(status).getByText("No Agama instances found in the network yet."),
    ).toBeInTheDocument();
    expect(within(status).getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/settings#discovery",
    );
    expect(discoverySwitch()).toHaveAccessibleDescription(
      "Discovery server 1.2.0. No Agama instances found in the network yet.",
    );
    expect(screen.getByRole("button", { name: "Scan" })).not.toHaveAttribute("aria-disabled");
  });

  it("adds the instances it finds and keeps them while they are listed", async () => {
    const user = userEvent.setup();
    results["https://192.168.1.120"] = "needsLogin";
    results["https://192.168.1.121"] = "needsLogin";
    renderAt("/instances");
    services.instances.getState().add("https://192.168.1.121");
    await hello([
      discovered("agama-2", "192.168.1.120"),
      discovered("agama-3", "192.168.1.121"),
      { ...discovered("agama-4", "192.168.1.122"), state: "stale" },
    ]);

    // agama-3 was registered already; agama-4 is stale: only agama-2 is added, IP first.
    expect(await screen.findByText("Added agama-2, found by the discovery server")).toBeVisible();
    expect(services.instances.getState().instances.map((i) => i.addresses)).toEqual([
      [{ url: "https://192.168.1.121", kind: "ipv4", source: "user" }],
      [
        { url: "https://192.168.1.120", kind: "ipv4", source: "discovery" },
        { url: "https://agama-2.local", kind: "mdns", source: "discovery" },
      ],
    ]);
    // Named after its mDNS name: every Agama reports the host name "agama".
    expect(services.instances.getState().instances.map((i) => i.label)).toEqual([
      undefined,
      "agama-2",
    ]);
    expect(discoverySwitch()).toHaveAccessibleDescription(
      "Discovery server 1.2.0. 2 instances found in the network, added to the list.",
    );

    // Listed instances cannot be removed, whoever added them.
    const row = await screen.findByRole("row", { name: "agama-2" });
    // The .local name is shown while it is announced, and the new one when the instance gets one.
    const addresses = within(row).getByTestId("instance-addresses");
    expect(addresses).toHaveTextContent("192.168.1.120 · agama-2.local");
    sockets[0]?.message({
      type: "instanceFound",
      seq: 0,
      instance: { ...discovered("agama-7", "192.168.1.120"), id: "renamed" },
    });
    await waitFor(() =>
      expect(addresses).toHaveTextContent("192.168.1.120 · agama-2.local · agama-7.local"),
    );
    sockets[0]?.message({ type: "instanceLost", seq: 0, id: "renamed", reason: "goodbye" });
    await waitFor(() => expect(addresses).toHaveTextContent(/^192\.168\.1\.120 · agama-2\.local$/));
    await user.click(within(row).getByRole("button", { name: "Kebab toggle" }));
    expect(screen.getByRole("menuitem", { name: "Remove" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    expect(screen.getByRole("button", { name: "Remove" })).toHaveAttribute("aria-disabled", "true");

    // Lost (a goodbye): it stays, and can be removed now; it is not added again.
    sockets[0]?.message({ type: "instanceLost", seq: 1, id: discovered("agama-2", "").id });
    // Not announced any more: its name is gone.
    await waitFor(() => expect(addresses).toHaveTextContent(/^192\.168\.1\.120$/));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Remove" })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const confirm = screen.getByRole("dialog", { name: /Remove instance\?/ });
    expect(
      within(confirm).getByText(
        "1 selected instance is kept: the discovery server lists it and would add it again.",
      ),
    ).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Remove" }));
    expect(services.instances.getState().instances.map((i) => i.activeAddress)).toEqual([
      "https://192.168.1.121",
    ]);

    // Found again: added again.
    sockets[0]?.message({
      type: "instanceFound",
      seq: 2,
      instance: discovered("agama-2", "192.168.1.120"),
    });
    await waitFor(() => expect(services.instances.getState().instances).toHaveLength(2));
  });

  it("allows removing every instance when discovery is switched off at the top", async () => {
    const user = userEvent.setup();
    renderAt("/instances");
    await hello([discovered("agama-2", "192.168.1.120"), discovered("agama-3", "192.168.1.121")]);
    expect(
      await screen.findByText("Added 2 instances found by the discovery server"),
    ).toBeVisible();

    await user.click(discoverySwitch());
    expect(services.settings.getState().settings).toMatchObject({
      discovery: false,
      discoveryChosen: true,
    });
    expect(screen.queryByRole("button", { name: "Scan" })).not.toBeInTheDocument();
    expect(discoverySwitch()).toHaveAccessibleDescription(/^Discovery is off\./);
    await user.click(screen.getByRole("checkbox", { name: "Select all rows" }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    const confirm = screen.getByRole("dialog", { name: /Remove 2 instances\?/ });
    await user.click(within(confirm).getByRole("button", { name: "Remove" }));
    expect(services.instances.getState().instances).toEqual([]);
  });

  it("scans and shows mDNS problems", async () => {
    const user = userEvent.setup();
    renderAt("/instances");
    await hello([]);
    const scan = await screen.findByRole("button", { name: "Scan" });
    await waitFor(() => expect(scan).not.toHaveAttribute("aria-disabled"));

    await user.click(scan);
    expect(sockets[0]?.sent).toEqual(['{"type":"scan"}']);
    const scanning = screen.getByRole("button", { name: /Scan/ });
    expect(scanning).toHaveAttribute("aria-disabled", "true");
    const status = await hoverStatus(user);
    expect(within(status).getByText("Searching the network…")).toBeInTheDocument();
    sockets[0]?.message({ type: "scanFinished", seq: 1 });
    expect(
      await within(status).findByText("No Agama instances found in the network yet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Scan" })).not.toHaveAttribute("aria-disabled");
    await user.unhover(discoverySwitch());
    await waitFor(() => expect(status).not.toBeInTheDocument());

    sockets[0]?.message({ type: "mdnsState", seq: 2, mdnsReady: false, problem: "No multicast" });
    const warning = await openDiscoveryPopover(user, "Discovery server problem");
    expect(
      within(warning).getByRole("heading", {
        name: /The discovery server cannot search the network/,
      }),
    ).toBeInTheDocument();
    expect(within(warning).getByText("No multicast")).toBeInTheDocument();
  });

  it("is configured in the settings", async () => {
    const user = userEvent.setup();
    renderAt("/settings");
    await hello([discovered("agama-2", "192.168.1.120")]);
    expect(
      await screen.findByText("Connected to the discovery server 1.2.0. It has found 1 instance."),
    ).toBeInTheDocument();

    const field = screen.getByRole("textbox", { name: "Server address" });
    await user.clear(field);
    await user.type(field, "192.168.1.5:9580{Enter}");
    expect(
      screen.getByText("Use localhost or 127.0.0.1: the discovery server runs on this computer."),
    ).toBeInTheDocument();
    await user.clear(field);
    running = false;
    await user.type(field, "127.0.0.1:9600{Enter}");
    expect(field).toHaveValue("http://127.0.0.1:9600");
    expect(services.settings.getState().settings.discoveryAddress).toBe("http://127.0.0.1:9600");
    expect(await screen.findByRole("textbox", { name: "Command" })).toHaveValue(
      "npx agama-discovery-server@latest --port 9600",
    );
    expect(fetched).toContain("http://127.0.0.1:9600/api/v1/info");

    await user.click(
      screen.getByRole("switch", { name: "Find instances with the discovery server" }),
    );
    expect(field).toBeDisabled();
    expect(screen.queryByRole("textbox", { name: "Command" })).not.toBeInTheDocument();
  });

  it("is hidden when switched off", async () => {
    localStorage.setItem(
      "agama-dashboard:v1:settings",
      JSON.stringify({ discovery: false, discoveryChosen: true }),
    );
    services = createServices({
      storage: localStorage,
      sessionStorage: null,
      discovery: transport,
    });
    const router = createMemoryRouter(routes, { initialEntries: ["/instances"] });
    render(<App router={router} services={services} storage={localStorage} />);
    expect(await screen.findByRole("heading", { name: "No instances yet" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "mDNS discovery" })).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Scan" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Discovery server/ })).not.toBeInTheDocument();
    expect(fetched).toEqual([]);
    localStorage.clear();
  });
});
