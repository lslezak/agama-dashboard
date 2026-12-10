import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  Issue,
  JsonObject,
  MockState,
  PresetName,
  Question,
  RecordedEvent,
  RecordingName,
  Status,
} from "./types.ts";

/** Fixtures recorded from a live Agama instance; see fixtures/README.md. */
const FIXTURES_DIR = join(import.meta.dirname, "fixtures");

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, relativePath), "utf8")) as T;
}

interface PresetFile {
  status: Status;
  config: JsonObject;
  issues: Issue[];
  questions: Question[];
  proposal: JsonObject | null;
}

/** A complete, independent copy of a recorded state. */
export function loadPreset(name: PresetName): MockState {
  const preset = readJson<PresetFile>(`preset-${name}.json`);
  // Selecting a product changes /api/system (adds storage, bootloader), the extended config and
  // the storage model (null before).
  const stage = name === "initial" ? "initial" : "product";
  return {
    ...preset,
    system: readJson<JsonObject>(`system.${stage}.json`),
    extendedConfig: readJson<JsonObject>(`extended_config.${stage}.json`),
    storageModel: stage === "initial" ? null : readJson<JsonObject>("storage_model.json"),
  };
}

export function loadRecording(name: RecordingName): RecordedEvent[] {
  return readJson<RecordedEvent[]>(`recordings/${name}.events.json`);
}

export const PRESET_NAMES: readonly PresetName[] = ["initial", "product", "ready", "finished"];
export const RECORDING_NAMES: readonly RecordingName[] = [
  "select-product",
  "set-root-password",
  "install",
];
