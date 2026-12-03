import { afterEach, describe, expect, it, vi } from "vitest";
import { followSystemTheme } from "./theme";

function mockMatchMedia(initiallyDark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: initiallyDark,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.spyOn(window, "matchMedia").mockReturnValue(query as unknown as MediaQueryList);
  return {
    setDark(dark: boolean) {
      query.matches = dark;
      listeners.forEach((listener) => listener());
    },
    listenerCount: () => listeners.size,
  };
}

describe("followSystemTheme", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("applies PatternFly's dark theme class when the OS prefers dark", () => {
    const root = document.createElement("html");
    mockMatchMedia(true);
    followSystemTheme(root);
    expect(root.classList.contains("pf-v6-theme-dark")).toBe(true);
  });

  it("follows changes and stops following when disposed", () => {
    const root = document.createElement("html");
    const media = mockMatchMedia(false);
    const stop = followSystemTheme(root);
    expect(root.classList.contains("pf-v6-theme-dark")).toBe(false);

    media.setDark(true);
    expect(root.classList.contains("pf-v6-theme-dark")).toBe(true);

    stop();
    expect(media.listenerCount()).toBe(0);
  });
});
