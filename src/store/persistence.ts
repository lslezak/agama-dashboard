/**
 * Versioned localStorage persistence (SPECIFICATION.md §6, "Persistence rules"):
 * keys prefixed `agama-dashboard:v1:`, a `schemaVersion` key, debounced writes, `storage` events
 * for multi-tab sync, and quota errors reported to the user.
 */
import type { StoreApi } from "zustand";
import { logger } from "../utils/logger";

export const KEY_PREFIX = "agama-dashboard:v1:";
export const SCHEMA_VERSION = 1;
export const SCHEMA_VERSION_KEY = `${KEY_PREFIX}schemaVersion`;

export function storageKey(name: string): string {
  return `${KEY_PREFIX}${name}`;
}

export type SchemaCheck = { ok: true } | { ok: false; found: string };

/**
 * Checks the stored schema version and records the current one on first use. An unknown version
 * is never overwritten silently: the app shows an error and offers export plus reset.
 */
export function checkSchemaVersion(storage: Storage): SchemaCheck {
  const found = storage.getItem(SCHEMA_VERSION_KEY);
  if (found === null) {
    try {
      storage.setItem(SCHEMA_VERSION_KEY, String(SCHEMA_VERSION));
    } catch (error) {
      logger.warn("Cannot record the storage schema version", error);
    }
    return { ok: true };
  }
  return found === String(SCHEMA_VERSION) ? { ok: true } : { ok: false, found };
}

/** Parses a stored JSON value; `undefined` if it is missing or not valid JSON. */
export function readStored(storage: Storage, key: string): unknown {
  const raw = storage.getItem(key);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    logger.warn(`Ignoring invalid stored data in ${key}`);
    return undefined;
  }
}

/** Keys that hold sessions (tokens) are never exported (§9.3). */
function isExportable(key: string): boolean {
  return key.startsWith("agama-dashboard:") && !key.includes("session");
}

/** All dashboard data as raw stored strings, for "Export all data" and the version error page. */
export function exportStoredData(storage: Storage): Record<string, string> {
  const data: Record<string, string> = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null && isExportable(key)) data[key] = storage.getItem(key) ?? "";
  }
  return data;
}

/** "Reset dashboard": removes every `agama-dashboard:*` key. */
export function clearStoredData(storage: Storage): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith("agama-dashboard:")) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}

export function isQuotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED")
  );
}

export interface PersistOptions<S, P> {
  storage: Storage;
  key: string;
  /** The persisted part of the state; compared by reference to detect changes. */
  select: (state: S) => P;
  /** Converts stored data (already validated by the caller) back into state. */
  load: (stored: unknown) => Partial<S>;
  debounceMs?: number;
  /** Called when a write fails, e.g. with a quota error. */
  onWriteError?: (error: unknown) => void;
  /** The window to listen on for `storage` and `pagehide` events; none in tests without a DOM. */
  target?: Window;
}

/**
 * Keeps a store's persisted part in sync with `storage`: writes are debounced, pending writes are
 * flushed when the page is hidden, and changes made by other tabs are applied without being
 * written back. Returns a function that stops syncing (and flushes).
 */
export function persistStore<S, P>(store: StoreApi<S>, options: PersistOptions<S, P>): () => void {
  const { storage, key, select, load, debounceMs = 300, onWriteError, target } = options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let applyingExternal = false;

  const write = () => {
    timer = undefined;
    try {
      storage.setItem(key, JSON.stringify(select(store.getState())));
    } catch (error) {
      logger.error(`Cannot save ${key}`, error);
      onWriteError?.(error);
    }
  };
  const flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      write();
    }
  };

  const unsubscribe = store.subscribe((state, previous) => {
    if (applyingExternal || select(state) === select(previous)) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(write, debounceMs);
  });

  const onStorage = (event: StorageEvent) => {
    if (event.storageArea !== storage || event.key !== key) return;
    let stored: unknown;
    try {
      stored = event.newValue === null ? undefined : (JSON.parse(event.newValue) as unknown);
    } catch {
      return;
    }
    applyingExternal = true;
    try {
      store.setState(load(stored));
    } finally {
      applyingExternal = false;
    }
  };
  target?.addEventListener("storage", onStorage);
  target?.addEventListener("pagehide", flush);

  return () => {
    flush();
    unsubscribe();
    target?.removeEventListener("storage", onStorage);
    target?.removeEventListener("pagehide", flush);
  };
}
