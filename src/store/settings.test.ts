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

  it("keeps a valid discovery server address only (§7.9)", () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      discovery: false,
      discoveryChosen: false,
      discoveryAddress: "http://localhost:9580",
    });
    expect(loadSettings({ discoveryAddress: "127.0.0.1:9600" })).toMatchObject({
      discoveryAddress: "http://127.0.0.1:9600",
    });
    expect(loadSettings({ discoveryAddress: "http://evil.example:9580" }).discoveryAddress).toBe(
      "http://localhost:9580",
    );
  });

  it("keeps discovery on or off only when the user chose it (§7.9.1)", () => {
    // Switched on automatically: looked for again at the next load
    expect(loadSettings({ discovery: true })).toMatchObject({
      discovery: false,
      discoveryChosen: false,
    });
    expect(loadSettings({ discovery: true, discoveryChosen: false }).discovery).toBe(false);
    expect(loadSettings({ discovery: true, discoveryChosen: true })).toMatchObject({
      discovery: true,
      discoveryChosen: true,
    });
    expect(loadSettings({ discovery: false, discoveryChosen: true })).toMatchObject({
      discovery: false,
      discoveryChosen: true,
    });
    expect(loadSettings({ discoveryChosen: true }).discoveryChosen).toBe(false);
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
