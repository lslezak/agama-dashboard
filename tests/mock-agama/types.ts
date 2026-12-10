/** Agama HTTP API v2 types, as far as the mock needs them (SPECIFICATION.md §2.1, §2.4). */

export type JsonObject = Record<string, unknown>;

export interface Task {
  id: number;
  name: string;
  description: string;
  scope: string;
}

export interface Progress {
  scope: string;
  size: number;
  steps: string[];
  step: string;
  /** 1-based */
  index: number;
}

export interface Status {
  /** "configuring" | "installing" | "finished" | "failed"; unknown values must be tolerated */
  stage: string;
  tasks: Task[];
  progresses: Progress[];
}

export interface Issue {
  scope: string;
  class: string;
  description: string;
  [key: string]: unknown;
}

export interface Question {
  id: number;
  class: string;
  text: string;
  /** Present once answered (also for auto-answered questions). Answered questions stay listed. */
  answer?: unknown;
  [key: string]: unknown;
}

/** A WebSocket event: JSON with a `type` tag (`agama-utils/src/api/event.rs`). */
export interface AgamaEvent {
  type: string;
  [key: string]: unknown;
}

/** One recorded event, `t` milliseconds after the first event of its recording. */
export interface RecordedEvent {
  t: number;
  event: AgamaEvent;
}

/** Everything the mock serves through the REST API. */
export interface MockState {
  status: Status;
  system: JsonObject;
  config: JsonObject;
  extendedConfig: JsonObject;
  /** `GET /api/private/storage_model`; `null` until a product is selected, like Agama */
  storageModel: JsonObject | null;
  issues: Issue[];
  questions: Question[];
  /** `null` → `GET /api/proposal` answers 404 */
  proposal: JsonObject | null;
}

export type PresetName = "initial" | "product" | "ready" | "finished";
export type RecordingName = "select-product" | "set-root-password" | "install";

/** How the server behaves towards non-control requests. */
export type Mode =
  /** normal operation */
  | "normal"
  /** answers nothing and sends no events, but keeps every connection open (dead peer) */
  | "hang"
  /** the installer is gone (for example after a reboot): every connection is dropped */
  | "down";
