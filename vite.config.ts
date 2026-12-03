/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Content Security Policy of the built app (SPECIFICATION.md §9.1).
 *
 * `https:`/`wss:` in connect-src are required because instance addresses are user-defined.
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
  "connect-src 'self' https: wss:",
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

export default defineConfig({
  // Relative asset paths: the app is served from a sub-path on GitHub Pages (§4.1).
  base: "./",
  plugins: [react(), cspPlugin()],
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
