import { describe, expect, it } from "vitest";
import type { Profile } from "../model/profile";
import { createProfilesStore, PROFILES_KEY } from "./profiles";

function setup(storage?: Storage) {
  let n = 0;
  let minute = 0;
  return createProfilesStore({
    ...(storage ? { storage } : {}),
    newId: () => `p${++n}`,
    now: () => new Date(Date.UTC(2026, 11, 3, 10, minute++)),
  });
}

describe("profiles store (§7.8)", () => {
  it("takes the modification date of an uploaded file, if it is valid (§7.8.2)", () => {
    const store = setup();
    const modifiedAt = new Date(Date.UTC(2025, 0, 2));
    const uploaded = store
      .getState()
      .create({ name: "a", format: "json", content: "{}", modifiedAt });
    expect(uploaded.updatedAt).toBe("2025-01-02T00:00:00.000Z");
    expect(uploaded.createdAt).toBe("2026-12-03T10:00:00.000Z");
    const invalid = new Date(Number.NaN);
    const other = store
      .getState()
      .create({ name: "b", format: "json", content: "{}", modifiedAt: invalid });
    expect(other.updatedAt).toBe(other.createdAt);
  });

  it("creates, updates, duplicates and removes profiles with unique names", () => {
    const store = setup();
    const a = store.getState().create({
      name: "Base",
      format: "json",
      content: "{}",
      description: "  ",
      fileName: "base.json",
    });
    expect(a).toMatchObject({ id: "p1", name: "Base", source: { fileName: "base.json" } });
    expect(a.description).toBeUndefined();
    const b = store.getState().create({ name: "base", format: "jsonnet", content: "{}" });
    expect(b.name).toBe("base (2)");

    store.getState().update(a.id, { name: "BASE (2)", content: "{ }", description: "Lab" });
    let updated = store.getState().profiles[0];
    expect(updated).toMatchObject({ name: "Base", content: "{ }", description: "Lab" });
    expect(updated?.updatedAt).not.toBe(updated?.createdAt);

    store.getState().update(a.id, { name: "Renamed", format: "jsonnet", description: "" });
    updated = store.getState().profiles[0];
    expect(updated).toMatchObject({ name: "Renamed", format: "jsonnet" });
    expect(updated?.description).toBeUndefined();

    const copy = store.getState().duplicate(a.id);
    expect(copy).toMatchObject({ name: "Renamed (copy)", content: "{ }", format: "jsonnet" });
    expect(store.getState().duplicate("missing")).toBeUndefined();

    store.getState().remove([a.id, b.id]);
    expect(store.getState().profiles.map((p) => p.name)).toEqual(["Renamed (copy)"]);
  });

  it("imports bundles, resolving name conflicts", () => {
    const store = setup();
    const existing = store.getState().create({ name: "Base", format: "json", content: "old" });
    store.getState().create({ name: "Lab", format: "json", content: "lab" });
    const incoming = (name: string, content: string): Profile => ({
      id: existing.id, // ids from another browser may collide
      name,
      format: "jsonnet",
      content,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    const summary = store
      .getState()
      .importProfiles(
        [
          incoming("BASE", "new"),
          incoming("Lab", "x"),
          incoming("New", "n"),
          incoming("base", "b"),
        ],
        (p) => (p.name === "BASE" ? "replace" : p.name === "Lab" ? "skip" : "keepBoth"),
      );
    expect(summary).toEqual({ added: 2, replaced: 1, skipped: 1 });
    const profiles = store.getState().profiles;
    expect(profiles.map((p) => [p.name, p.content])).toEqual([
      ["Base", "new"],
      ["Lab", "lab"],
      ["New", "n"],
      ["base (2)", "b"],
    ]);
    expect(profiles[0]?.id).toBe(existing.id);
    expect(new Set(profiles.map((p) => p.id)).size).toBe(4);
  });

  it("loads persisted profiles", () => {
    localStorage.clear();
    const stored = setup();
    stored.getState().create({ name: "Base", format: "json", content: "{}" });
    localStorage.setItem(PROFILES_KEY, JSON.stringify([...stored.getState().profiles, { bad: 1 }]));
    expect(
      setup(localStorage)
        .getState()
        .profiles.map((p) => p.name),
    ).toEqual(["Base"]);
  });
});
