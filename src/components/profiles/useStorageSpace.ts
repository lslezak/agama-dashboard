import { useEffect, useMemo, useState } from "react";
import { profileSize, type Profile } from "../../model/profile";
import { useServices } from "../../services";
import { PROFILES_KEY } from "../../store/profiles";
import { storageQuota, usedChars } from "../../utils/storageSpace";

export interface StorageSpace {
  /** The size of all profiles, as in the Size column */
  used: number;
  /** If the browser storage quota is known: the share the profiles use, and what is left */
  quota?: { usedPercent: number; free: number };
}

/** The size of the profiles and the free browser storage (SPECIFICATION.md §7.8.1). */
export function useStorageSpace(profiles: readonly Profile[]): StorageSpace {
  const { storage } = useServices();
  const [quota, setQuota] = useState<number>();
  // Measuring writes to the storage (once per page load), so it runs after the page is shown.
  useEffect(() => {
    if (!storage) return;
    const timer = setTimeout(() => setQuota(storageQuota(storage)));
    return () => clearTimeout(timer);
  }, [storage]);

  return useMemo(() => {
    const used = profiles.reduce((sum, profile) => sum + profileSize(profile.content), 0);
    if (!storage || quota === undefined) return { used };
    // The profiles are saved with a delay: count them as they will be stored (the persistence
    // writes `JSON.stringify(profiles)`), not as they are stored now.
    const stored = storage.getItem(PROFILES_KEY);
    const stores =
      usedChars(storage) -
      (stored === null ? 0 : PROFILES_KEY.length + stored.length) +
      PROFILES_KEY.length +
      JSON.stringify(profiles).length;
    return {
      used,
      // Rounded up: stored profiles never show 0%.
      quota: { usedPercent: Math.ceil((used / quota) * 100), free: Math.max(0, quota - stores) },
    };
  }, [profiles, storage, quota]);
}
