import { describe, expect, it } from "vitest";
import { createSettingsStore, DEFAULT_SETTINGS, loadSettings, SETTINGS_KEY } from "./settings";

describe("settings (§7.10)", () => {
  it("merges stored values over the defaults and ignores invalid ones", () => {
    expect(loadSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(
      loadSettings({ autoLogin: false, rememberSessions: "browser", preferIpAddress: "no" }),
    ).toEqual({ ...DEFAULT_SETTINGS, autoLogin: false, rememberSessions: "browser" });
    expect(loadSettings({ rememberSessions: "forever" }).rememberSessions).toBe("tab");
    expect(loadSettings({ colorScheme: "dark", contrast: "high" })).toMatchObject({
      colorScheme: "dark",
      contrast: "high",
    });
    expect(loadSettings({ colorScheme: "sepia", contrast: 2 })).toMatchObject({
      colorScheme: "system",
      contrast: "system",
    });
  });

  it("loads from storage and updates", () => {
    localStorage.clear();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ confirmBulkActions: false }));
    const store = createSettingsStore(localStorage);
    expect(store.getState().settings.confirmBulkActions).toBe(false);
    store.getState().update({ autoLogin: false });
    expect(store.getState().settings).toMatchObject({
      autoLogin: false,
      confirmBulkActions: false,
    });
    expect(createSettingsStore().getState().settings).toEqual(DEFAULT_SETTINGS);
  });
});
