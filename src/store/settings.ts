/** Settings (SPECIFICATION.md §6, §7.10), persisted in localStorage. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { readStored, storageKey } from "./persistence";

export const SETTINGS_KEY = storageKey("settings");

export interface Settings {
  /** Try known passwords automatically (default true) */
  autoLogin: boolean;
  /** "tab": sessionStorage (default); "browser": localStorage (§9.3) */
  rememberSessions: "tab" | "browser";
  /** Switch to the IP address after login (default true, §7.2.4) */
  preferIpAddress: boolean;
  /** Bulk login, load and finish ask first (default true). Install always asks (§7.7.1). */
  confirmBulkActions: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  autoLogin: true,
  rememberSessions: "tab",
  preferIpAddress: true,
  confirmBulkActions: true,
};

export interface SettingsState {
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
}

/** Stored settings merged over the defaults; invalid values are ignored. */
export function loadSettings(stored: unknown): Settings {
  const settings = { ...DEFAULT_SETTINGS };
  if (typeof stored !== "object" || stored === null) return settings;
  const s = stored as Record<string, unknown>;
  for (const key of ["autoLogin", "preferIpAddress", "confirmBulkActions"] as const) {
    if (typeof s[key] === "boolean") settings[key] = s[key];
  }
  if (s["rememberSessions"] === "tab" || s["rememberSessions"] === "browser") {
    settings.rememberSessions = s["rememberSessions"];
  }
  return settings;
}

export function createSettingsStore(storage?: Storage): StoreApi<SettingsState> {
  const initial = storage ? loadSettings(readStored(storage, SETTINGS_KEY)) : DEFAULT_SETTINGS;
  return createStore<SettingsState>()((set) => ({
    settings: initial,
    update: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),
  }));
}
