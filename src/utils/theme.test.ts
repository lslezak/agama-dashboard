import { afterEach, describe, expect, it, vi } from "vitest";
import { applyAppearance } from "./theme";

/** A matchMedia mock with one switchable query per media feature. */
function mockMatchMedia(initial: { dark: boolean; more: boolean }) {
  const queries = new Map<string, { matches: boolean; listeners: Set<() => void> }>([
    ["(prefers-color-scheme: dark)", { matches: initial.dark, listeners: new Set() }],
    ["(prefers-contrast: more)", { matches: initial.more, listeners: new Set() }],
  ]);
  vi.spyOn(window, "matchMedia").mockImplementation((media: string) => {
    const query = queries.get(media);
    if (!query) throw new Error(`Unexpected media query ${media}`);
    return {
      get matches() {
        return query.matches;
      },
      addEventListener: (_type: string, listener: () => void) => query.listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        query.listeners.delete(listener),
    } as unknown as MediaQueryList;
  });
  const set = (media: string, matches: boolean) => {
    const query = queries.get(media);
    if (!query) return;
    query.matches = matches;
    query.listeners.forEach((listener) => listener());
  };
  return {
    setDark: (dark: boolean) => set("(prefers-color-scheme: dark)", dark),
    setMoreContrast: (more: boolean) => set("(prefers-contrast: more)", more),
    listenerCount: () => [...queries.values()].reduce((n, q) => n + q.listeners.size, 0),
  };
}

const isDark = (root: HTMLElement) => root.classList.contains("pf-v6-theme-dark");
const isHighContrast = (root: HTMLElement) => root.classList.contains("pf-v6-theme-high-contrast");

describe("applyAppearance (§8.1)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("automatic: follows the OS preferences and stops following when disposed", () => {
    const root = document.createElement("html");
    const media = mockMatchMedia({ dark: true, more: false });
    const stop = applyAppearance({ colorScheme: "system", contrast: "system" }, root);
    expect(isDark(root)).toBe(true);
    expect(isHighContrast(root)).toBe(false);
    expect(root.style.colorScheme).toBe("light dark");

    media.setDark(false);
    media.setMoreContrast(true);
    expect(isDark(root)).toBe(false);
    expect(isHighContrast(root)).toBe(true);

    stop();
    expect(media.listenerCount()).toBe(0);
  });

  it("explicit choices ignore the OS preferences", () => {
    const root = document.createElement("html");
    const media = mockMatchMedia({ dark: true, more: true });
    applyAppearance({ colorScheme: "light", contrast: "standard" }, root);
    expect(isDark(root)).toBe(false);
    expect(isHighContrast(root)).toBe(false);
    expect(root.style.colorScheme).toBe("light");

    applyAppearance({ colorScheme: "dark", contrast: "high" }, root);
    expect(isDark(root)).toBe(true);
    expect(isHighContrast(root)).toBe(true);
    expect(root.style.colorScheme).toBe("dark");
    expect(media.listenerCount()).toBe(0);
  });

  it("follows only the axis that is automatic", () => {
    const root = document.createElement("html");
    const media = mockMatchMedia({ dark: false, more: false });
    applyAppearance({ colorScheme: "dark", contrast: "system" }, root);
    media.setDark(false);
    media.setMoreContrast(true);
    expect(isDark(root)).toBe(true);
    expect(isHighContrast(root)).toBe(true);
    expect(media.listenerCount()).toBe(1);
  });
});
