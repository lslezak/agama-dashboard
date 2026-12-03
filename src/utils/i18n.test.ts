import { describe, expect, it } from "vitest";
import { t } from "./i18n";

describe("t", () => {
  it("returns the text unchanged", () => {
    expect(t("Instances")).toBe("Instances");
  });

  it("replaces %s placeholders in order", () => {
    expect(t("%s of %s instances", 2, 5)).toBe("2 of 5 instances");
  });

  it("leaves placeholders without an argument", () => {
    expect(t("%s and %s", "a")).toBe("a and %s");
  });
});
