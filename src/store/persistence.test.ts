import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import {
  checkSchemaVersion,
  clearStoredData,
  exportStoredData,
  isQuotaError,
  persistStore,
  readStored,
  SCHEMA_VERSION_KEY,
} from "./persistence";

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe("schema version (§6)", () => {
  it("records the current version on first use", () => {
    expect(checkSchemaVersion(localStorage)).toEqual({ ok: true });
    expect(localStorage.getItem(SCHEMA_VERSION_KEY)).toBe("1");
    expect(checkSchemaVersion(localStorage)).toEqual({ ok: true });
  });

  it("reports an unknown version without overwriting it", () => {
    localStorage.setItem(SCHEMA_VERSION_KEY, "7");
    expect(checkSchemaVersion(localStorage)).toEqual({ ok: false, found: "7" });
    expect(localStorage.getItem(SCHEMA_VERSION_KEY)).toBe("7");
  });
});

describe("stored data", () => {
  it("reads JSON and ignores invalid data", () => {
    localStorage.setItem("a", '{"x":1}');
    localStorage.setItem("b", "{");
    expect(readStored(localStorage, "a")).toEqual({ x: 1 });
    expect(readStored(localStorage, "b")).toBeUndefined();
    expect(readStored(localStorage, "missing")).toBeUndefined();
  });

  it("exports dashboard data except sessions, and resets only dashboard keys", () => {
    localStorage.setItem("agama-dashboard:v1:instances", "[]");
    localStorage.setItem("agama-dashboard:v1:sessions", '{"x":"token"}');
    localStorage.setItem("other-app", "keep");
    expect(exportStoredData(localStorage)).toEqual({ "agama-dashboard:v1:instances": "[]" });
    clearStoredData(localStorage);
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem("other-app")).toBe("keep");
  });

  it("recognises quota errors", () => {
    expect(isQuotaError(new DOMException("full", "QuotaExceededError"))).toBe(true);
    expect(isQuotaError(new Error("other"))).toBe(false);
  });
});

describe("persistStore", () => {
  const KEY = "agama-dashboard:v1:test";
  const setup = (storage: Storage = localStorage, onWriteError?: (e: unknown) => void) => {
    const store = createStore<{ items: string[]; other: number }>()(() => ({
      items: [],
      other: 0,
    }));
    const stop = persistStore(store, {
      storage,
      key: KEY,
      select: (s) => s.items,
      load: (stored) => ({ items: Array.isArray(stored) ? (stored as string[]) : [] }),
      target: window,
      ...(onWriteError ? { onWriteError } : {}),
    });
    return { store, stop };
  };

  it("debounces writes by 300 ms and ignores changes outside the persisted part", () => {
    vi.useFakeTimers();
    const { store, stop } = setup();
    store.setState({ other: 1 });
    vi.advanceTimersByTime(1000);
    expect(localStorage.getItem(KEY)).toBeNull();

    store.setState({ items: ["a"] });
    store.setState({ items: ["a", "b"] });
    vi.advanceTimersByTime(299);
    expect(localStorage.getItem(KEY)).toBeNull();
    vi.advanceTimersByTime(1);
    expect(localStorage.getItem(KEY)).toBe('["a","b"]');
    stop();
  });

  it("flushes a pending write when the page is hidden or syncing stops", () => {
    vi.useFakeTimers();
    const { store, stop } = setup();
    store.setState({ items: ["a"] });
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(KEY)).toBe('["a"]');
    store.setState({ items: ["b"] });
    stop();
    expect(localStorage.getItem(KEY)).toBe('["b"]');
  });

  it("applies changes from other tabs without writing them back", () => {
    vi.useFakeTimers();
    const { store, stop } = setup();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    window.dispatchEvent(
      new StorageEvent("storage", { key: KEY, newValue: '["remote"]', storageArea: localStorage }),
    );
    expect(store.getState().items).toEqual(["remote"]);
    // Ignored: another key, invalid JSON
    window.dispatchEvent(
      new StorageEvent("storage", { key: "x", newValue: "[1]", storageArea: localStorage }),
    );
    window.dispatchEvent(
      new StorageEvent("storage", { key: KEY, newValue: "{", storageArea: localStorage }),
    );
    expect(store.getState().items).toEqual(["remote"]);
    vi.advanceTimersByTime(1000);
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
    stop();
  });

  it("reports failed writes", () => {
    vi.useFakeTimers();
    const full = {
      ...localStorage,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    } as unknown as Storage;
    const onWriteError = vi.fn();
    const { store, stop } = setup(full, onWriteError);
    store.setState({ items: ["a"] });
    vi.advanceTimersByTime(300);
    expect(onWriteError).toHaveBeenCalledWith(
      expect.objectContaining({ name: "QuotaExceededError" }),
    );
    stop();
  });
});
