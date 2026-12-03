import { describe, expect, it } from "vitest";
import {
  addressLabel,
  hostKind,
  ipCandidates,
  mdnsUrl,
  normalizeAddress,
  suggestNextUrl,
  type SuggestionInput,
} from "./addresses";

describe("normalizeAddress", () => {
  it.each([
    ["agama.local", "https://agama.local", "mdns"],
    ["  https://agama.local  ", "https://agama.local", "mdns"],
    ["HTTPS://Agama.Local/", "https://agama.local", "mdns"],
    ["http://agama.local", "https://agama.local", "mdns"],
    ["http://agama.local:80", "https://agama.local", "mdns"],
    ["https://agama.local:443", "https://agama.local", "mdns"],
    ["agama.local:8443", "https://agama.local:8443", "mdns"],
    ["https://agama.local/api/ping?x=1#y", "https://agama.local", "mdns"],
    ["192.168.1.10", "https://192.168.1.10", "ipv4"],
    ["192.168.1.10:9443/path", "https://192.168.1.10:9443", "ipv4"],
    ["https://[fd00::1]", "https://[fd00::1]", "ipv6"],
    ["[FD00:0:0::1]:8443", "https://[fd00::1]:8443", "ipv6"],
    ["fd00::1", "https://[fd00::1]", "ipv6"],
    ["install.example.com", "https://install.example.com", "dns"],
    ["install.example.com.", "https://install.example.com", "dns"],
    ["localhost:9443", "https://localhost:9443", "dns"],
  ])("normalises %j to %s", (input, url, kind) => {
    expect(normalizeAddress(input)).toMatchObject({ ok: true, url, kind });
  });

  it.each([
    ["", "Enter the address of the instance."],
    ["   ", "Enter the address of the instance."],
    ["ftp://agama.local", "Only https:// addresses are supported."],
    ["file:///etc/passwd", "Only https:// addresses are supported."],
    ["root@agama.local", "The address must not contain a user name."],
    ["https://user:pw@agama.local", "The address must not contain a user name."],
    ["192.168.1", "Invalid IPv4 address."],
    ["192.168.1.256", "Invalid IPv4 address."],
    ["192.168.01.1", "Invalid IPv4 address."],
    ["agama_1.local", "Invalid host name."],
    ["-agama.local", "Invalid host name."],
    ["host.123", "Invalid host name."],
    ["a..b", "Invalid host name."],
    ["agama.local:0", "Invalid port."],
    ["agama.local:65536", "Invalid port."],
    ["agama.local:x", "Invalid port."],
    ["[fd00::1", "Invalid IPv6 address."],
    ["[fe80::1%eth0]", "Link-local IPv6 addresses are not supported."],
    ["[zz::1]", "Invalid address."],
  ])("rejects %j", (input, error) => {
    expect(normalizeAddress(input)).toEqual({ ok: false, error });
  });

  it("labels addresses with the port only when it is not 443", () => {
    expect(addressLabel("https://agama.local")).toBe("agama.local");
    expect(addressLabel("https://localhost:9443")).toBe("localhost:9443");
    expect(addressLabel("https://[fd00::1]:8443")).toBe("[fd00::1]:8443");
  });

  it("classifies hosts", () => {
    expect(hostKind("agama-2.local")).toBe("mdns");
    expect(hostKind("10.0.0.1")).toBe("ipv4");
    expect(hostKind("[::1]")).toBe("ipv6");
    expect(hostKind("example.org")).toBe("dns");
  });
});

describe("suggestNextUrl", () => {
  const at = (...urls: string[]): SuggestionInput => ({ addresses: urls.map((url) => ({ url })) });

  it.each<[string, SuggestionInput[], string]>([
    ["an empty registry", [], "https://agama.local"],
    ["agama.local used", [at("https://agama.local")], "https://agama-2.local"],
    [
      "a gap (agama.local and agama-3.local used)",
      [at("https://agama.local"), at("https://agama-3.local")],
      "https://agama-2.local",
    ],
    ["agama-2.local used, agama.local free", [at("https://agama-2.local")], "https://agama.local"],
    ["the same host with a port", [at("https://agama.local:9443")], "https://agama-2.local"],
    [
      "a host name match: an instance added by IP whose host name is agama",
      [{ addresses: [{ url: "https://192.168.1.10" }], lastKnown: { hostname: "Agama" } }],
      "https://agama-2.local",
    ],
    [
      "any of several addresses",
      [at("https://192.168.1.10", "https://agama.local"), at("https://agama-2.local")],
      "https://agama-3.local",
    ],
    [
      "unrelated hosts",
      [at("https://agama.example.org"), at("https://10.0.0.1")],
      "https://agama.local",
    ],
  ])("with %s", (_name, instances, expected) => {
    expect(suggestNextUrl(instances)).toBe(expected);
  });
});

describe("derived addresses (§7.2.4)", () => {
  it("keeps the port of the added address", () => {
    expect(mdnsUrl("Agama-Test", "https://agama.local")).toBe("https://agama-test.local");
    expect(mdnsUrl("agama", "https://localhost:9443")).toBe("https://agama.local:9443");
  });

  it("orders same-subnet IPv4, other IPv4, then IPv6, without link-local addresses", () => {
    const nics = [
      { addresses: ["10.0.0.5/8", "fe80::1/64", "169.254.3.4/16"] },
      { addresses: ["192.168.1.113/24", "fd00:0:0::1/64", "192.168.1.113/24"] },
    ];
    expect(ipCandidates(nics, "https://192.168.1.20")).toEqual([
      "https://192.168.1.113",
      "https://10.0.0.5",
      "https://[fd00::1]",
    ]);
    expect(ipCandidates(nics, "https://agama.local:8443")).toEqual([
      "https://10.0.0.5:8443",
      "https://192.168.1.113:8443",
      "https://[fd00::1]:8443",
    ]);
    expect(ipCandidates([], "https://agama.local")).toEqual([]);
  });
});
