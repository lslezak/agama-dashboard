/**
 * Uploading profile files and importing library bundles (SPECIFICATION.md §7.8.2): from the file
 * pickers and from files dropped onto the Profiles page.
 */
import { useState } from "react";
import {
  detectFormat,
  isBundleText,
  parseBundle,
  sizeError,
  uploadedName,
  type Profile,
} from "../../model/profile";
import { useServices } from "../../services";
import type { ConflictResolution } from "../../store/profiles";
import { t } from "../../utils/i18n";

/** A bundle waiting for the user to resolve its name conflicts */
export interface PendingImport {
  fileName: string;
  profiles: Profile[];
  conflicts: Profile[];
}

export function useProfileFiles() {
  const { profiles: store, notifications } = useServices();
  const [pendingImport, setPendingImport] = useState<PendingImport>();
  const notify = notifications.getState().notify;

  const importBundle = (
    profiles: Profile[],
    resolve?: (profile: Profile) => ConflictResolution,
  ) => {
    const { added, replaced, skipped } = store.getState().importProfiles(profiles, resolve);
    notify({
      variant: "success",
      title: t("Imported %s profiles", added + replaced),
      ...(replaced + skipped > 0
        ? { detail: t("%s replaced, %s skipped.", replaced, skipped) }
        : {}),
    });
  };

  /** Starts importing a bundle; asks first if names conflict. */
  const startImport = (fileName: string, text: string) => {
    const result = parseBundle(text);
    if (!result.ok) {
      notify({ variant: "danger", title: t("Cannot import %s", fileName), detail: result.error });
      return;
    }
    const existing = store.getState().profiles;
    const taken = (p: Profile) =>
      existing.some((e) => e.name.trim().toLowerCase() === p.name.trim().toLowerCase());
    const conflicts = result.profiles.filter(taken);
    if (conflicts.length === 0) importBundle(result.profiles);
    else setPendingImport({ fileName, profiles: result.profiles, conflicts });
  };

  /** Adds uploaded files as profiles; a bundle file is imported instead. */
  const uploadFiles = async (files: readonly File[]) => {
    const added: string[] = [];
    for (const file of files) {
      let text: string;
      try {
        text = await file.text();
      } catch {
        notify({ variant: "danger", title: t("Cannot read %s", file.name) });
        continue;
      }
      if (file.name.toLowerCase().endsWith(".json") && isBundleText(text)) {
        startImport(file.name, text);
        continue;
      }
      const format = detectFormat(file.name, text);
      const error = format.ok ? sizeError(text) : format.error;
      if (!format.ok || error) {
        notify({ variant: "danger", title: t("Cannot upload %s", file.name), detail: error ?? "" });
        continue;
      }
      const profile = store.getState().create({
        name: uploadedName(file.name),
        format: format.format,
        content: text,
        fileName: file.name,
        // Browsers report the current time when the date is unknown.
        modifiedAt: new Date(file.lastModified),
      });
      added.push(profile.name);
    }
    if (added.length > 0) {
      notify({
        variant: "success",
        title: t("Uploaded %s profiles", added.length),
        detail: added.join(", "),
      });
    }
  };

  const importFile = async (file: File) => {
    try {
      startImport(file.name, await file.text());
    } catch {
      notify({ variant: "danger", title: t("Cannot read %s", file.name) });
    }
  };

  return {
    uploadFiles,
    importFile,
    pendingImport,
    resolveImport: (resolutions: ReadonlyMap<Profile, ConflictResolution> | undefined) => {
      if (pendingImport && resolutions) {
        importBundle(pendingImport.profiles, (p) => resolutions.get(p) ?? "keepBoth");
      }
      setPendingImport(undefined);
    },
  };
}
