import { describe, expect, it } from "vitest";
import installEvents from "../../tests/mock-agama/fixtures/recordings/install.events.json";
import installStatus from "../../tests/mock-agama/fixtures/recordings/install.status.json";
import type { AgamaEvent, Issue, Status } from "../api/types";
import {
  applyStatusEvent,
  deriveInstanceStatus,
  isStatusEvent,
  loadBlocker,
  overallProgress,
} from "./status";

const configuring: Status = { stage: "configuring", tasks: [], progresses: [] };
const issue: Issue = { scope: "users", description: "Set the root password" };
const task = { id: 1, name: "probe", description: "Probing storage", scope: "storage" };

/** Tasks come in arbitrary order in GET /api/status (fixtures/README.md). */
const normalized = (status: Status) =>
  JSON.stringify({ ...status, tasks: [...status.tasks].sort((a, b) => a.id - b.id) });

describe("deriveInstanceStatus (§7.4)", () => {
  it("evaluates the rows in order", () => {
    expect(deriveInstanceStatus(configuring, [], [{ id: 1, text: "?" }])).toEqual({
      kind: "waitingForInput",
      questions: 1,
    });
    expect(
      deriveInstanceStatus(configuring, [], [{ id: 1, text: "?", answer: { action: "yes" } }]),
    ).toEqual({
      kind: "readyToInstall",
    });
    expect(deriveInstanceStatus({ ...configuring, tasks: [task] }, [issue], [])).toMatchObject({
      kind: "busy",
    });
    // No product: before the other issues, whatever its (translated) description
    const noProduct: Issue = { scope: "manager", class: "noProduct", description: "Ingen produkt" };
    expect(deriveInstanceStatus(configuring, [issue, noProduct], [])).toEqual({
      kind: "productNotSelected",
    });
    expect(deriveInstanceStatus({ ...configuring, tasks: [task] }, [noProduct], [])).toMatchObject({
      kind: "busy",
    });
    expect(deriveInstanceStatus(configuring, [issue], [])).toEqual({
      kind: "notConfigured",
      issues: [issue],
    });
    expect(deriveInstanceStatus({ ...configuring, stage: "finished" }, [], [])).toEqual({
      kind: "installed",
    });
    expect(deriveInstanceStatus({ ...configuring, stage: "failed" }, [], [])).toEqual({
      kind: "failed",
    });
    expect(deriveInstanceStatus({ ...configuring, stage: "other" }, [], [])).toEqual({
      kind: "unknownStage",
      stage: "other",
    });
  });

  it("computes the overall progress like the Agama UI", () => {
    const status: Status = {
      stage: "installing",
      tasks: [],
      progresses: [
        { scope: "manager", size: 3, index: 2, step: "Install software" },
        { scope: "software", size: 980, index: 412, step: "Installing kernel" },
      ],
    };
    // Step 2 of 3, and 411 of 980 packages done in it: (1 + 411/980) / 3
    expect(overallProgress(status)).toEqual({
      percent: 47,
      step: "Install software",
      detail: "Installing kernel",
    });
    expect(overallProgress({ ...status, progresses: [] }).percent).toBeNull();
    const manager = { scope: "manager", size: 3, index: 2, step: "Install software" };
    const software = (index: number) => ({
      stage: "installing" as const,
      tasks: [],
      progresses: [manager, { scope: "software", size: 1738, index, step: "" }],
    });
    // From 33 % to 67 %, linearly with the packages
    expect(overallProgress({ ...status, progresses: [manager] }).percent).toBe(33);
    expect(overallProgress(software(1)).percent).toBe(33);
    expect(overallProgress(software(870)).percent).toBe(50);
    expect(overallProgress(software(1738)).percent).toBe(67);
    expect(overallProgress(software(1739)).percent).toBe(67);
    // Storage within the first step; an empty one counts as not started
    const storage = (index: number, size: number) => ({
      ...status,
      progresses: [
        { scope: "manager", size: 3, index: 1, step: "Prepare the system" },
        { scope: "storage", size, index, step: "Preparing the storage devices" },
      ],
    });
    expect(overallProgress(storage(2, 3)).percent).toBe(11);
    expect(overallProgress(storage(1, 0)).percent).toBe(0);
    expect(overallProgress({ ...status, stage: "finished" }).percent).toBe(100);
  });
});

describe("applyStatusEvent (§7.7.3)", () => {
  it("rebuilds every recorded GET /api/status snapshot from the install events", () => {
    let status = configuring;
    const reached = new Set([normalized(status)]);
    for (const { event } of installEvents as { event: AgamaEvent }[]) {
      if (!isStatusEvent(event)) continue;
      status = applyStatusEvent(status, event);
      reached.add(normalized(status));
    }
    const missing = (installStatus as { status: Status }[]).filter(
      ({ status: snapshot }) => !reached.has(normalized(snapshot)),
    );
    expect(missing).toEqual([]);
    expect(status).toEqual({ stage: "finished", tasks: [], progresses: [] });
    expect(deriveInstanceStatus(status, [], [])).toEqual({ kind: "installed" });
  });

  it("is idempotent and returns the same object when nothing changes", () => {
    const added = applyStatusEvent(configuring, { type: "TaskAdded", task });
    expect(applyStatusEvent(added, { type: "TaskAdded", task }).tasks).toHaveLength(1);
    const finished = applyStatusEvent(added, { type: "TaskFinished", task });
    expect(finished.tasks).toEqual([]);
    expect(applyStatusEvent(finished, { type: "TaskFinished", task })).toBe(finished);
    expect(applyStatusEvent(configuring, { type: "StageChanged", stage: "configuring" })).toBe(
      configuring,
    );
    expect(applyStatusEvent(configuring, { type: "ProgressFinished", scope: "manager" })).toBe(
      configuring,
    );
    expect(applyStatusEvent(configuring, { type: "TaskAdded", task: { bogus: true } })).toBe(
      configuring,
    );
    expect(isStatusEvent({ type: "IssuesChanged" })).toBe(false);
  });
});

describe("loadBlocker (§7.8.5)", () => {
  const status = (stage: string): Status => ({ stage, tasks: [], progresses: [] });

  it("allows loading while configuring, and for unknown stages", () => {
    expect(loadBlocker("connected", status("configuring"))).toBeUndefined();
    expect(loadBlocker("connected", status("somethingNew"))).toBeUndefined();
  });

  it.each([
    ["needsLogin", status("configuring"), "Not connected"],
    ["reconnecting", status("configuring"), "Not connected"],
    ["connected", undefined, "The status is not known yet"],
    ["connected", status("installing"), "The installation is running"],
    ["connected", status("finished"), "The installation has finished"],
    ["connected", status("failed"), "The installation failed"],
  ] as const)("blocks %s / %j", (state, value, reason) => {
    expect(loadBlocker(state, value)).toBe(reason);
  });
});
