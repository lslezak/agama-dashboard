import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "./logger";
import { REDACTED } from "./redact";

describe("logger", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["debug", "info", "warn", "error"] as const)(
    "%s passes arguments through redact()",
    (level) => {
      const spy = vi.spyOn(console, level).mockImplementation(() => {});
      logger[level]("login", { password: "sentinel-password" });
      expect(spy).toHaveBeenCalledWith("login", { password: REDACTED });
      expect(JSON.stringify(spy.mock.calls)).not.toContain("sentinel-password");
    },
  );
});
