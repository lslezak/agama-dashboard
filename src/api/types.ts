/**
 * The subset of Agama's HTTP API v2 the dashboard uses (SPECIFICATION.md §2.1, §2.4), with runtime
 * guards. Unknown stages, scopes and event types are tolerated (§7.4.1).
 */

export type Stage = "configuring" | "installing" | "finished" | "failed" | (string & {});

export interface Task {
  id: number;
  name: string;
  description: string;
  scope: string;
}

export interface Progress {
  scope: string;
  size: number;
  steps?: string[];
  step: string;
  /** 1-based */
  index: number;
}

export interface Status {
  stage: Stage;
  tasks: Task[];
  progresses: Progress[];
}

export interface Issue {
  scope: string;
  class?: string;
  description: string;
}

export interface Question {
  id: number;
  class?: string;
  text: string;
  answer?: unknown;
}

/** A WebSocket message: a JSON object with a `type` (agama-utils/src/api/event.rs). */
export interface AgamaEvent {
  type: string;
  [key: string]: unknown;
}

/** `GET /api/system` is large and loosely typed; only the parts used are read, defensively. */
export type SystemInfo = Record<string, unknown>;

/** A JSON object, e.g. the configuration of `GET /api/config` */
export type JsonObject = Record<string, unknown>;

/** `POST /api/action {"finish": …}` after the installation (§7.7.2) */
export type FinishAction = "reboot" | "poweroff" | "halt";

/** How a profile is loaded (§7.8.5, step 3): merged like `agama config load`, or replacing all. */
export type LoadMode = "merge" | "replace";

export function isJsonObject(value: unknown): value is JsonObject {
  return isObject(value);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function isTask(value: unknown): value is Task {
  return (
    isObject(value) &&
    typeof value["id"] === "number" &&
    typeof value["name"] === "string" &&
    typeof value["description"] === "string" &&
    typeof value["scope"] === "string"
  );
}

export function isProgress(value: unknown): value is Progress {
  return (
    isObject(value) &&
    typeof value["scope"] === "string" &&
    typeof value["size"] === "number" &&
    typeof value["step"] === "string" &&
    typeof value["index"] === "number" &&
    (value["steps"] === undefined || Array.isArray(value["steps"]))
  );
}

export function isStatus(value: unknown): value is Status {
  return (
    isObject(value) &&
    typeof value["stage"] === "string" &&
    Array.isArray(value["tasks"]) &&
    value["tasks"].every(isTask) &&
    Array.isArray(value["progresses"]) &&
    value["progresses"].every(isProgress)
  );
}

export function isIssueList(value: unknown): value is Issue[] {
  return (
    Array.isArray(value) &&
    value.every(
      (issue) =>
        isObject(issue) &&
        typeof issue["scope"] === "string" &&
        typeof issue["description"] === "string",
    )
  );
}

export function isQuestionList(value: unknown): value is Question[] {
  return (
    Array.isArray(value) &&
    value.every((q) => isObject(q) && typeof q["id"] === "number" && typeof q["text"] === "string")
  );
}

export function isSystemInfo(value: unknown): value is SystemInfo {
  return isObject(value);
}

export function isAgamaEvent(value: unknown): value is AgamaEvent {
  return isObject(value) && typeof value["type"] === "string";
}
