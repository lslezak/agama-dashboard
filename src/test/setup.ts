import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  cleanup();
});

// Desktop only, minimum width 1280 px (SPECIFICATION.md §1.3). jsdom defaults to 1024 px, where
// PatternFly's managed sidebar starts collapsed.
Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1280 });
// jsdom has no layout, every element is 0 px wide. PatternFly measures its page element to decide
// between the desktop and the mobile navigation: the page has the window's width.
const clientWidth = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth");
Object.defineProperty(Element.prototype, "clientWidth", {
  configurable: true,
  get(this: Element) {
    return this.classList.contains("pf-v6-c-page")
      ? window.innerWidth
      : (clientWidth?.get?.call(this) as number);
  },
});

// jsdom does not implement matchMedia, which PatternFly and the theme helper use.
if (!window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// jsdom does not implement scrolling.
if (!("scrollIntoView" in Element.prototype)) {
  Object.defineProperty(Element.prototype, "scrollIntoView", { value: () => {} });
}
