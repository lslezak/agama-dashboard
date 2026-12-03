import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./agamaClient";
import { checkProfile, loadProfile } from "./profileCheck";

function client({
  evaluated = '{"a": 1}',
  evaluateError,
  validateError,
  loadError,
}: {
  evaluated?: string;
  evaluateError?: Error;
  validateError?: Error;
  loadError?: Error;
} = {}) {
  return {
    loadConfig: vi.fn(() => (loadError ? Promise.reject(loadError) : Promise.resolve())),
    evaluateProfile: vi.fn(() =>
      evaluateError ? Promise.reject(evaluateError) : Promise.resolve(evaluated),
    ),
    validateProfile: vi.fn(() =>
      validateError ? Promise.reject(validateError) : Promise.resolve(),
    ),
  };
}

describe("checkProfile (§7.8.5)", () => {
  it("validates JSON as is", async () => {
    const api = client();
    await expect(checkProfile(api, "json", '{"b": 2}')).resolves.toEqual({
      ok: true,
      json: '{"b": 2}',
      config: { b: 2 },
    });
    expect(api.evaluateProfile).not.toHaveBeenCalled();
    expect(api.validateProfile).toHaveBeenCalledWith('{"b": 2}');
  });

  it("evaluates Jsonnet on the instance first", async () => {
    const api = client();
    await expect(checkProfile(api, "jsonnet", "{ a: 1 }")).resolves.toEqual({
      ok: true,
      json: '{"a": 1}',
      config: { a: 1 },
    });
    expect(api.validateProfile).toHaveBeenCalledWith('{"a": 1}');
  });

  it("reports the Jsonnet error from the Problem detail", async () => {
    const error = new ApiError("http", "Profile validation failed", 400, {
      title: "Profile validation failed",
      detail: "Jsonnet evaluation failed:\nRUNTIME ERROR: boom\n",
    });
    const api = client({ evaluateError: error });
    await expect(checkProfile(api, "jsonnet", 'error "boom"')).resolves.toEqual({
      ok: false,
      stage: "evaluate",
      message: "Jsonnet evaluation failed:\nRUNTIME ERROR: boom",
      errors: [],
    });
    expect(api.validateProfile).not.toHaveBeenCalled();
  });

  it("rejects content that is not a JSON object", async () => {
    const result = await checkProfile(client(), "json", "{");
    expect(result).toMatchObject({ ok: false, stage: "parse", errors: [] });
    await expect(checkProfile(client(), "json", "[1]")).resolves.toMatchObject({
      stage: "parse",
      message: "The profile must be a JSON object.",
    });
  });

  it("lists the validation errors", async () => {
    const error = new ApiError("http", "Schema validation failed", 400, {
      title: "Schema validation failed",
      detail: "The provided configuration does not match the required schema",
      errors: ["/product: wrong type"],
    });
    await expect(checkProfile(client({ validateError: error }), "json", "{}")).resolves.toEqual({
      ok: false,
      stage: "validate",
      message:
        "Schema validation failed: The provided configuration does not match the required schema",
      errors: ["/product: wrong type"],
    });
    const network = new ApiError("network", "Network error");
    await expect(
      checkProfile(client({ validateError: network }), "json", "{}"),
    ).resolves.toMatchObject({ stage: "validate", message: "The instance cannot be reached." });
  });

  it("loads a checked profile, merging or replacing (§7.8.5)", async () => {
    const api = client({ evaluated: '{"product": {"id": "Tumbleweed"}}' });
    await expect(loadProfile(api, "jsonnet", "x", "merge")).resolves.toEqual({ ok: true });
    expect(api.loadConfig).toHaveBeenCalledWith({ product: { id: "Tumbleweed" } }, "merge");

    await expect(loadProfile(api, "json", "{", "replace")).resolves.toMatchObject({
      stage: "parse",
    });
    expect(api.loadConfig).toHaveBeenCalledTimes(1);

    const conflict = new ApiError("http", "Conflict", 409, {
      title: "Conflict",
      detail: "The configuration cannot change after the installation started",
    });
    await expect(
      loadProfile(client({ loadError: conflict }), "json", "{}", "replace"),
    ).resolves.toEqual({
      ok: false,
      stage: "load",
      message: "Conflict: The configuration cannot change after the installation started",
      errors: [],
    });
  });
});
