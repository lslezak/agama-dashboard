/** The profile library (SPECIFICATION.md §6, §7.8), persisted in localStorage. */
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  isNameTaken,
  loadProfiles,
  uniqueName,
  type Profile,
  type ProfileFormat,
} from "../model/profile";
import { t } from "../utils/i18n";
import { readStored, storageKey } from "./persistence";

export const PROFILES_KEY = storageKey("profiles");

export interface NewProfile {
  name: string;
  format: ProfileFormat;
  content: string;
  description?: string;
  fileName?: string;
  /** "Last modified" of an uploaded file (§7.8.2); the default is now */
  modifiedAt?: Date;
}

export type ProfilePatch = Partial<Pick<Profile, "name" | "description" | "format" | "content">>;

/** What to do with an imported profile whose name is already taken (§7.8.2). */
export type ConflictResolution = "keepBoth" | "replace" | "skip";

export interface ImportSummary {
  added: number;
  replaced: number;
  skipped: number;
}

export interface ProfilesState {
  profiles: Profile[];
  /** Adds a profile; a taken name gets a ` (2)` suffix. */
  create: (input: NewProfile) => Profile;
  /** Changes a profile. A taken name is ignored (the UI validates it first). */
  update: (id: string, patch: ProfilePatch) => void;
  duplicate: (id: string) => Profile | undefined;
  remove: (ids: readonly string[]) => void;
  /**
   * Merges imported profiles. Profiles whose name is free are added; for a taken name,
   * `resolve(profile)` decides (default: keep both).
   */
  importProfiles: (
    profiles: readonly Profile[],
    resolve?: (profile: Profile) => ConflictResolution,
  ) => ImportSummary;
}

export interface ProfilesStoreOptions {
  storage?: Storage;
  newId?: () => string;
  now?: () => Date;
}

const isValidDate = (date: Date | undefined): date is Date =>
  date !== undefined && !Number.isNaN(date.getTime());

export function createProfilesStore(options: ProfilesStoreOptions = {}): StoreApi<ProfilesState> {
  const { storage, newId = () => crypto.randomUUID(), now = () => new Date() } = options;
  const initial = storage ? loadProfiles(readStored(storage, PROFILES_KEY)) : [];

  return createStore<ProfilesState>()((set, get) => ({
    profiles: initial,

    create: ({ name, format, content, description, fileName, modifiedAt }) => {
      const time = now().toISOString();
      const profile: Profile = {
        id: newId(),
        name: uniqueName(name, get().profiles),
        format,
        content,
        createdAt: time,
        updatedAt: isValidDate(modifiedAt) ? modifiedAt.toISOString() : time,
      };
      if (description?.trim()) profile.description = description.trim();
      if (fileName) profile.source = { fileName };
      set((state) => ({ profiles: [...state.profiles, profile] }));
      return profile;
    },

    update: (id, patch) =>
      set((state) => ({
        profiles: state.profiles.map((profile) => {
          if (profile.id !== id) return profile;
          const next: Profile = { ...profile, updatedAt: now().toISOString() };
          if (patch.name !== undefined && !isNameTaken(patch.name, state.profiles, id)) {
            next.name = patch.name.trim() || profile.name;
          }
          if (patch.format !== undefined) next.format = patch.format;
          if (patch.content !== undefined) next.content = patch.content;
          if (patch.description !== undefined) {
            if (patch.description.trim()) next.description = patch.description.trim();
            else delete next.description;
          }
          return next;
        }),
      })),

    duplicate: (id) => {
      const original = get().profiles.find((p) => p.id === id);
      if (!original) return undefined;
      return get().create({
        name: t("%s (copy)", original.name),
        format: original.format,
        content: original.content,
        ...(original.description ? { description: original.description } : {}),
      });
    },

    remove: (ids) =>
      set((state) => ({ profiles: state.profiles.filter((p) => !ids.includes(p.id)) })),

    importProfiles: (incoming, resolve = () => "keepBoth") => {
      const summary: ImportSummary = { added: 0, replaced: 0, skipped: 0 };
      const profiles = [...get().profiles];
      const time = now().toISOString();
      for (const profile of incoming) {
        const existing = profiles.findIndex(
          (p) => p.name.trim().toLocaleLowerCase() === profile.name.trim().toLocaleLowerCase(),
        );
        const resolution = existing < 0 ? "keepBoth" : resolve(profile);
        if (resolution === "skip") {
          summary.skipped++;
        } else if (resolution === "replace" && existing >= 0) {
          const old = profiles[existing] as Profile;
          // Keeps the id, so references to the old profile stay valid.
          profiles[existing] = { ...profile, id: old.id, name: old.name, updatedAt: time };
          summary.replaced++;
        } else {
          // Imported ids may collide with existing ones: always assign a new id.
          profiles.push({ ...profile, id: newId(), name: uniqueName(profile.name, profiles) });
          summary.added++;
        }
      }
      set({ profiles });
      return summary;
    },
  }));
}
