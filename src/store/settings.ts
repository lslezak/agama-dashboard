/** Settings (SPECIFICATION.md §6, §7.10), persisted in localStorage. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { DEFAULT_DISCOVERY_ADDRESS, normalizeDiscoveryAddress } from "../model/discovery";
import { readStored, storageKey } from "./persistence";

export const SETTINGS_KEY = storageKey("settings");

/** Appearance (§8.1): "system" follows the browser and operating system preference. */
export type ColorScheme = "system" | "light" | "dark";
export const COLOR_SCHEMES: readonly ColorScheme[] = ["system", "light", "dark"];
export type Contrast = "system" | "standard" | "high";
export const CONTRASTS: readonly Contrast[] = ["system", "standard", "high"];

export interface Settings {
  /** Try known passwords automatically (default true) */
  autoLogin: boolean;
  /** "tab": sessionStorage (default); "browser": localStorage (§9.3) */
  rememberSessions: "tab" | "browser";
  /** Switch to the IP address after login (default true, §7.2.4) */
  preferIpAddress: boolean;
  /** Bulk login, load and finish ask first (default true). Install always asks (§7.7.1). */
  confirmBulkActions: boolean;
  /** Light or dark, or the OS preference (default "system", §8.1) */
  colorScheme: ColorScheme;
  /** Standard or high contrast, or the OS preference (default "system", §8.1) */
  contrast: Contrast;
  /**
   * Look for the discovery server and list the instances it finds (§7.9.1). Default false; until
   * the user switches it (`discoveryChosen`), it is switched on when a discovery server answers at
   * start, and not remembered as on.
   */
  discovery: boolean;
  /** The user switched `discovery` on or off: their choice is kept on the next loads (§7.9.1) */
  discoveryChosen: boolean;
  /** The discovery server, `http://localhost:<port>` or `http://127.0.0.1:<port>` (§7.9) */
  discoveryAddress: string;
}

export const DEFAULT_SETTINGS: Settings = {
  autoLogin: true,
  rememberSessions: "tab",
  preferIpAddress: true,
  confirmBulkActions: true,
  colorScheme: "system",
  contrast: "system",
  discovery: false,
  discoveryChosen: false,
  discoveryAddress: DEFAULT_DISCOVERY_ADDRESS,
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
  // Only the user's choice is kept: discovery switched on automatically is looked for again.
  if (s["discoveryChosen"] === true && typeof s["discovery"] === "boolean") {
    settings.discoveryChosen = true;
    settings.discovery = s["discovery"];
  }
  if (s["rememberSessions"] === "tab" || s["rememberSessions"] === "browser") {
    settings.rememberSessions = s["rememberSessions"];
  }
  const colorScheme = COLOR_SCHEMES.find((value) => value === s["colorScheme"]);
  if (colorScheme) settings.colorScheme = colorScheme;
  const contrast = CONTRASTS.find((value) => value === s["contrast"]);
  if (contrast) settings.contrast = contrast;
  if (typeof s["discoveryAddress"] === "string") {
    const address = normalizeDiscoveryAddress(s["discoveryAddress"]);
    if (address.ok) settings.discoveryAddress = address.url;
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
