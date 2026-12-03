/**
 * Installation (SPECIFICATION.md §7.7): when Install and the finish actions are possible, the
 * storage summary shown before installing, and the aggregate status header.
 */
import type { FinishAction, JsonObject, Status, SystemInfo } from "../api/types";
import { t } from "../utils/i18n";
import { formatBytes } from "./hardware";
import type { ConnectionState } from "./instance";
import type { InstanceStatus } from "./status";

type Json = Record<string, unknown>;

const obj = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);
const sid = (value: unknown) => (typeof value === "number" ? value : undefined);

function notConnected(state: ConnectionState): string {
  return state === "needsLogin" || state === "loginFailed"
    ? t("Not logged in")
    : t("Not connected");
}

/** Why Install is not possible now, or undefined: only `readyToInstall` may install (§7.7.1). */
export function installBlocker(
  state: ConnectionState,
  status: InstanceStatus | undefined,
): string | undefined {
  if (state !== "connected") return notConnected(state);
  switch (status?.kind) {
    case undefined:
      return t("The status is not known yet");
    case "readyToInstall":
      return undefined;
    case "busy":
      return t("The installer is busy");
    case "notConfigured":
      return t("The configuration has %s issues", status.issues.length);
    case "waitingForInput":
      return t("The installer is waiting for input");
    case "installing":
      return t("The installation is running");
    case "installed":
      return t("The system is already installed");
    case "failed":
      return t("The installation failed");
    case "unknownStage":
      return t('Unknown stage "%s"', status.stage);
  }
}

/** Why Reboot, Power off and Halt are not possible now, or undefined (§7.7.2). */
export function finishBlocker(
  state: ConnectionState,
  status: InstanceStatus | undefined,
): string | undefined {
  if (state !== "connected") return notConnected(state);
  return status?.kind === "installed" ? undefined : t("The installation has not finished");
}

/** The selected product's name (`config.product.id` → `products[].name`), or its id. */
export function productName(
  config: JsonObject,
  system: SystemInfo | undefined,
): string | undefined {
  const id = str(obj(config["product"])?.["id"]);
  if (!id) return undefined;
  const product = list(system?.["products"])
    .map(obj)
    .find((p) => p?.["id"] === id);
  return str(product?.["name"]) ?? id;
}

export interface AffectedDisk {
  name: string;
  sizeBytes?: number;
}

export interface StorageSummary {
  /** Destructive actions (`delete`, without subvolumes), with Agama's translated text */
  deletions: string[];
  /** `resize` actions: "Will be shrunk" */
  shrinks: string[];
  /** The drives the deletions touch: "All data on the following devices may be lost" */
  disks: AffectedDisk[];
}

/**
 * Maps every storage SID of the device tree (`GET /api/system`, `storage.devices[]`) to the drives
 * it lives on: a drive, its partitions and their file systems map to the drive; a volume group, its
 * logical volumes and their file systems map to the drives of its physical volumes.
 */
function drivesBySid(system: SystemInfo | undefined): Map<number, Json[]> {
  const map = new Map<number, Json[]>();
  const devices = list(obj(system?.["storage"])?.["devices"])
    .map(obj)
    .filter((d) => d !== undefined);
  const add = (device: Json | undefined, drives: Json[]) => {
    const id = sid(device?.["sid"]);
    if (id !== undefined) map.set(id, drives);
    const fs = sid(obj(device?.["filesystem"])?.["sid"]);
    if (fs !== undefined) map.set(fs, drives);
  };
  const groups: Json[] = [];
  for (const device of devices) {
    if (Array.isArray(device["physicalVolumes"])) {
      groups.push(device);
      continue;
    }
    add(device, [device]);
    for (const partition of list(device["partitions"])) add(obj(partition), [device]);
  }
  for (const group of groups) {
    const drives = [
      ...new Set(
        list(group["physicalVolumes"]).flatMap((pv) => {
          const id = sid(pv) ?? sid(obj(pv)?.["sid"]);
          return id === undefined ? [] : (map.get(id) ?? []);
        }),
      ),
    ];
    add(group, drives);
    for (const volume of list(group["logicalVolumes"])) add(obj(volume), drives);
  }
  return map;
}

/**
 * The storage part of the install confirmation (§7.7.1), or undefined if the proposal has no
 * storage actions ("No storage changes planned").
 */
export function storageSummary(
  proposal: JsonObject | undefined,
  system: SystemInfo | undefined,
): StorageSummary | undefined {
  const actions = list(obj(proposal?.["storage"])?.["actions"])
    .map(obj)
    .filter((a) => a !== undefined);
  if (actions.length === 0) return undefined;
  const drives = drivesBySid(system);
  const deleting = actions.filter((a) => a["delete"] === true && a["subvol"] !== true);
  const disks = new Map<string, AffectedDisk>();
  for (const action of deleting) {
    const id = sid(action["device"]);
    for (const drive of id === undefined ? [] : (drives.get(id) ?? [])) {
      const name = str(drive["name"]);
      if (!name || disks.has(name)) continue;
      const size = obj(drive["block"])?.["size"];
      disks.set(name, typeof size === "number" ? { name, sizeBytes: size } : { name });
    }
  }
  const text = (a: Json) => str(a["text"]) ?? t("Device %s", String(a["device"]));
  return {
    deletions: deleting.map(text),
    shrinks: actions.filter((a) => a["resize"] === true).map(text),
    disks: [...disks.values()],
  };
}

/** "/dev/sda (64 GiB)" */
export const diskLabel = (disk: AffectedDisk) =>
  disk.sizeBytes === undefined ? disk.name : `${disk.name} (${formatBytes(disk.sizeBytes)})`;

export interface StatusCounts {
  installing: number;
  installed: number;
  failed: number;
}

/** Counts for the aggregate header "2 installing · 1 installed · 1 failed" (§7.7.2). */
export function countStatuses(statuses: readonly (InstanceStatus | undefined)[]): StatusCounts {
  const counts: StatusCounts = { installing: 0, installed: 0, failed: 0 };
  for (const status of statuses) {
    if (status?.kind === "installing") counts.installing++;
    else if (status?.kind === "installed") counts.installed++;
    else if (status?.kind === "failed") counts.failed++;
  }
  return counts;
}

/** The aggregate header text, or undefined when nothing is installing, installed or failed. */
export function statusSummaryText(counts: StatusCounts): string | undefined {
  const parts = [
    counts.installing > 0 ? t("%s installing", counts.installing) : undefined,
    counts.installed > 0 ? t("%s installed", counts.installed) : undefined,
    counts.failed > 0 ? t("%s failed", counts.failed) : undefined,
  ].filter((part) => part !== undefined);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** The finish actions, in menu order (§7.7.2). */
export const FINISH_ACTIONS: readonly FinishAction[] = ["reboot", "poweroff", "halt"];

/** The finish actions with their labels (§7.7.2). */
export const FINISH_LABEL = {
  reboot: () => t("Reboot"),
  poweroff: () => t("Power off"),
  halt: () => t("Halt"),
} as const;

export interface InstallationStep {
  name: string;
  state: "done" | "current" | "pending";
}

/**
 * The manager's step list for the Progress tab (§7.7.2), like the Agama UI: steps before the
 * current one are done, all of them once the installation has finished. Empty before installing.
 */
export function installationSteps(status: Status | undefined): InstallationStep[] {
  if (!status || (status.stage !== "installing" && status.stage !== "finished")) return [];
  const manager = status.progresses.find((p) => p.scope === "manager");
  if (!manager) return [];
  const current = manager.index - 1;
  const finished = status.stage === "finished";
  return (manager.steps ?? []).map((name, index) => ({
    name,
    state: finished || index < current ? "done" : index === current ? "current" : "pending",
  }));
}
