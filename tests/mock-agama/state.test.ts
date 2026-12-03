import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPreset, loadRecording } from "./fixtures.ts";
import { applyEvent, clone } from "./state.ts";
import type { Status } from "./types.ts";

const statusTimeline = JSON.parse(
  readFileSync(join(import.meta.dirname, "fixtures/recordings/install.status.json"), "utf8"),
) as { t: number; status: Status }[];

/** Tasks in GET /api/status come in arbitrary order (fixtures/README.md): compare them by id. */
const normalized = (status: Status) =>
  JSON.stringify({ ...status, tasks: [...status.tasks].sort((a, b) => a.id - b.id) });

describe("applyEvent", () => {
  it("rebuilds every recorded GET /api/status snapshot from the install events", () => {
    const state = loadPreset("ready");
    const target = clone(state);
    const reached = new Set([normalized(state.status)]);
    for (const { event } of loadRecording("install")) {
      applyEvent(state, event, target);
      reached.add(normalized(state.status));
    }

    const missing = statusTimeline.filter(({ status }) => !reached.has(normalized(status)));
    expect(missing).toEqual([]);
    expect(state.status).toEqual({ stage: "finished", tasks: [], progresses: [] });
  });
});
