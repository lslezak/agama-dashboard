import { describe, expect, it } from "vitest";
import { createInstance } from "./instance";
import {
  compareDiscovered,
  currentNames,
  discoveredInstanceIds,
  discoveredUrls,
  discoveryCommand,
  isDiscoveredRegistered,
  matchDiscovered,
  normalizeDiscoveryAddress,
  parseDiscoveredInstance,
  unregisteredDiscovered,
  type DiscoveredInstance,
} from "./discovery";

/** An instance object as in agama-discovery-server §5.1 */
const SERVER_OBJECT = {
  id: "agama installer (https://agama-2.local)._https._tcp.local",
  name: "Agama Installer (https://agama-2.local)",
  host: "agama-2.local",
  hostname: "agama-2",
  port: 433,
  url: "https://agama-2.local",
  addresses: [
    { address: "192.168.1.120", family: "IPv4", scope: "private" },
    { address: "fd00::5054:ff:fe12:3456", family: "IPv6", scope: "ula" },
    { address: "fe80::5054:ff:fe12:3456", family: "IPv6", scope: "link-local" },
  ],
  txt: {},
  state: "active",
  firstSeen: "2026-12-04T10:15:02.120Z",
  lastSeen: "2026-12-04T10:21:44.873Z",
};

const parsed = (value: unknown = SERVER_OBJECT): DiscoveredInstance => {
  const instance = parseDiscoveredInstance(value);
  if (!instance) throw new Error("not parsed");
  return instance;
};

describe("parseDiscoveredInstance", () => {
  it("reads the server's instance object and ignores unknown fields", () => {
    expect(parsed({ ...SERVER_OBJECT, extra: 1 })).toEqual({
      id: SERVER_OBJECT.id,
      name: SERVER_OBJECT.name,
      host: "agama-2.local",
      hostname: "agama-2",
      port: 433,
      url: "https://agama-2.local",
      addresses: SERVER_OBJECT.addresses,
      state: "active",
      firstSeen: SERVER_OBJECT.firstSeen,
      lastSeen: SERVER_OBJECT.lastSeen,
    });
  });

  it("fills in missing optional fields and drops invalid addresses", () => {
    expect(
      parsed({
        id: "x",
        host: "agama.local",
        url: "https://agama.local",
        addresses: ["10.0.0.1", { address: "10.0.0.2" }],
        state: "stale",
      }),
    ).toEqual({
      id: "x",
      name: "agama.local",
      host: "agama.local",
      hostname: "agama",
      port: 443,
      url: "https://agama.local",
      addresses: [{ address: "10.0.0.2" }],
      state: "stale",
    });
  });

  it.each([null, "x", {}, { id: "x", host: "h" }, { id: 1, host: "h", url: "https://h" }])(
    "rejects %j",
    (value) => expect(parseDiscoveredInstance(value)).toBeUndefined(),
  );

  it("sorts like the server: by host name, then id", () => {
    const a = parsed({ ...SERVER_OBJECT, id: "b", hostname: "agama" });
    const b = parsed({ ...SERVER_OBJECT, id: "a", hostname: "agama-2" });
    const c = parsed({ ...SERVER_OBJECT, id: "c", hostname: "agama" });
    expect([b, c, a].sort(compareDiscovered).map((i) => i.id)).toEqual(["b", "c", "a"]);
  });
});

describe("discoveredUrls", () => {
  it("prefers IPv4, excludes link-local, puts IPv6 last (§7.2.4)", () => {
    expect(discoveredUrls(parsed(), true)).toEqual([
      "https://192.168.1.120",
      "https://agama-2.local",
      "https://[fd00::5054:ff:fe12:3456]",
    ]);
    expect(discoveredUrls(parsed(), false)).toEqual([
      "https://agama-2.local",
      "https://192.168.1.120",
      "https://[fd00::5054:ff:fe12:3456]",
    ]);
  });

  it("keeps the port of the server's url, which ignores the wrongly announced 433 (A4)", () => {
    const mock = parsed({
      ...SERVER_OBJECT,
      port: 9447,
      url: "https://agama-2.local:9447",
      addresses: [{ address: "127.0.0.1", scope: "loopback" }, { address: "169.254.3.4" }],
    });
    expect(discoveredUrls(mock, true)).toEqual([
      "https://127.0.0.1:9447",
      "https://agama-2.local:9447",
    ]);
  });

  it("skips what is not a valid address", () => {
    const odd = parsed({
      ...SERVER_OBJECT,
      url: "not a url",
      addresses: [{ address: "300.1.1.1" }, { address: "fe80::1%eth0" }, { address: "10.0.0.1" }],
    });
    expect(discoveredUrls(odd, false)).toEqual(["https://10.0.0.1"]);
  });
});

describe("isDiscoveredRegistered", () => {
  const now = new Date();
  it("matches by name or IP address, with the port rule of discoveredUrls", () => {
    const byIp = createInstance("https://192.168.1.120", "1", now);
    const byName = createInstance("https://agama-2.local", "2", now);
    const other = createInstance("https://192.168.1.121", "3", now);
    const otherPort = createInstance("https://192.168.1.120:9443", "4", now);
    expect(isDiscoveredRegistered(parsed(), [byIp])).toBe(true);
    expect(isDiscoveredRegistered(parsed(), [byName])).toBe(true);
    expect(isDiscoveredRegistered(parsed(), [other, otherPort])).toBe(false);
    expect(isDiscoveredRegistered(parsed(), [])).toBe(false);
  });

  it("decides by IP address: a .local name may move to another machine", () => {
    // The instance was agama-2.local at 192.168.1.50; another machine has the name now.
    const moved = {
      ...createInstance("https://agama-2.local", "1", now),
      addresses: [
        { url: "https://agama-2.local", kind: "mdns" as const, source: "user" as const },
        { url: "https://192.168.1.50", kind: "ipv4" as const, source: "system-info" as const },
      ],
    };
    expect(matchDiscovered(parsed(), [moved])).toBeUndefined();
    // The IP wins over a name match of an earlier instance.
    const byIp = createInstance("https://192.168.1.120", "2", now);
    const byName = createInstance("https://agama-2.local", "3", now);
    expect(matchDiscovered(parsed(), [byName, byIp])?.id).toBe("2");
    // Without a known IP address, the name decides.
    expect(matchDiscovered(parsed(), [moved, byName])?.id).toBe("3");
  });
});

describe("currentNames (§7.9.2)", () => {
  const now = new Date();
  it("gives each registered instance the names announced now for it", () => {
    const instance = createInstance("https://192.168.1.120", "1", now);
    const renamed = parsed({
      ...SERVER_OBJECT,
      id: "renamed",
      url: "https://agama-7.local",
      addresses: [{ address: "192.168.1.120" }],
    });
    const stale = parsed({ ...SERVER_OBJECT, id: "old", state: "stale" });
    expect(currentNames([stale, renamed], [instance])).toEqual(
      new Map([["1", ["https://agama-7.local"]]]),
    );
    expect(currentNames([stale], [instance])).toEqual(new Map());
    expect(currentNames([], [instance])).toEqual(new Map());
  });
});

describe("automatic adding and the removal guard (§7.9.2)", () => {
  const now = new Date();
  const second = parsed({
    ...SERVER_OBJECT,
    id: "b",
    hostname: "agama-3",
    url: "https://agama-3.local",
    addresses: [{ address: "192.168.1.121" }],
  });
  const stale = parsed({
    ...SERVER_OBJECT,
    id: "c",
    url: "https://agama-4.local",
    addresses: [{ address: "192.168.1.122" }],
    state: "stale",
  });
  const byName = createInstance("https://agama-2.local", "1", now);
  const staleOne = createInstance("https://192.168.1.122", "2", now);
  const manual = createInstance("https://10.0.0.1", "3", now);

  it("adds the active instances that are not registered", () => {
    expect(unregisteredDiscovered([parsed(), second, stale], [byName]).map((d) => d.id)).toEqual([
      "b",
    ]);
  });

  it("guards the registered instances that are listed as active", () => {
    expect(discoveredInstanceIds([parsed(), second, stale], [byName, staleOne, manual])).toEqual(
      new Set(["1"]),
    );
    expect(discoveredInstanceIds([], [byName])).toEqual(new Set());
  });
});

describe("normalizeDiscoveryAddress", () => {
  it.each([
    ["http://localhost:9580", "http://localhost:9580"],
    [" localhost:9600 ", "http://localhost:9600"],
    ["127.0.0.1:9580/", "http://127.0.0.1:9580"],
    ["HTTP://LOCALHOST:9580", "http://localhost:9580"],
  ])("accepts %j", (input, url) =>
    expect(normalizeDiscoveryAddress(input)).toEqual({ ok: true, url }),
  );

  it.each([
    ["", "Enter the address of the discovery server."],
    ["https://localhost:9580", "Use http://, the discovery server does not use HTTPS."],
    [
      "http://192.168.1.5:9580",
      "Use localhost or 127.0.0.1: the discovery server runs on this computer.",
    ],
    [
      "http://[::1]:9580",
      "Use localhost or 127.0.0.1: the discovery server runs on this computer.",
    ],
    ["http://localhost:9580/api", "Enter only the host and the port, without a path."],
    ["http://user@localhost:9580", "Enter only the host and the port, without a path."],
    ["localhost", "Add the port, e.g. http://localhost:9580."],
    ["http://localhost:99999", "Invalid address."],
  ])("rejects %j", (input, error) =>
    expect(normalizeDiscoveryAddress(input)).toEqual({ ok: false, error }),
  );
});

describe("discoveryCommand", () => {
  it("adds --port only for another port", () => {
    expect(discoveryCommand("http://localhost:9580")).toBe("npx agama-discovery-server@latest");
    expect(discoveryCommand("http://127.0.0.1:9600")).toBe(
      "npx agama-discovery-server@latest --port 9600",
    );
  });
});
