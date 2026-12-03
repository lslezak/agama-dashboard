import { ApiError } from "../api/agamaClient";
import { t } from "./i18n";

/** A one-line description of a failure, using Problem Details when present (SPECIFICATION.md §8.4). */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const problem = error.problem;
    if (problem?.title || problem?.detail) {
      return [problem.title, problem.detail, ...(problem.errors ?? [])]
        .filter((part): part is string => Boolean(part))
        .join(": ");
    }
    if (error.kind === "timeout") return t("The instance did not answer in time.");
    if (error.kind === "network") return t("The instance cannot be reached.");
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
