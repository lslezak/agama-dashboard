/**
 * Instance addresses: normalisation of user input and the next-free-name suggestion
 * (SPECIFICATION.md §7.1.1, §7.1.3).
 */
import { t } from "../utils/i18n";

export type AddressKind = "mdns" | "dns" | "ipv4" | "ipv6";

export type NormalizedAddress =
  { ok: true; url: string; host: string; kind: AddressKind } | { ok: false; error: string };

const IPV4_OCTET = "(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4 = new RegExp(`^${IPV4_OCTET}(\\.${IPV4_OCTET}){3}$`);
const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

function invalid(error: string): NormalizedAddress {
  return { ok: false, error };
}

/** The kind of a host as it appears in a URL (IPv6 in brackets). */
export function hostKind(host: string): AddressKind {
  if (host.startsWith("[")) return "ipv6";
  if (IPV4.test(host)) return "ipv4";
  if (host.endsWith(".local")) return "mdns";
  return "dns";
}

function validHostname(host: string): boolean {
  const name = host.endsWith(".") ? host.slice(0, -1) : host;
  if (name.length === 0 || name.length > 253) return false;
  const labels = name.split(".");
  // A numeric last label would make the URL parser treat the whole name as an IPv4 address.
  if (/^\d+$/.test(labels[labels.length - 1] ?? "")) return false;
  return labels.every((label) => HOST_LABEL.test(label));
}

/**
 * Normalises user input to `https://<host>[:port]`, without a path.
 *
 * Accepts `agama.local`, `https://agama.local`, `192.168.1.10`, `https://[fd00::1]`, a bare IPv6
 * address, and `host:8443`. `http://` is rewritten to `https://`, because Agama redirects anyway.
 * Paths, queries and fragments are dropped.
 */
export function normalizeAddress(input: string): NormalizedAddress {
  let rest = input.trim();
  if (rest === "") return invalid(t("Enter the address of the instance."));

  let wasHttp = false;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest);
  if (scheme) {
    const name = (scheme[1] ?? "").toLowerCase();
    if (name !== "https" && name !== "http") {
      return invalid(t("Only https:// addresses are supported."));
    }
    wasHttp = name === "http";
    rest = rest.slice(scheme[0].length);
  } else if ((rest.match(/:/g) ?? []).length >= 2 && !rest.includes("[")) {
    // A bare IPv6 address such as fd00::1
    rest = `[${rest}]`;
  }

  const authority = rest.split(/[/?#]/, 1)[0] ?? "";
  if (authority.includes("@")) return invalid(t("The address must not contain a user name."));

  let rawHost: string;
  let portPart: string;
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    if (end < 0) return invalid(t("Invalid IPv6 address."));
    rawHost = authority.slice(0, end + 1);
    portPart = authority.slice(end + 1);
    if (rawHost.includes("%")) return invalid(t("Link-local IPv6 addresses are not supported."));
  } else {
    const colon = authority.indexOf(":");
    rawHost = colon < 0 ? authority : authority.slice(0, colon);
    portPart = colon < 0 ? "" : authority.slice(colon);
    if (/^[\d.]+$/.test(rawHost)) {
      if (!IPV4.test(rawHost)) return invalid(t("Invalid IPv4 address."));
    } else if (!validHostname(rawHost)) {
      return invalid(t("Invalid host name."));
    }
  }

  if (portPart !== "") {
    const port = /^:(\d{1,5})$/.exec(portPart)?.[1];
    if (port === undefined || Number(port) < 1 || Number(port) > 65535) {
      return invalid(t("Invalid port."));
    }
    // Agama's port 80 only redirects to HTTPS on 443.
    if (wasHttp && Number(port) === 80) portPart = "";
  }

  let url: URL;
  try {
    url = new URL(`https://${rawHost}${portPart}`);
  } catch {
    return invalid(t("Invalid address."));
  }
  const host = url.hostname.replace(/\.$/, "");
  const origin = `https://${host}${url.port ? `:${url.port}` : ""}`;
  return { ok: true, url: origin, host, kind: hostKind(host) };
}

/** The host of a normalised address URL, lower case, IPv6 in brackets. */
export function hostOf(url: string): string {
  return new URL(url).hostname;
}

/** How an address is shown: the host, with the port if it is not 443. */
export function addressLabel(url: string): string {
  return new URL(url).host;
}

/** The parts of an instance that the URL suggestion looks at. */
export interface SuggestionInput {
  addresses: { url: string }[];
  lastKnown?: { hostname?: string };
}

/** `agama.local`, `agama-2.local`, `agama-3.local`, … (there is no `agama-1`, like Avahi). */
function candidateHost(n: number): string {
  return n === 1 ? "agama.local" : `agama-${n}.local`;
}

/**
 * The first of `https://agama.local`, `https://agama-2.local`, … whose host is not used by any
 * registered instance: neither as the host of a known address (with any port) nor as the
 * `<hostname>.local` of an instance's last known host name (§7.1.3).
 */
export function suggestNextUrl(instances: readonly SuggestionInput[]): string {
  const used = new Set<string>();
  for (const instance of instances) {
    for (const address of instance.addresses) used.add(hostOf(address.url));
    const hostname = instance.lastKnown?.hostname;
    if (hostname) used.add(`${hostname.toLowerCase()}.local`);
  }
  for (let n = 1; ; n++) {
    const host = candidateHost(n);
    if (!used.has(host)) return `https://${host}`;
  }
}

// ---------------------------------------------------------------- address resolution (§7.2.4)

function ipv4ToNumber(ip: string): number {
  return ip.split(".").reduce((acc, octet) => acc * 256 + Number(octet), 0);
}

function isLinkLocal(ip: string): boolean {
  return ip.startsWith("169.254.") || /^fe[89ab][0-9a-f]:/i.test(ip);
}

/** The port of an address URL, or "" for the default 443. */
function portOf(url: string): string {
  return new URL(url).port;
}

function withPort(host: string, port: string): string {
  return `https://${host}${port ? `:${port}` : ""}`;
}

/** `https://<hostname>.local`, with the port of `addedUrl` (Agama serves every address on one port). */
export function mdnsUrl(hostname: string, addedUrl: string): string {
  return withPort(`${hostname.toLowerCase()}.local`, portOf(addedUrl));
}

export interface NicAddresses {
  /** e.g. "192.168.1.113/24" or "fd00::1/64" */
  addresses: string[];
}

/**
 * The IP addresses of the given (non-loopback) NICs as base URLs, in preference order: IPv4 in the
 * same subnet as the address the user added (if it was an IPv4 address), other IPv4, then global
 * or ULA IPv6. Link-local addresses are excluded. The port of `addedUrl` is kept.
 */
export function ipCandidates(nics: readonly NicAddresses[], addedUrl: string): string[] {
  const port = portOf(addedUrl);
  const addedHost = hostOf(addedUrl);
  const ipv4: { ip: string; prefix: number }[] = [];
  const ipv6: string[] = [];
  for (const nic of nics) {
    for (const cidr of nic.addresses) {
      const [ip = "", prefix = ""] = cidr.split("/");
      if (ip === "" || isLinkLocal(ip)) continue;
      if (IPV4.test(ip)) ipv4.push({ ip, prefix: prefix === "" ? 32 : Number(prefix) });
      else if (ip.includes(":")) ipv6.push(ip.toLowerCase());
    }
  }
  const sameSubnet = ({ ip, prefix }: { ip: string; prefix: number }) => {
    if (!IPV4.test(addedHost) || prefix <= 0 || prefix > 32) return false;
    const mask = prefix === 32 ? 0xffffffff : ~(0xffffffff >>> prefix) >>> 0;
    return (ipv4ToNumber(ip) & mask) >>> 0 === (ipv4ToNumber(addedHost) & mask) >>> 0;
  };
  const ordered = [...ipv4.filter(sameSubnet), ...ipv4.filter((a) => !sameSubnet(a))].map(
    (a) => a.ip,
  );
  const urls = [
    ...ordered.map((ip) => withPort(ip, port)),
    ...ipv6.map((ip) => withPort(`[${ip}]`, port)),
  ];
  // Normalise (IPv6 compression) and drop duplicates.
  return [...new Set(urls.map((url) => new URL(url).origin))];
}
