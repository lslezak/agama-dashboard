import { describe, expect, it } from "vitest";
import {
  exportFileName,
  uploadedName,
  createBundle,
  detectFormat,
  droppedFileProfile,
  formatJson,
  isBundleText,
  loadProfiles,
  MAX_PROFILE_BYTES,
  nameError,
  parseBundle,
  profileSize,
  sizeError,
  uniqueName,
  type Profile,
} from "./profile";

const profile = (id: string, name: string): Profile => ({
  id,
  name,
  format: "json",
  content: "{}",
  createdAt: "2026-12-03T10:00:00.000Z",
  updatedAt: "2026-12-03T10:00:00.000Z",
});

describe("detectFormat (§7.8.2)", () => {
  it.each([
    ["a.json", "{}", "json"],
    ["a.JSONNET", "{}", "jsonnet"],
    ["lib.libsonnet", "{ a: 1 }", "jsonnet"],
    ["profile.txt", '{"a": 1}', "json"],
    ["profile", "local x = 1; { a: x }", "jsonnet"],
  ])("%s → %s", (fileName, content, format) => {
    expect(detectFormat(fileName, content)).toEqual({ ok: true, format });
  });

  it.each([
    ["autoinst.xml", "anything"],
    ["profile.json", '\uFEFF  <?xml version="1.0"?>'],
    ["profile", "<profile xmlns='http://www.suse.com/1.0/yast2ns'>"],
  ])("rejects AutoYaST: %s", (fileName, content) => {
    const result = detectFormat(fileName, content);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/AutoYaST profiles are not supported/);
  });
});

describe("names (§6)", () => {
  const profiles = [profile("1", "Base"), profile("2", "Base (2)")];

  it("are unique, case-insensitively", () => {
    expect(uniqueName("base", profiles)).toBe("base (3)");
    expect(uniqueName(" Other ", profiles)).toBe("Other");
    expect(uniqueName("  ", [])).toBe("Profile");
    expect(nameError("BASE", profiles)).toBe("A profile named BASE already exists.");
    expect(nameError("Base", profiles, "1")).toBeUndefined();
    expect(nameError(" ", profiles)).toBe("The name is required.");
  });

  it("default to the uploaded file name, extension included", () => {
    expect(uploadedName("dir/lab.profile.json")).toBe("lab.profile.json");
    expect(uploadedName("C:\\x\\.hidden")).toBe(".hidden");
    expect(uploadedName(" plain ")).toBe("plain");
  });

  it("export with the format's extension, without doubling one the name already has", () => {
    expect(exportFileName({ name: "Base", format: "json" })).toBe("Base.json");
    expect(exportFileName({ name: "lab.json", format: "json" })).toBe("lab.json");
    expect(exportFileName({ name: "LAB.JSON", format: "json" })).toBe("LAB.JSON");
    expect(exportFileName({ name: "lab.json (2)", format: "json" })).toBe("lab.json (2).json");
    expect(exportFileName({ name: "hw.libsonnet", format: "jsonnet" })).toBe("hw.libsonnet");
    expect(exportFileName({ name: "lab.jsonnet", format: "jsonnet" })).toBe("lab.jsonnet");
    // A JSON profile named after a Jsonnet file still gets ".json".
    expect(exportFileName({ name: "x.jsonnet", format: "json" })).toBe("x.jsonnet.json");
  });
});

describe("content", () => {
  it("measures UTF-8 bytes and limits the size to 1 MiB", () => {
    expect(profileSize("ä")).toBe(2);
    expect(sizeError("x".repeat(MAX_PROFILE_BYTES))).toBeUndefined();
    expect(sizeError("x".repeat(MAX_PROFILE_BYTES + 1))).toBe("The profile is larger than 1 MiB.");
  });

  it("pretty-prints JSON", () => {
    expect(formatJson('{"a":[1,2]}')).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}\n');
    expect(() => formatJson("{")).toThrow(SyntaxError);
  });
});

describe("bundles (§7.8.2)", () => {
  it("round-trips", () => {
    const text = JSON.stringify(createBundle([profile("1", "Base")]));
    expect(isBundleText(text)).toBe(true);
    expect(parseBundle(text)).toEqual({ ok: true, profiles: [profile("1", "Base")] });
  });

  it.each([
    ["{", "The file is not valid JSON."],
    ['{"product": {}}', "The file is not a profile bundle."],
    ['{"version": 2, "profiles": []}', "Unsupported bundle version 2."],
    ['{"version": 1, "profiles": [{"id": 1}]}', "The bundle contains invalid profiles."],
  ])("rejects %s", (text, error) => {
    expect(parseBundle(text)).toEqual({ ok: false, error });
  });

  it("tells bundles from profiles", () => {
    expect(isBundleText('{"product": {"id": "Tumbleweed"}}')).toBe(false);
    expect(isBundleText("local x = 1; x")).toBe(false);
  });

  it("drops invalid stored profiles", () => {
    const valid = { ...profile("1", "A"), description: "d", source: { fileName: "a.json" } };
    expect(
      loadProfiles([valid, { ...valid, format: "yaml" }, null, { ...valid, source: 1 }]),
    ).toEqual([valid]);
    expect(loadProfiles(undefined)).toEqual([]);
  });
});

describe("droppedFileProfile (§7.8.5)", () => {
  const date = new Date("2026-12-05T10:00:00.000Z");

  it.each([
    ["lab.json", '{"product": {"id": "Tumbleweed"}}', "json"],
    ["lab.jsonnet", "{ product: { id: 'Tumbleweed' } }", "jsonnet"],
    ["lab", "{}", "json"],
  ] as const)("reads %s as a %s profile that is not stored", (fileName, content, format) => {
    expect(droppedFileProfile(fileName, content, date)).toEqual({
      ok: true,
      profile: {
        id: "dropped-file",
        name: fileName,
        format,
        content,
        createdAt: "2026-12-05T10:00:00.000Z",
        updatedAt: "2026-12-05T10:00:00.000Z",
        source: { fileName },
      },
    });
  });

  it.each([
    ["bundle.json", JSON.stringify({ version: 1, profiles: [] }), /bundle of profiles/],
    ["autoinst.xml", "<?xml version='1.0'?><profile/>", /AutoYaST profiles are not supported/],
    ["big.json", `"${"x".repeat(MAX_PROFILE_BYTES)}"`, /larger than 1 MiB/],
  ])("refuses %s", (fileName, content, error) => {
    const result = droppedFileProfile(fileName, content, date);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(error);
  });
});
