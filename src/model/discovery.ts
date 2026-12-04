/**
 * Instances found by the Agama discovery server (SPECIFICATION.md §7.9): the server's instance
 * objects, the addresses the dashboard derives from them, and whether one is already registered.
 */
import { t } from "../utils/i18n";
import { hostKind, hostOf, isLinkLocal, normalizeAddress } from "./addresses";
import type { Instance } from "./instance";

/** Where the dashboard looks for the server by default (§7.10) */
export const DEFAULT_DISCOVERY_ADDRESS = "http://localhost:9580";
const DEFAULT_DISCOVERY_PORT = "9580";

export interface DiscoveredAddress {
  address: string;
  family?: string;
  /** loopback, link-local, private, ula or global */
  scope?: string;
}

/** An instance object of the discovery server's API (agama-discovery-server §5.1) */
export interface DiscoveredInstance {
  /** The service instance's full name, lower case */
  id: string;
  /** e.g. "Agama Installer (https://agama-2.local)" */
  name: string;
  /** e.g. "agama-2.local" */
  host: string;
  /** e.g. "agama-2" */
  hostname: string;
  /** As announced: 433 on images with the A4 bug */
  port: number;
  /** `https://<host>`, with the port only when it is neither 443 nor 433 */
  url: string;
  /** IPv4 first, then IPv6 */
  addresses: DiscoveredAddress[];
  /** "stale": not heard of recently */
  state: "active" | "stale";
  firstSeen?: string;
  lastSeen?: string;
}

const isString = (value: unknown): value is string => typeof value === "string";

function parseAddress(value: unknown): DiscoveredAddress | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const a = value as Record<string, unknown>;
  if (!isString(a["address"])) return undefined;
  const address: DiscoveredAddress = { address: a["address"] };
  if (isString(a["family"])) address.family = a["family"];
  if (isString(a["scope"])) address.scope = a["scope"];
  return address;
}

/**
 * Checks an instance object from the server. Unknown fields are ignored; it is dropped
 * (`undefined`) without an id, a host or a URL.
 */
export function parseDiscoveredInstance(value: unknown): DiscoveredInstance | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const { id, host, url } = v;
  if (!isString(id) || !isString(host) || !isString(url)) return undefined;
  const addresses = Array.isArray(v["addresses"])
    ? v["addresses"].map(parseAddress).filter((a): a is DiscoveredAddress => a !== undefined)
    : [];
  const instance: DiscoveredInstance = {
    id,
    name: isString(v["name"]) ? v["name"] : host,
    host,
    hostname: isString(v["hostname"]) ? v["hostname"] : host.replace(/\.local$/i, ""),
    port: typeof v["port"] === "number" ? v["port"] : 443,
    url,
    addresses,
    state: v["state"] === "stale" ? "stale" : "active",
  };
  if (isString(v["firstSeen"])) instance.firstSeen = v["firstSeen"];
  if (isString(v["lastSeen"])) instance.lastSeen = v["lastSeen"];
  return instance;
}

/** The server's order: by host name, then id. */
export function compareDiscovered(a: DiscoveredInstance, b: DiscoveredInstance): number {
  return a.hostname.localeCompare(b.hostname) || a.id.localeCompare(b.id);
}

/**
 * The dashboard addresses of a discovered instance, in preference order: its `.local` name and
 * its IP addresses (link-local ones excluded, §7.2.4), all with the port of the server's `url`,
 * which already ignores Agama's wrongly announced 433 (A4). With `preferIp`, IPv4 addresses come
 * before the name; IPv6 addresses always come last.
 */
export function discoveredUrls(instance: DiscoveredInstance, preferIp: boolean): string[] {
  const named = normalizeAddress(instance.url);
  const port = named.ok ? new URL(named.url).port : "";
  const suffix = port ? `:${port}` : "";
  const ipv4: string[] = [];
  const ipv6: string[] = [];
  for (const { address, scope } of instance.addresses) {
    if (scope === "link-local" || isLinkLocal(address) || address.includes("%")) continue;
    const ip = normalizeAddress(
      `https://${address.includes(":") ? `[${address}]` : address}${suffix}`,
    );
    if (!ip.ok) continue;
    (ip.kind === "ipv6" ? ipv6 : ipv4).push(ip.url);
  }
  const name = named.ok ? [named.url] : [];
  const ordered = preferIp ? [...ipv4, ...name, ...ipv6] : [...name, ...ipv4, ...ipv6];
  return [...new Set(ordered)];
}

const isIp = (url: string) => {
  const kind = hostKind(hostOf(url));
  return kind === "ipv4" || kind === "ipv6";
};

/**
 * The registered instance a discovered one is (§7.9.2): the one with one of its IP addresses
 * (with the port rule of {@link discoveredUrls}), else, by its name, one whose IP addresses are not
 * known yet. A `.local` name is not stable: another machine may take it, and the instance may get
 * a new one while it runs. So a name only decides for instances that cannot be told by IP.
 */
export function matchDiscovered(
  discovered: DiscoveredInstance,
  instances: readonly Instance[],
): Instance | undefined {
  const urls = discoveredUrls(discovered, false);
  const ips = new Set(urls.filter(isIp));
  const names = new Set(urls.filter((url) => !isIp(url)));
  return (
    instances.find((instance) => instance.addresses.some((a) => ips.has(a.url))) ??
    instances.find(
      (instance) =>
        !instance.addresses.some((a) => !a.stale && isIp(a.url)) &&
        instance.addresses.some((a) => names.has(a.url)),
    )
  );
}

/** Whether a discovered instance is already registered (see {@link matchDiscovered}). */
export function isDiscoveredRegistered(
  discovered: DiscoveredInstance,
  instances: readonly Instance[],
): boolean {
  return matchDiscovered(discovered, instances) !== undefined;
}

/**
 * The active discovered instances that are not registered yet: they are added automatically
 * (§7.9.2). Stale ones, which may be switched off, are not.
 */
export function unregisteredDiscovered(
  discovered: readonly DiscoveredInstance[],
  instances: readonly Instance[],
): DiscoveredInstance[] {
  return discovered.filter((d) => d.state === "active" && !isDiscoveredRegistered(d, instances));
}

/**
 * The current `.local` names of the registered instances (§7.9.2), by instance id: the names the
 * discovery server announces now for its active entries, as URLs with the port rule of
 * {@link discoveredUrls}. These are the only names the dashboard shows. An instance in the map is
 * listed by the server: it cannot be removed while it is, because it would be added again at once.
 */
export function currentNames(
  discovered: readonly DiscoveredInstance[],
  instances: readonly Instance[],
): Map<string, string[]> {
  const names = new Map<string, string[]>();
  for (const d of discovered) {
    if (d.state !== "active") continue;
    const instance = matchDiscovered(d, instances);
    if (!instance) continue;
    const list = names.get(instance.id) ?? [];
    for (const url of discoveredUrls(d, false)) {
      if (hostKind(hostOf(url)) === "mdns" && !list.includes(url)) list.push(url);
    }
    names.set(instance.id, list);
  }
  return names;
}

/** The registered instances that the discovery server currently lists as active (§7.9.2). */
export function discoveredInstanceIds(
  discovered: readonly DiscoveredInstance[],
  instances: readonly Instance[],
): Set<string> {
  return new Set(currentNames(discovered, instances).keys());
}

export type NormalizedDiscoveryAddress = { ok: true; url: string } | { ok: false; error: string };

/**
 * The discovery server address setting: `http://localhost:<port>` or `http://127.0.0.1:<port>`.
 * The scheme may be left out. Only these hosts are allowed by the CSP (§9.1); the server runs on
 * the operator's computer.
 */
export function normalizeDiscoveryAddress(input: string): NormalizedDiscoveryAddress {
  let text = input.trim();
  if (text === "") return { ok: false, error: t("Enter the address of the discovery server.") };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: t("Invalid address.") };
  }
  if (url.protocol !== "http:") {
    return { ok: false, error: t("Use http://, the discovery server does not use HTTPS.") };
  }
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    return {
      ok: false,
      error: t("Use localhost or 127.0.0.1: the discovery server runs on this computer."),
    };
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    return { ok: false, error: t("Enter only the host and the port, without a path.") };
  }
  if (!url.port)
    return { ok: false, error: t("Add the port, e.g. %s.", DEFAULT_DISCOVERY_ADDRESS) };
  return { ok: true, url: url.origin };
}

/** The command that starts the server for this address (agama-discovery-server §9.1, §10.4). */
export function discoveryCommand(address: string): string {
  const port = new URL(address).port;
  const flags = port && port !== DEFAULT_DISCOVERY_PORT ? ` --port ${port}` : "";
  return `npx agama-discovery-server@latest${flags}`;
}
