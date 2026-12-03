/**
 * Prepares a profile for an instance (SPECIFICATION.md §7.8.5, steps 4.2–4.4): Jsonnet is
 * evaluated on the instance, the result must parse as a JSON object, and the instance validates it
 * against its own schema. Used by "Validate on instance…" (§7.8.3) and by loading (step 4.5).
 */
import type { ProfileFormat } from "../model/profile";
import { errorMessage } from "../utils/errors";
import { t } from "../utils/i18n";
import { ApiError, type AgamaClient } from "./agamaClient";
import { isJsonObject, type JsonObject, type LoadMode } from "./types";

/** Where a profile failed; `load` is the final `PATCH`/`PUT /api/config` (§7.8.5, step 4.5). */
export type CheckStage = "evaluate" | "parse" | "validate" | "load";

export interface CheckFailure {
  ok: false;
  stage: CheckStage;
  message: string;
  errors: string[];
}

export type CheckResult = { ok: true; json: string; config: JsonObject } | CheckFailure;

export type LoadResult = { ok: true } | CheckFailure;

const failure = (stage: CheckStage, error: unknown): CheckFailure => {
  const problem = error instanceof ApiError ? error.problem : undefined;
  const errors = problem?.errors ?? [];
  // The Jsonnet error text is in `detail` (§7.8.5); validation lists the problems in `errors`
  // (§10: title, detail and errors[]).
  const summary = [problem?.title, problem?.detail].filter(Boolean).join(": ");
  const message =
    stage === "evaluate" && problem?.detail
      ? problem.detail.trim()
      : errors.length > 0 && summary
        ? summary
        : errorMessage(error);
  return { ok: false, stage, message, errors };
};

const parseFailure = (message: string): CheckFailure => ({
  ok: false,
  stage: "parse",
  message,
  errors: [],
});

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
  let config: unknown;
  try {
    config = JSON.parse(json);
  } catch (error) {
    return parseFailure(t("The profile is not valid JSON: %s", errorMessage(error)));
  }
  if (!isJsonObject(config)) return parseFailure(t("The profile must be a JSON object."));
  try {
    await client.validateProfile(json);
  } catch (error) {
    return failure("validate", error);
  }
  return { ok: true, json, config };
}

/** Checks the profile on the instance, then loads it (§7.8.5, step 4). */
export async function loadProfile(
  client: Pick<AgamaClient, "evaluateProfile" | "validateProfile" | "loadConfig">,
  format: ProfileFormat,
  content: string,
  mode: LoadMode,
): Promise<LoadResult> {
  const checked = await checkProfile(client, format, content);
  if (!checked.ok) return checked;
  try {
    await client.loadConfig(checked.config, mode);
  } catch (error) {
    return failure("load", error);
  }
  return { ok: true };
}
