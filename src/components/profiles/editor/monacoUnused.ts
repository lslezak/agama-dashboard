/**
 * Replaces the parts of Monaco the dashboard never uses (see `monacoAliases` in vite.config.ts):
 * the CSS, HTML and TypeScript language services, whose workers alone are about 9 MB, and the
 * LSP client. Profiles are JSON or Jsonnet only.
 */
export {};
