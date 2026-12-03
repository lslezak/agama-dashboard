import { describe, expect, it } from "vitest";
import {
  createInstance,
  matchesFilter,
  rowAddresses,
  type Instance,
  type InstanceAddress,
} from "./instance";

const address = (url: string, kind: InstanceAddress["kind"], stale = false): InstanceAddress => ({
  url,
  kind,
  source: "system-info",
  ...(stale ? { stale } : {}),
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
    expect(rowAddresses(instance).map((a) => a.url)).toEqual([
      "https://agama.local",
      "https://192.168.1.104",
    ]);

    const onIpv6 = { ...instance, activeAddress: "https://[fd00::1]" };
    expect(rowAddresses(onIpv6).map((a) => a.url)).toEqual([
      "https://agama.local",
      "https://192.168.1.104",
      "https://[fd00::1]",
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
    ["agama.LOCAL", true],
    ["168.1.104", true],
    ["other", false],
  ])("%j → %s", (query, expected) => {
    expect(matchesFilter(instance, query)).toBe(expected);
  });
});
