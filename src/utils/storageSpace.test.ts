import { describe, expect, it } from "vitest";
import { storageQuota, usedChars } from "./storageSpace";

/** A Storage counting keys and values against a quota, like browsers do; `Infinity`: no limit. */
class QuotaStorage implements Storage {
  private items = new Map<string, string>();
  writes = 0;
  constructor(private quota: number) {}
  get length() {
    return this.items.size;
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.writes++;
    const others =
      usedChars(this) - (this.items.has(key) ? key.length + this.getItem(key)!.length : 0);
    if (others + key.length + value.length > this.quota) {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    }
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}

describe("storage space (§7.8.1)", () => {
  it("counts the stored keys and values", () => {
    const storage = new QuotaStorage(Infinity);
    storage.setItem("ab", "cde");
    storage.setItem("f", "");
    expect(usedChars(storage)).toBe(6);
  });

  it("measures the quota to 1 KiB, once, and leaves the data as it was", () => {
    const storage = new QuotaStorage(5 * 1024 * 1024);
    storage.setItem("agama-dashboard:v1:profiles", "[]");
    const quota = storageQuota(storage);
    expect(quota).toBeLessThanOrEqual(5 * 1024 * 1024);
    expect(quota).toBeGreaterThan(5 * 1024 * 1024 - 1024);
    expect(storage.length).toBe(1);
    expect(storage.getItem("agama-dashboard:v1:profiles")).toBe("[]");

    const writes = storage.writes;
    expect(storageQuota(storage)).toBe(quota);
    expect(storage.writes).toBe(writes);
  });

  it("is unknown when the storage has no practical limit", () => {
    expect(storageQuota(new QuotaStorage(Infinity))).toBeUndefined();
  });
});
