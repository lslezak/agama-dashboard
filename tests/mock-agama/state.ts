import { isDeepStrictEqual } from "node:util";
import type {
  AgamaEvent,
  Issue,
  JsonObject,
  MockState,
  Progress,
  RecordedEvent,
  Task,
} from "./types.ts";

export function clone<T>(value: T): T {
  return structuredClone(value);
}

/** Deep merge as done by `PATCH /api/config {"update": …}`: objects merge, everything else replaces. */
export function mergeConfig(base: JsonObject, update: JsonObject): JsonObject {
  const result: JsonObject = { ...base };
  for (const [key, value] of Object.entries(update)) {
    const current = result[key];
    result[key] =
      isPlainObject(current) && isPlainObject(value) ? mergeConfig(current, value) : value;
  }
  return result;
}

export function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function changedKeys(a: JsonObject | null, b: JsonObject | null): string[] {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].filter((key) => !isDeepStrictEqual(a?.[key], b?.[key]));
}

function issueScopes(issues: Issue[]): Map<string, Issue[]> {
  const map = new Map<string, Issue[]>();
  for (const issue of issues) map.set(issue.scope, [...(map.get(issue.scope) ?? []), issue]);
  return map;
}

/**
 * The events Agama would send for a state change, in a realistic order. All of them are sent as
 * one burst. Used when tests or scenarios set the state directly.
 */
export function deriveEvents(prev: MockState, next: MockState): AgamaEvent[] {
  const events: AgamaEvent[] = [];

  // Tasks: added, started, finished (with the number remaining, as Agama does).
  const prevTasks = new Map(prev.status.tasks.map((task) => [task.id, task]));
  const nextTasks = new Map(next.status.tasks.map((task) => [task.id, task]));
  for (const task of next.status.tasks) {
    if (!prevTasks.has(task.id))
      events.push({ type: "TaskAdded", task }, { type: "TaskStarted", task });
  }

  for (const progress of next.status.progresses) {
    const before = prev.status.progresses.find((p) => p.scope === progress.scope);
    if (!isDeepStrictEqual(before, progress)) events.push({ type: "ProgressChanged", progress });
  }
  for (const progress of prev.status.progresses) {
    if (!next.status.progresses.some((p) => p.scope === progress.scope)) {
      events.push({ type: "ProgressFinished", scope: progress.scope });
    }
  }

  for (const scope of changedKeys(prev.system, next.system))
    events.push({ type: "SystemChanged", scope });
  for (const scope of changedKeys(prev.config, next.config))
    events.push({ type: "ConfigChanged", scope });
  for (const scope of changedKeys(prev.proposal, next.proposal)) {
    events.push({ type: "ProposalChanged", scope });
  }

  const prevIssues = issueScopes(prev.issues);
  const nextIssues = issueScopes(next.issues);
  for (const scope of new Set([...prevIssues.keys(), ...nextIssues.keys()])) {
    if (!isDeepStrictEqual(prevIssues.get(scope), nextIssues.get(scope))) {
      events.push({ type: "IssuesChanged", scope });
    }
  }

  for (const question of next.questions) {
    const before = prev.questions.find((q) => q.id === question.id);
    if (!before) events.push({ type: "QuestionAdded", id: question.id });
    if (question.answer !== undefined && before?.answer === undefined) {
      events.push({ type: "QuestionAnswered", id: question.id });
    }
  }

  const finished = prev.status.tasks.filter((task) => !nextTasks.has(task.id));
  finished.forEach((task, index) => {
    const remaining = next.status.tasks.length + finished.length - index - 1;
    events.push({ type: "TaskFinished", task, remaining });
  });

  if (prev.status.stage !== next.status.stage) {
    events.push({ type: "StageChanged", stage: next.status.stage });
  }
  return events;
}

/**
 * Applies one recorded event to the state, so that REST answers match what the event announced.
 * Status events carry their data. For scope-only events (`IssuesChanged`, `ProposalChanged`,
 * `SystemChanged`, `ConfigChanged`) the data of that scope is copied from `target`, the state the
 * recording ends in.
 */
export function applyEvent(state: MockState, event: AgamaEvent, target: MockState): void {
  const status = state.status;
  switch (event.type) {
    case "StageChanged":
      status.stage = event["stage"] as string;
      break;
    case "TaskAdded":
      status.tasks.push(event["task"] as Task);
      break;
    case "TaskFinished": {
      const finished = event["task"] as Task;
      status.tasks = status.tasks.filter((task) => task.id !== finished.id);
      break;
    }
    case "ProgressChanged": {
      // Updated in place, like Agama: the REST order of progresses follows their first event.
      const progress = event["progress"] as Progress;
      const index = status.progresses.findIndex((p) => p.scope === progress.scope);
      if (index < 0) status.progresses.push(progress);
      else status.progresses[index] = progress;
      break;
    }
    case "ProgressFinished":
      status.progresses = status.progresses.filter((p) => p.scope !== event["scope"]);
      break;
    case "IssuesChanged": {
      const scope = event["scope"] as string;
      state.issues = [
        ...state.issues.filter((issue) => issue.scope !== scope),
        ...target.issues.filter((issue) => issue.scope === scope),
      ];
      break;
    }
    case "ProposalChanged":
      state.proposal = copyScope(state.proposal ?? {}, target.proposal ?? {}, event["scope"]);
      break;
    case "SystemChanged":
      state.system = copyScope(state.system, target.system, event["scope"]);
      break;
    case "ConfigChanged":
      state.config = copyScope(state.config, target.config, event["scope"]);
      break;
    case "QuestionAdded": {
      const id = event["id"] as number;
      if (!state.questions.some((q) => q.id === id)) {
        state.questions.push({
          id,
          class: "storage.luks_activation",
          text: "Encrypted device found",
        });
      }
      break;
    }
    case "QuestionAnswered":
      for (const question of state.questions) {
        if (question.id === event["id"]) question.answer = { action: "skip" };
      }
      // The asking service deletes the question right after reading the answer.
      state.questions = state.questions.filter((q) => q.id !== event["id"]);
      break;
    default:
      // TaskStarted and unknown events do not change the REST view.
      break;
  }
}

function copyScope(current: JsonObject, target: JsonObject, scope: unknown): JsonObject {
  if (typeof scope !== "string") return current;
  const result = { ...current };
  if (scope in target) result[scope] = clone(target[scope]);
  else delete result[scope];
  return result;
}

/**
 * Removes question events from a recording and closes the time gap they caused (the recorded LUKS
 * question blocked storage probing for about 60 s until it was answered).
 */
export function withoutQuestions(recording: RecordedEvent[]): RecordedEvent[] {
  const added = recording.find((r) => r.event.type === "QuestionAdded");
  const answered = recording.find((r) => r.event.type === "QuestionAnswered");
  const gap = added && answered ? answered.t - added.t : 0;
  return recording
    .filter((r) => r.event.type !== "QuestionAdded" && r.event.type !== "QuestionAnswered")
    .map((r) => (answered && r.t >= answered.t ? { ...r, t: r.t - gap } : r));
}

/** Issues derived from a configuration, matching the recorded ones. */
export function computeIssues(config: JsonObject, recorded: Issue[]): Issue[] {
  const product = config["product"];
  const root = config["root"];
  const hasProduct = isPlainObject(product) && typeof product["id"] === "string";
  const hasAuth =
    (isPlainObject(root) &&
      (typeof root["password"] === "string" || typeof root["sshPublicKey"] === "string")) ||
    isPlainObject(config["user"]);
  return recorded.filter(
    (issue) =>
      !(issue.class === "noProduct" && hasProduct) && !(issue.class === "noAuth" && hasAuth),
  );
}
