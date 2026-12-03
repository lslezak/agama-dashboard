/**
 * The space left in the browser storage (SPECIFICATION.md §7.8.1). Browsers do not report the
 * localStorage quota, so it is measured once per page load: test values of growing length are
 * written until the browser refuses one. Sizes are in characters, which is what browsers count;
 * for the usual ASCII profiles that is the size in bytes.
 */
import { isQuotaError } from "../store/persistence";

const PROBE_KEY = "agama-dashboard:quota-probe";
/** The measured quota is this precise (1 KiB). */
const PRECISION = 1024;
/** A browser that accepts this much has no practical limit; the quota is then unknown. */
const MAX_PROBE = 64 * 1024 * 1024;

const quotas = new WeakMap<Storage, number | undefined>();

/** The characters stored now: keys and values. */
export function usedChars(storage: Storage): number {
  let used = 0;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null) used += key.length + (storage.getItem(key)?.length ?? 0);
  }
  return used;
}

/** Whether `length` more characters fit, written as a value under the probe key. */
function fits(storage: Storage, length: number): boolean {
  try {
    storage.setItem(PROBE_KEY, "x".repeat(length));
    return true;
  } catch (error) {
    if (isQuotaError(error)) return false;
    throw error;
  } finally {
    storage.removeItem(PROBE_KEY);
  }
}

/**
 * The storage quota in characters, measured on the first call and then remembered; `undefined`
 * when it cannot be measured.
 */
export function storageQuota(storage: Storage): number | undefined {
  if (quotas.has(storage)) return quotas.get(storage);
  let quota: number | undefined;
  try {
    // The largest value that fits is between `fitting` and `failing`.
    let fitting = 0;
    let failing = 512 * 1024;
    while (fits(storage, failing)) {
      fitting = failing;
      failing *= 2;
      if (failing > MAX_PROBE) throw new Error("No limit found");
    }
    while (failing - fitting > PRECISION) {
      const middle = Math.floor((fitting + failing) / 2);
      if (fits(storage, middle)) fitting = middle;
      else failing = middle;
    }
    quota = usedChars(storage) + PROBE_KEY.length + fitting;
  } catch {
    quota = undefined;
  }
  quotas.set(storage, quota);
  return quota;
}
