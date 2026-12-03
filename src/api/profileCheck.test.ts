import { describe, expect, it, vi } from "vitest";
import { ApiError } from "./agamaClient";
import { checkProfile } from "./profileCheck";

function client({
  evaluated = '{"a": 1}',
  evaluateError,
  validateError,
}: {
  evaluated?: string;
  evaluateError?: Error;
  validateError?: Error;
} = {}) {
  return {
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
    });
    expect(api.evaluateProfile).not.toHaveBeenCalled();
    expect(api.validateProfile).toHaveBeenCalledWith('{"b": 2}');
  });

  it("evaluates Jsonnet on the instance first", async () => {
    const api = client();
    await expect(checkProfile(api, "jsonnet", "{ a: 1 }")).resolves.toEqual({
      ok: true,
      json: '{"a": 1}',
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

  it("rejects content that is not JSON", async () => {
    const result = await checkProfile(client(), "json", "{");
    expect(result).toMatchObject({ ok: false, stage: "parse", errors: [] });
  });

  it("lists the validation errors", async () => {
    const error = new ApiError("http", "Invalid profile", 400, {
      title: "Invalid profile",
      errors: ["/product: wrong type"],
    });
    await expect(checkProfile(client({ validateError: error }), "json", "{}")).resolves.toEqual({
      ok: false,
      stage: "validate",
      message: "Invalid profile",
      errors: ["/product: wrong type"],
    });
    const network = new ApiError("network", "Network error");
    await expect(
      checkProfile(client({ validateError: network }), "json", "{}"),
    ).resolves.toMatchObject({ stage: "validate", message: "The instance cannot be reached." });
  });
});
