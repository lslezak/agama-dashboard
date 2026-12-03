import { describe, expect, it } from "vitest";
import ready from "../../tests/mock-agama/fixtures/preset-ready.json";
import system from "../../tests/mock-agama/fixtures/system.product.json";
import type { Issue } from "../api/types";
import {
  countStatuses,
  diskLabel,
  finishBlocker,
  installationSteps,
  installBlocker,
  productName,
  statusSummaryText,
  storageSummary,
} from "./installation";
import type { InstanceStatus } from "./status";

describe("installBlocker (§7.7.1)", () => {
  const issue: Issue = { scope: "users", class: "noAuth", description: "No root password" };

  it("allows only readyToInstall", () => {
    expect(installBlocker("connected", { kind: "readyToInstall" })).toBeUndefined();
  });

  it.each<[Parameters<typeof installBlocker>[0], InstanceStatus | undefined, string]>([
    ["needsLogin", { kind: "readyToInstall" }, "Not logged in"],
    ["unreachableOrUntrusted", { kind: "readyToInstall" }, "Not connected"],
    ["connected", undefined, "The status is not known yet"],
    ["connected", { kind: "busy", tasks: [] }, "The installer is busy"],
    ["connected", { kind: "notConfigured", issues: [issue] }, "The configuration has 1 issues"],
    ["connected", { kind: "waitingForInput", questions: 1 }, "The installer is waiting for input"],
    [
      "connected",
      { kind: "installing", progress: { percent: 5, step: "" } },
      "The installation is running",
    ],
    ["connected", { kind: "installed" }, "The system is already installed"],
    ["connected", { kind: "failed" }, "The installation failed"],
    ["connected", { kind: "unknownStage", stage: "x" }, 'Unknown stage "x"'],
  ])("blocks %s / %j", (state, status, reason) => {
    expect(installBlocker(state, status)).toBe(reason);
  });

  it("allows finishing only when installed (§7.7.2)", () => {
    expect(finishBlocker("connected", { kind: "installed" })).toBeUndefined();
    expect(finishBlocker("connected", { kind: "readyToInstall" })).toBe(
      "The installation has not finished",
    );
    expect(finishBlocker("loginFailed", { kind: "installed" })).toBe("Not logged in");
  });
});

describe("storageSummary (§7.7.1)", () => {
  it("lists destructive actions and the affected drives of the recorded proposal", () => {
    const summary = storageSummary(ready.proposal, system);
    expect(summary).toEqual({
      deletions: [
        "Delete partition /dev/sda1 (512.00 MiB)",
        "Delete partition /dev/sda2 (63.50 GiB)",
        "Delete GPT on /dev/sda",
      ],
      shrinks: [],
      disks: [{ name: "/dev/sda", sizeBytes: 68719476736 }],
    });
    expect(summary?.disks.map(diskLabel)).toEqual(["/dev/sda (64 GiB)"]);
  });

  it("maps logical volumes through their volume group, and keeps unknown devices", () => {
    const lvmSystem = {
      storage: {
        devices: [
          { sid: 1, name: "/dev/vda", class: "drive", partitions: [{ sid: 2 }] },
          {
            sid: 3,
            name: "/dev/vdb",
            class: "drive",
            block: { size: 1024 },
            filesystem: { sid: 4 },
          },
          {
            sid: 10,
            name: "/dev/system",
            class: "volumeGroup",
            physicalVolumes: [2, { sid: 3 }],
            logicalVolumes: [{ sid: 11, filesystem: { sid: 12 } }],
          },
        ],
      },
    };
    const proposal = {
      storage: {
        actions: [
          { device: 12, delete: true, text: "Delete /dev/system/root" },
          { device: 12, delete: true, subvol: true, text: "Delete subvolume @/home" },
          { device: 99, delete: true, text: "Delete something new" },
          { device: 4, resize: true, text: "Shrink /dev/vdb" },
          { device: 77, delete: true },
          { device: 1, text: "Create GPT on /dev/vda" },
        ],
      },
    };
    expect(storageSummary(proposal, lvmSystem)).toEqual({
      deletions: ["Delete /dev/system/root", "Delete something new", "Device 77"],
      shrinks: ["Shrink /dev/vdb"],
      disks: [{ name: "/dev/vda" }, { name: "/dev/vdb", sizeBytes: 1024 }],
    });
  });

  it("is undefined without storage actions", () => {
    expect(storageSummary(undefined, system)).toBeUndefined();
    expect(storageSummary({ storage: {} }, undefined)).toBeUndefined();
    expect(storageSummary({ storage: { actions: [{ device: 1, delete: true }] } }, {})).toEqual({
      deletions: ["Device 1"],
      shrinks: [],
      disks: [],
    });
  });
});

describe("installation details", () => {
  it("names the selected product", () => {
    expect(productName(ready.config, system)).toBe("openSUSE Tumbleweed");
    expect(productName({ product: { id: "Other" } }, system)).toBe("Other");
    expect(productName({}, system)).toBeUndefined();
  });

  it("summarises the instances (§7.7.2)", () => {
    const counts = countStatuses([
      { kind: "installing", progress: { percent: 1, step: "" } },
      { kind: "installing", progress: { percent: 2, step: "" } },
      { kind: "installed" },
      { kind: "failed" },
      { kind: "readyToInstall" },
      undefined,
    ]);
    expect(counts).toEqual({ installing: 2, installed: 1, failed: 1 });
    expect(statusSummaryText(counts)).toBe("2 installing · 1 installed · 1 failed");
    expect(statusSummaryText({ installing: 0, installed: 3, failed: 0 })).toBe("3 installed");
    expect(statusSummaryText({ installing: 0, installed: 0, failed: 0 })).toBeUndefined();
  });
});

describe("installationSteps (§7.7.2)", () => {
  const manager = {
    scope: "manager",
    size: 3,
    steps: ["Prepare", "Install software", "Configure"],
    step: "Install software",
    index: 2,
  };

  it("marks done, current and pending steps", () => {
    expect(
      installationSteps({ stage: "installing", tasks: [], progresses: [manager] }).map(
        (s) => s.state,
      ),
    ).toEqual(["done", "current", "pending"]);
    expect(
      installationSteps({ stage: "finished", tasks: [], progresses: [manager] }).map(
        (s) => s.state,
      ),
    ).toEqual(["done", "done", "done"]);
  });

  it("is empty before installing or without a manager progress", () => {
    expect(installationSteps({ stage: "configuring", tasks: [], progresses: [manager] })).toEqual(
      [],
    );
    expect(installationSteps({ stage: "installing", tasks: [], progresses: [] })).toEqual([]);
    expect(installationSteps(undefined)).toEqual([]);
  });
});
