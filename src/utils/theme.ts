const DARK_CLASS = "pf-v6-theme-dark";

/**
 * Follows the operating system's light/dark preference (SPECIFICATION.md §8.1) by toggling
 * PatternFly's dark theme class on `<html>`. Returns a function that stops following it.
 */
export function followSystemTheme(root: HTMLElement = document.documentElement): () => void {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = (): void => {
    root.classList.toggle(DARK_CLASS, query.matches);
  };
  apply();
  query.addEventListener("change", apply);
  return () => query.removeEventListener("change", apply);
}
