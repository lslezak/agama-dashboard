import type { ColorScheme, Contrast } from "../store/settings";

const DARK_CLASS = "pf-v6-theme-dark";
const HIGH_CONTRAST_CLASS = "pf-v6-theme-high-contrast";
const PREFERS_DARK = "(prefers-color-scheme: dark)";
const PREFERS_CONTRAST = "(prefers-contrast: more)";

export interface Appearance {
  colorScheme: ColorScheme;
  contrast: Contrast;
}

/**
 * Applies the appearance (SPECIFICATION.md §8.1), like the Agama web UI: PatternFly's dark and
 * high-contrast theme classes on `<html>`, plus the CSS `color-scheme` for native controls.
 * "system" follows the browser and OS preference, also when it changes. Returns a function that
 * stops following it.
 */
export function applyAppearance(
  { colorScheme, contrast }: Appearance,
  root: HTMLElement = document.documentElement,
): () => void {
  const dark = window.matchMedia(PREFERS_DARK);
  const more = window.matchMedia(PREFERS_CONTRAST);
  const apply = (): void => {
    root.classList.toggle(
      DARK_CLASS,
      colorScheme === "system" ? dark.matches : colorScheme === "dark",
    );
    root.classList.toggle(
      HIGH_CONTRAST_CLASS,
      contrast === "system" ? more.matches : contrast === "high",
    );
    root.style.colorScheme = colorScheme === "system" ? "light dark" : colorScheme;
  };
  apply();
  const followed = [
    ...(colorScheme === "system" ? [dark] : []),
    ...(contrast === "system" ? [more] : []),
  ];
  for (const query of followed) query.addEventListener("change", apply);
  return () => {
    for (const query of followed) query.removeEventListener("change", apply);
  };
}
