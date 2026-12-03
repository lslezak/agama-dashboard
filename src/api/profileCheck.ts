/**
 * Prepares a profile for an instance (SPECIFICATION.md §7.8.5, steps 4.2–4.4): Jsonnet is
 * evaluated on the instance, the result must parse as JSON, and the instance validates it against
 * its own schema. Used by "Validate on instance…" (§7.8.3) and by loading (M4).
 */
import type { ProfileFormat } from "../model/profile";
import { errorMessage } from "../utils/errors";
import { t } from "../utils/i18n";
import { ApiError, type AgamaClient } from "./agamaClient";

export type CheckStage = "evaluate" | "parse" | "validate";

export type CheckResult =
  { ok: true; json: string } | { ok: false; stage: CheckStage; message: string; errors: string[] };

const failure = (stage: CheckStage, error: unknown): CheckResult => {
  const problem = error instanceof ApiError ? error.problem : undefined;
  const errors = problem?.errors ?? [];
  // The Jsonnet error text is in `detail` (§7.8.5); validation lists the problems in `errors`.
  const message =
    stage === "evaluate" && problem?.detail
      ? problem.detail.trim()
      : errors.length > 0
        ? (problem?.title ?? errorMessage(error))
        : errorMessage(error);
  return { ok: false, stage, message, errors };
};

export async function checkProfile(
  client: Pick<AgamaClient, "evaluateProfile" | "validateProfile">,
  format: ProfileFormat,
  content: string,
): Promise<CheckResult> {
  let json = content;
  if (format === "jsonnet") {
    try {
      json = await client.evaluateProfile(content);
    } catch (error) {
      return failure("evaluate", error);
    }
  }
  try {
    JSON.parse(json);
  } catch (error) {
    return {
      ok: false,
      stage: "parse",
      message: t("The profile is not valid JSON: %s", errorMessage(error)),
      errors: [],
    };
  }
  try {
    await client.validateProfile(json);
  } catch (error) {
    return failure("validate", error);
  }
  return { ok: true, json };
}
