/**
 * Auto-installation profiles (SPECIFICATION.md §6, §7.8): the data model, format detection,
 * unique names and the library bundle format. Content is always kept verbatim.
 */
import { t } from "../utils/i18n";

export type ProfileFormat = "json" | "jsonnet";

export interface Profile {
  id: string;
  /** Unique within the library, compared case-insensitively */
  name: string;
  description?: string;
  format: ProfileFormat;
  /** Raw text, exactly as edited (comments and formatting preserved) */
  content: string;
  createdAt: string;
  updatedAt: string;
  source?: { fileName?: string };
}

/** Profiles are limited to 1 MiB each (§6). */
export const MAX_PROFILE_BYTES = 1024 * 1024;

export const PROFILE_BUNDLE_VERSION = 1;
export const BUNDLE_FILE_NAME = "agama-dashboard-profiles.json";

export interface ProfileBundle {
  version: typeof PROFILE_BUNDLE_VERSION;
  profiles: Profile[];
}

export const EMPTY_JSON = "{}\n";
export const JSONNET_SKELETON = `// Jsonnet profile, evaluated on each instance before loading.
// Hardware helpers: local agama = import 'hw.libsonnet';
{
}
`;

/** Size of the content in bytes (UTF-8), as stored and sent. */
export function profileSize(content: string): number {
  return new TextEncoder().encode(content).length;
}

export const fileExtension = (format: ProfileFormat) => (format === "json" ? ".json" : ".jsonnet");

/** The uploaded file's name, extension included, without any directory: the profile name. */
export function uploadedName(fileName: string): string {
  const name = fileName.replace(/^.*[\\/]/, "");
  return name.trim() || name;
}

/** Extensions that already fit a format: an exported name keeps them instead of doubling them. */
const FORMAT_EXTENSIONS: Record<ProfileFormat, readonly string[]> = {
  json: [".json"],
  jsonnet: [".jsonnet", ".libsonnet"],
};

/**
 * The file name of an exported profile: its name, plus the format's extension unless the name
 * already ends with one (an uploaded "lab.json" is exported as "lab.json", not "lab.json.json").
 */
export function exportFileName(profile: Pick<Profile, "name" | "format">): string {
  const lower = profile.name.toLowerCase();
  return FORMAT_EXTENSIONS[profile.format].some((ext) => lower.endsWith(ext))
    ? profile.name
    : `${profile.name}${fileExtension(profile.format)}`;
}

export const AUTOYAST_HINT = () =>
  t(
    "AutoYaST profiles are not supported. Convert it first, e.g. on a running Agama: agama config generate profile.xml > profile.json, then upload the JSON.",
  );

export type FormatResult = { ok: true; format: ProfileFormat } | { ok: false; error: string };

/**
 * The format of an uploaded file (§7.8.2): `.json` → JSON; `.jsonnet`/`.libsonnet` → Jsonnet;
 * other extensions are sniffed. AutoYaST (`.xml`, or XML content) is rejected.
 */
export function detectFormat(fileName: string, content: string): FormatResult {
  const lower = fileName.toLowerCase();
  const start = content.replace(/^\uFEFF/, "").trimStart();
  if (lower.endsWith(".xml") || start.startsWith("<?xml") || start.startsWith("<profile")) {
    return { ok: false, error: AUTOYAST_HINT() };
  }
  if (lower.endsWith(".json")) return { ok: true, format: "json" };
  if (lower.endsWith(".jsonnet") || lower.endsWith(".libsonnet")) {
    return { ok: true, format: "jsonnet" };
  }
  try {
    JSON.parse(content);
    return { ok: true, format: "json" };
  } catch {
    return { ok: true, format: "jsonnet" };
  }
}

const key = (name: string) => name.trim().toLocaleLowerCase();

/** Whether `name` is used by another profile (case-insensitive, §6). */
export function isNameTaken(
  name: string,
  profiles: readonly Pick<Profile, "id" | "name">[],
  exceptId?: string,
): boolean {
  return profiles.some((p) => p.id !== exceptId && key(p.name) === key(name));
}

/** `name`, or `name (2)`, `name (3)`… if taken (§7.8.2). */
export function uniqueName(
  name: string,
  profiles: readonly Pick<Profile, "id" | "name">[],
): string {
  const base = name.trim() || t("Profile");
  if (!isNameTaken(base, profiles)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!isNameTaken(candidate, profiles)) return candidate;
  }
}

/** Checks a name entered by the user; returns the error text, if any. */
export function nameError(
  name: string,
  profiles: readonly Pick<Profile, "id" | "name">[],
  exceptId?: string,
): string | undefined {
  if (name.trim() === "") return t("The name is required.");
  if (isNameTaken(name, profiles, exceptId))
    return t("A profile named %s already exists.", name.trim());
  return undefined;
}

/** Checks the content size; returns the error text, if any. */
export function sizeError(content: string): string | undefined {
  return profileSize(content) > MAX_PROFILE_BYTES
    ? t("The profile is larger than 1 MiB.")
    : undefined;
}

/** Pretty-prints JSON content (§7.8.3, Format). Throws a SyntaxError for invalid JSON. */
export function formatJson(content: string): string {
  return `${JSON.stringify(JSON.parse(content), null, 2)}\n`;
}

const isString = (value: unknown): value is string => typeof value === "string";

export function isProfile(value: unknown): value is Profile {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Record<string, unknown>;
  const source = p["source"];
  return (
    isString(p["id"]) &&
    isString(p["name"]) &&
    (p["description"] === undefined || isString(p["description"])) &&
    (p["format"] === "json" || p["format"] === "jsonnet") &&
    isString(p["content"]) &&
    isString(p["createdAt"]) &&
    isString(p["updatedAt"]) &&
    (source === undefined ||
      (typeof source === "object" &&
        source !== null &&
        ((source as Record<string, unknown>)["fileName"] === undefined ||
          isString((source as Record<string, unknown>)["fileName"]))))
  );
}

/** Valid profiles from stored data; invalid entries are dropped. */
export function loadProfiles(stored: unknown): Profile[] {
  return Array.isArray(stored) ? stored.filter(isProfile) : [];
}

export function createBundle(profiles: readonly Profile[]): ProfileBundle {
  return { version: PROFILE_BUNDLE_VERSION, profiles: [...profiles] };
}

export type BundleResult = { ok: true; profiles: Profile[] } | { ok: false; error: string };

/** Parses an `agama-dashboard-profiles.json` bundle (§7.8.2). */
export function parseBundle(text: string): BundleResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: t("The file is not valid JSON.") };
  }
  if (typeof value !== "object" || value === null || !("profiles" in value)) {
    return { ok: false, error: t("The file is not a profile bundle.") };
  }
  const bundle = value as Record<string, unknown>;
  if (bundle["version"] !== PROFILE_BUNDLE_VERSION) {
    return { ok: false, error: t("Unsupported bundle version %s.", String(bundle["version"])) };
  }
  const list = bundle["profiles"];
  if (!Array.isArray(list) || !list.every(isProfile)) {
    return { ok: false, error: t("The bundle contains invalid profiles.") };
  }
  return { ok: true, profiles: list };
}

/** Whether a file looks like a bundle rather than a profile, so uploads can tell them apart. */
export function isBundleText(text: string): boolean {
  try {
    const value = JSON.parse(text) as unknown;
    return (
      typeof value === "object" &&
      value !== null &&
      "version" in value &&
      "profiles" in value &&
      Array.isArray((value as Record<string, unknown>)["profiles"])
    );
  } catch {
    return false;
  }
}

/** The id of a profile read from a dropped file: it is not in the library (§7.8.5). */
export const DROPPED_FILE_ID = "dropped-file";

export type DroppedFileResult = { ok: true; profile: Profile } | { ok: false; error: string };

/**
 * A file dropped onto an instance row (§7.8.5), as a profile that is loaded but not stored: the
 * format as for an upload, and the same size limit. A profile bundle is refused; it belongs to
 * the Profiles page.
 */
export function droppedFileProfile(
  fileName: string,
  content: string,
  lastModified: Date,
): DroppedFileResult {
  if (isBundleText(content)) {
    return {
      ok: false,
      error: t("This is a bundle of profiles. Import it on the Profiles page."),
    };
  }
  const format = detectFormat(fileName, content);
  if (!format.ok) return format;
  const error = sizeError(content);
  if (error) return { ok: false, error };
  const date = Number.isNaN(lastModified.getTime()) ? new Date() : lastModified;
  return {
    ok: true,
    profile: {
      id: DROPPED_FILE_ID,
      name: uploadedName(fileName),
      format: format.format,
      content,
      createdAt: date.toISOString(),
      updatedAt: date.toISOString(),
      source: { fileName },
    },
  };
}
