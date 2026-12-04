import { describe, expect, it } from "vitest";
import {
  createInstance,
  matchesFilter,
  rowAddresses,
  shownAddresses,
  type Instance,
  type InstanceAddress,
} from "./instance";

const address = (url: string, kind: InstanceAddress["kind"], stale = false): InstanceAddress => ({
  url,
  kind,
  source: "system-info",
  ...(stale ? { stale } : {}),
});

describe("shownAddresses (§7.2.4, §7.9.2)", () => {
  const base = createInstance("https://agama.local", "id", new Date(0));
  const instance: Instance = {
    ...base,
    addresses: [
      ...base.addresses,
      address("https://192.168.1.104", "ipv4"),
      address("https://agama-old.local", "mdns", true),
    ],
  };

  it("shows .local names only while the discovery server announces them", () => {
    // Discovery off or not available: no name, even the active one.
    expect(shownAddresses(instance).map((a) => a.url)).toEqual(["https://192.168.1.104"]);
    // The instance got another name: only that one, although it is not stored.
    expect(shownAddresses(instance, ["https://agama-2.local"])).toEqual([
      address("https://192.168.1.104", "ipv4"),
      { url: "https://agama-2.local", kind: "mdns", source: "discovery" },
    ]);
    // A stored name that is announced again: shown, as found by the discovery server, not stale.
    expect(shownAddresses(instance, ["https://agama-old.local"])).toEqual([
      address("https://192.168.1.104", "ipv4"),
      { url: "https://agama-old.local", kind: "mdns", source: "discovery" },
    ]);
  });

  it("falls back to the active address when nothing else is known", () => {
    expect(shownAddresses(base)).toEqual(base.addresses);
  });
});

describe("rowAddresses (§7.2.4)", () => {
  it("shows the active address, current names and IPv4, but no IPv6 or stale addresses", () => {
    const base = createInstance("https://agama.local", "id", new Date(0));
    const instance: Instance = {
      ...base,
      addresses: [
        ...base.addresses,
        address("https://192.168.1.104", "ipv4"),
        address("https://[fd00::1]", "ipv6"),
        address("https://192.168.1.50", "ipv4", true),
        address("https://agama-old.local", "mdns", true),
      ],
    };
    const names = ["https://agama.local"];
    expect(rowAddresses(instance, names).map((a) => a.url)).toEqual([
      "https://agama.local",
      "https://192.168.1.104",
    ]);
    expect(rowAddresses(instance).map((a) => a.url)).toEqual(["https://192.168.1.104"]);

    const onIpv6 = { ...instance, activeAddress: "https://[fd00::1]" };
    expect(rowAddresses(onIpv6, names).map((a) => a.url)).toEqual([
      "https://[fd00::1]",
      "https://192.168.1.104",
      "https://agama.local",
    ]);
  });

  it("puts the active address first, then the others alphabetically", () => {
    const base = createInstance("https://agama-2.local", "id", new Date(0));
    const instance: Instance = {
      ...base,
      activeAddress: "https://192.168.1.104",
      addresses: [
        ...base.addresses,
        address("https://192.168.1.104", "ipv4"),
        address("https://10.0.0.7", "ipv4"),
        address("https://192.168.1.50", "ipv4"),
      ],
    };
    // Natural order: 10 before 192, .50 before .104, agama-2 before agama-10.
    expect(
      rowAddresses(instance, ["https://agama-2.local", "https://agama-10.local"]).map((a) => a.url),
    ).toEqual([
      "https://192.168.1.104",
      "https://10.0.0.7",
      "https://192.168.1.50",
      "https://agama-2.local",
      "https://agama-10.local",
    ]);
  });
});

describe("matchesFilter (§8.2)", () => {
  const instance: Instance = {
    ...createInstance("https://agama.local", "id", new Date(0)),
    label: "Lab node",
    addresses: [
      { url: "https://agama.local", kind: "mdns", source: "user" },
      { url: "https://192.168.1.104", kind: "ipv4", source: "system-info" },
    ],
    lastKnown: { hostname: "install-07", seenAt: "2026-12-03T10:00:00.000Z" },
  };

  it.each([
    ["", true],
    ["  ", true],
    ["lab", true],
    ["NODE", true],
    ["install-07", true],
    ["agama.LOCAL", false],
    ["168.1.104", true],
    ["other", false],
  ])("%j → %s", (query, expected) => {
    expect(matchesFilter(instance, query)).toBe(expected);
  });

  it("matches the .local names the discovery server announces now", () => {
    expect(matchesFilter(instance, "agama.LOCAL", ["https://agama.local"])).toBe(true);
    expect(matchesFilter(instance, "agama-5", ["https://agama-5.local"])).toBe(true);
  });
});
