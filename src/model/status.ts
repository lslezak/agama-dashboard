/**
 * Instance status: derived from status, issues and questions (SPECIFICATION.md §7.4), and the
 * status maintained from event payloads (§2.4, §7.7.3).
 */
import {
  isProgress,
  isTask,
  type AgamaEvent,
  type Issue,
  type Progress,
  type Question,
  type Status,
  type Task,
} from "../api/types";
import { t } from "../utils/i18n";
import type { ConnectionState } from "./instance";

export interface OverallProgress {
  /** The manager step, advanced by the progress within it; null if unknown */
  percent: number | null;
  /** manager step (translated by Agama) */
  step: string;
  /** software or storage step, if present */
  detail?: string;
}

export type InstanceStatus =
  | { kind: "busy"; tasks: Task[] }
  | { kind: "productNotSelected" }
  | { kind: "notConfigured"; issues: Issue[] }
  | { kind: "readyToInstall" }
  | { kind: "waitingForInput"; questions: number }
  | { kind: "installing"; progress: OverallProgress }
  | { kind: "installed" }
  | { kind: "failed" }
  | { kind: "unknownStage"; stage: string };

/**
 * Like the Agama UI (web/src/components/core/ProgressReport.tsx), but within a manager step the
 * percentage also follows the software or storage progress (e.g. the packages while "Install
 * software"), so it does not stand still for the longest step (SPECIFICATION.md §7.4).
 */
export function overallProgress(status: Status): OverallProgress {
  const manager = status.progresses.find((p) => p.scope === "manager");
  const sub =
    status.progresses.find((p) => p.scope === "software") ??
    status.progresses.find((p) => p.scope === "storage");
  const progress: OverallProgress = manager
    ? {
        percent:
          status.stage === "finished"
            ? 100
            : manager.size > 0
              ? Math.round(((manager.index - 1 + fraction(sub)) / manager.size) * 100)
              : null,
        step: manager.step,
      }
    : { percent: status.stage === "finished" ? 100 : null, step: "" };
  if (sub?.step) progress.detail = sub.step;
  return progress;
}

/** The completed part of a progress, 0 to 1: its steps before the current one */
function fraction(progress: Progress | undefined): number {
  if (!progress || progress.size <= 0) return 0;
  return Math.min(Math.max((progress.index - 1) / progress.size, 0), 1);
}

export const pendingQuestions = (questions: readonly Question[]) =>
  questions.filter((q) => q.answer === undefined || q.answer === null);

/**
 * The issue Agama reports while no product is selected (agama-manager `update_issues`): matched by
 * its class, because the description is translated.
 */
export const NO_PRODUCT_ISSUE = "noProduct";

/** Rows 2–9 of the §7.4 table; row 1 (connection state) is handled by the caller. */
export function deriveInstanceStatus(
  status: Status,
  issues: readonly Issue[],
  questions: readonly Question[],
): InstanceStatus {
  const pending = pendingQuestions(questions).length;
  if (pending > 0) return { kind: "waitingForInput", questions: pending };
  switch (status.stage) {
    case "installing":
      return { kind: "installing", progress: overallProgress(status) };
    case "finished":
      return { kind: "installed" };
    case "failed":
      return { kind: "failed" };
    case "configuring":
      if (status.tasks.length > 0) return { kind: "busy", tasks: status.tasks };
      // The first thing to configure, and most other issues follow from it
      if (issues.some((issue) => issue.class === NO_PRODUCT_ISSUE)) {
        return { kind: "productNotSelected" };
      }
      if (issues.length > 0) return { kind: "notConfigured", issues: [...issues] };
      return { kind: "readyToInstall" };
    default:
      return { kind: "unknownStage", stage: status.stage };
  }
}

const STATUS_EVENTS = new Set([
  "StageChanged",
  "TaskAdded",
  "TaskStarted",
  "TaskFinished",
  "ProgressChanged",
  "ProgressFinished",
]);

export function isStatusEvent(event: AgamaEvent): boolean {
  return STATUS_EVENTS.has(event.type);
}

/**
 * Applies a status event (§2.4 table). Tasks are keyed by `id`, progresses by `scope`, so every
 * operation is idempotent. Returns the same object if nothing changed.
 */
export function applyStatusEvent(status: Status, event: AgamaEvent): Status {
  switch (event.type) {
    case "StageChanged":
      return typeof event["stage"] === "string" && event["stage"] !== status.stage
        ? { ...status, stage: event["stage"] }
        : status;
    case "TaskAdded": {
      const task = event["task"];
      if (!isTask(task)) return status;
      const index = status.tasks.findIndex((t) => t.id === task.id);
      const tasks = [...status.tasks];
      if (index < 0) tasks.push(task);
      else tasks[index] = task;
      return { ...status, tasks };
    }
    case "TaskFinished": {
      const task = event["task"];
      if (!isTask(task) || !status.tasks.some((t) => t.id === task.id)) return status;
      return { ...status, tasks: status.tasks.filter((t) => t.id !== task.id) };
    }
    case "ProgressChanged": {
      const progress = event["progress"];
      if (!isProgress(progress)) return status;
      const index = status.progresses.findIndex((p) => p.scope === progress.scope);
      const progresses = [...status.progresses];
      if (index < 0) progresses.push(progress);
      else progresses[index] = progress;
      return { ...status, progresses };
    }
    case "ProgressFinished": {
      const scope = event["scope"];
      if (!status.progresses.some((p) => p.scope === scope)) return status;
      return { ...status, progresses: status.progresses.filter((p) => p.scope !== scope) };
    }
    default:
      return status;
  }
}

/**
 * Why a profile cannot be loaded into an instance now, or undefined if it can (§7.8.5, guard):
 * the instance must be connected, and its configuration cannot change once the installation has
 * started. An unknown stage is allowed; the instance answers for itself.
 */
export function loadBlocker(
  state: ConnectionState,
  status: Status | undefined,
): string | undefined {
  if (state !== "connected") return t("Not connected");
  switch (status?.stage) {
    case undefined:
      return t("The status is not known yet");
    case "installing":
      return t("The installation is running");
    case "finished":
      return t("The installation has finished");
    case "failed":
      return t("The installation failed");
    default:
      return undefined;
  }
}
