import { describe, expect, it } from "vitest";
import { REDACTED, redact, redactString } from "./redact";

const JWT = "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJleHAiOjE3OTYzODQyMDB9.c2lnbmF0dXJl";

describe("redact", () => {
  it.each([
    ["password", { password: "secret" }],
    ["token", { token: JWT }],
    ["Authorization (any case)", { Authorization: `Bearer ${JWT}` }],
    ["secret", { secret: "lab-default" }],
  ])("replaces %s values", (_name, input) => {
    expect(Object.values(redact(input))).toEqual([REDACTED]);
  });

  it("redacts at any depth, including arrays", () => {
    const input = { request: { body: { password: "p" } }, list: [{ token: "t" }, "x"] };
    expect(redact(input)).toEqual({
      request: { body: { password: REDACTED } },
      list: [{ token: REDACTED }, "x"],
    });
  });

  it("does not modify its input", () => {
    const input = { password: "secret" };
    redact(input);
    expect(input.password).toBe("secret");
  });

  it("strips the token query parameter from URLs (WebSocket and /login handoff)", () => {
    expect(redactString(`wss://agama.local/api/ws?token=${JWT}`)).toBe(
      `wss://agama.local/api/ws?token=${REDACTED}`,
    );
    expect(redactString(`https://10.0.0.1/login?x=1&token=${JWT}#frag`)).toBe(
      `https://10.0.0.1/login?x=1&token=${REDACTED}#frag`,
    );
    expect(redact(new URL(`https://h/api/ws?token=${JWT}`))).toBe(
      `https://h/api/ws?token=${REDACTED}`,
    );
  });

  it("strips Bearer credentials inside strings", () => {
    expect(redactString(`header: Bearer ${JWT}`)).toBe(`header: Bearer ${REDACTED}`);
  });

  it("redacts Headers and Error messages", () => {
    const headers = new Headers({ authorization: `Bearer ${JWT}`, accept: "application/json" });
    expect(redact(headers)).toEqual({ authorization: REDACTED, accept: "application/json" });

    const error = redact(new TypeError(`failed: wss://h/api/ws?token=${JWT}`));
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(`failed: wss://h/api/ws?token=${REDACTED}`);
    expect(error.name).toBe("TypeError");
  });

  it("cuts cycles", () => {
    const input: Record<string, unknown> = { a: 1 };
    input["self"] = input;
    expect(redact(input)).toEqual({ a: 1, self: "[circular]" });
  });

  it("keeps other primitives unchanged", () => {
    expect(redact(42)).toBe(42);
    expect(redact(null)).toBeNull();
    expect(redact(undefined)).toBeUndefined();
  });
});
