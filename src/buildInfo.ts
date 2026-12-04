/** About the build (SPECIFICATION.md §8.5), set by vite.config.ts at build time. */
export interface BuildInfo {
  /** ISO 8601 */
  date: string;
  /** The Git short commit, if known */
  commit?: string;
  /** The sources of that commit, if the repository is known */
  sourceUrl?: string;
  /** Built from a working tree with uncommitted changes */
  modified: boolean;
}

declare const __BUILD_INFO__: BuildInfo;

export const BUILD_INFO: BuildInfo = __BUILD_INFO__;
