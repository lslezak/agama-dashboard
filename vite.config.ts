/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Content Security Policy of the built app (SPECIFICATION.md §9.1).
 *
 * `https:`/`wss:` in connect-src are required because instance addresses are user-defined. The
 * discovery server (§7.9) runs on the operator's computer, over plain HTTP: only `localhost` and
 * `127.0.0.1` are allowed for it, with any port because its address is configurable.
 * `frame-ancestors` is ignored in a meta tag; it only documents intent (GitHub Pages cannot set
 * headers).
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self'",
  "worker-src 'self' blob:",
  "connect-src 'self' https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
].join("; ");

/** Adds the CSP meta tag to the production build only: the dev server needs inline scripts (HMR). */
function cspPlugin(): Plugin {
  return {
    name: "agama-dashboard-csp",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
        injectTo: "head-prepend",
      },
    ],
  };
}

/** `git <args>`, or undefined without git or a checkout */
function git(...args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

/** `git@github.com:owner/repo.git` or `https://github.com/owner/repo.git` → `https://github.com/owner/repo` */
function repositoryUrl(remote: string | undefined): string | undefined {
  if (!remote) return undefined;
  const ssh = /^git@([^:]+):(.+?)(\.git)?$/.exec(remote);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  const https = /^https:\/\/(?:[^@/]+@)?(.+?)(\.git)?$/.exec(remote);
  return https ? `https://${https[1]}` : undefined;
}

/**
 * What the About page shows about the build (SPECIFICATION.md §8.5): the date, and the commit
 * with a link to its sources. In GitHub Actions from its variables, otherwise from git; a build
 * from uncommitted changes is marked as such.
 */
function buildInfo() {
  const env = process.env;
  const commit = env["GITHUB_SHA"] ?? git("rev-parse", "HEAD");
  const repository =
    env["GITHUB_SERVER_URL"] && env["GITHUB_REPOSITORY"]
      ? `${env["GITHUB_SERVER_URL"]}/${env["GITHUB_REPOSITORY"]}`
      : repositoryUrl(git("remote", "get-url", "origin"));
  return {
    date: new Date().toISOString(),
    ...(commit ? { commit: commit.slice(0, 7) } : {}),
    ...(commit && repository ? { sourceUrl: `${repository}/tree/${commit}` } : {}),
    modified:
      !env["GITHUB_SHA"] && (git("status", "--porcelain", "--untracked-files=no") ?? "") !== "",
  };
}

/**
 * Monaco's main entry registers every language service. Only JSON is used (§7.8.3); the others
 * are replaced by an empty module, so their workers are not bundled.
 */
const MONACO_UNUSED = fileURLToPath(
  new URL("./src/components/profiles/editor/monacoUnused.ts", import.meta.url),
);
const monacoAliases = [
  /^\.\/languages\/features\/(css|html|typescript)\/register\.js$/,
  /^\.\.\/external\/monaco-lsp-client\/out\/index\.js$/,
].map((find) => ({ find, replacement: MONACO_UNUSED }));

export default defineConfig({
  // Relative asset paths: the app is served from a sub-path on GitHub Pages (§4.1).
  base: "./",
  plugins: [react(), cspPlugin()],
  define: { __BUILD_INFO__: JSON.stringify(buildInfo()) },
  resolve: { alias: monacoAliases },
  // The dev server's dependency scan crawls every HTML file under the root by default. A local
  // agama/ reference checkout (see .gitignore) has its own HTML files and node_modules: the
  // scan would pre-bundle its react-dom next to our react, and the page stays blank (two Reacts).
  optimizeDeps: { entries: ["index.html"] },
  server: { watch: { ignored: ["**/agama/**"] } },
  build: {
    // Inline assets would need a looser CSP (data: in font-src); keep everything as files.
    assetsInlineLimit: 0,
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "jsdom",
          include: ["src/**/*.test.{ts,tsx}"],
          setupFiles: ["src/test/setup.ts"],
        },
      },
      {
        test: {
          name: "mock-agama",
          environment: "node",
          include: ["tests/mock-agama/**/*.test.ts"],
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/main.tsx"],
      // §11: src/model, src/api and src/store must keep ≥ 85 % line coverage.
      thresholds: {
        "src/model/**": { lines: 85 },
        "src/api/**": { lines: 85 },
        "src/store/**": { lines: 85 },
      },
    },
  },
});
