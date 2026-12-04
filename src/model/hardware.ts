/** `GET /api/system` → hardware summary (SPECIFICATION.md §2.1, §7.5). Every field is optional. */
import type { SystemInfo } from "../api/types";

export interface DiskSummary {
  name: string;
  sizeBytes?: number;
  model?: string;
  vendor?: string;
  bus?: string;
}

export interface NicSummary {
  name: string;
  type: string;
  mac?: string;
  addresses: string[];
  state?: string;
}

export interface HardwareSummary {
  model?: string;
  cpu?: string;
  memoryBytes?: number;
  /** undefined: not known yet (storage is probed only after a product is selected, §7.5) */
  disks?: DiskSummary[];
  nics: NicSummary[];
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
const str = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);
const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function assign<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined) {
  if (value !== undefined) target[key] = value;
}

export function toHardwareSummary(system: SystemInfo): HardwareSummary {
  const hardware = obj(system["hardware"]) ?? {};
  const summary: HardwareSummary = { nics: [] };
  assign(summary, "model", str(hardware["model"]));
  assign(summary, "cpu", str(hardware["cpu"]));
  assign(summary, "memoryBytes", num(hardware["memory"]));

  const storage = obj(system["storage"]);
  if (storage) {
    summary.disks = list(storage["devices"])
      .map(obj)
      .filter((d): d is Json => d !== undefined && d["class"] === "drive")
      .map((device) => {
        const block = obj(device["block"]) ?? {};
        const drive = obj(device["drive"]) ?? {};
        const disk: DiskSummary = { name: str(device["name"]) ?? "?" };
        assign(disk, "sizeBytes", num(block["size"]));
        assign(disk, "model", str(drive["model"]));
        assign(disk, "vendor", str(drive["vendor"]));
        assign(disk, "bus", str(drive["bus"]));
        return disk;
      });
  }

  const network = obj(system["network"]) ?? {};
  summary.nics = list(network["devices"])
    .map(obj)
    .filter((d): d is Json => d !== undefined && d["type"] !== "loopback")
    .map((device) => {
      const nic: NicSummary = {
        name: str(device["name"]) ?? "?",
        type: str(device["type"]) ?? "unknown",
        addresses: list(obj(device["ipConfig"])?.["addresses"]).filter(
          (a): a is string => typeof a === "string",
        ),
      };
      assign(nic, "mac", str(device["macAddress"]));
      assign(nic, "state", str(device["state"]));
      return nic;
    });
  return summary;
}

/** The current host name (`hostname.hostname`, §2.1). */
export function hostnameOf(system: SystemInfo): string | undefined {
  return str(obj(system["hostname"])?.["hostname"]);
}

const UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];

/** Binary units: `4 GiB`, `1.5 TiB` (§7.5). */
export function formatBytes(bytes: number): string {
  const round = (value: number, unit: number) =>
    value >= 10 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  let value = bytes;
  let unit = 0;
  // Rounding can reach the next unit: 1023.9 KiB is "1 MiB", not "1024 KiB".
  while (round(value, unit) >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${round(value, unit)} ${UNITS[unit]}`;
}

/** The device type as Agama reports it, starting with a capital letter: `Ethernet`. */
export const nicTypeLabel = (type: string): string => type.charAt(0).toUpperCase() + type.slice(1);

/** The network interfaces by type, in order of appearance: `2 × Ethernet, 1 × Wireless` (§7.5). */
export function formatNics(nics: readonly NicSummary[]): string {
  if (nics.length === 0) return "–";
  const groups = new Map<string, number>();
  for (const { type } of nics) {
    const label = nicTypeLabel(type);
    groups.set(label, (groups.get(label) ?? 0) + 1);
  }
  return [...groups].map(([type, count]) => `${count} × ${type}`).join(", ");
}

/** `1 × 32 GiB`, or `3 disks: 2 × 512 GiB, 1 × 1 TiB` (§7.5). */
export function formatDisks(disks: readonly DiskSummary[]): string {
  if (disks.length === 0) return "–";
  const groups = new Map<string, number>();
  for (const disk of disks) {
    const size = disk.sizeBytes === undefined ? "?" : formatBytes(disk.sizeBytes);
    groups.set(size, (groups.get(size) ?? 0) + 1);
  }
  const parts = [...groups].map(([size, count]) => `${count} × ${size}`);
  return disks.length === 1 ? (parts[0] ?? "–") : `${disks.length} disks: ${parts.join(", ")}`;
}
