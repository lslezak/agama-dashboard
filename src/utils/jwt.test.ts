import { describe, expect, it } from "vitest";
import { jwtExpiry } from "./jwt";

const encode = (value: unknown) =>
  btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("jwtExpiry", () => {
  it("decodes the exp claim without checking the signature", () => {
    expect(jwtExpiry(`${encode({ alg: "HS256" })}.${encode({ exp: 1_800_000_000 })}.sig`)).toBe(
      1_800_000_000_000,
    );
  });

  it.each(["", "abc", "a.!!!.c", `a.${encode({ exp: "soon" })}.c`, `a.${encode(null)}.c`])(
    "returns undefined for %j",
    (token) => {
      expect(jwtExpiry(token)).toBeUndefined();
    },
  );
});
