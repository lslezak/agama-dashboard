import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { App } from "./App";
import { routes } from "./router";
import { createQueryClient } from "./queryClient";
import { createServices } from "./services";

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  // No discovery server: one running on the developer's machine must not change the results.
  render(<App router={router} services={createServices({ discovery: null })} />);
  return router;
}

describe("App shell", () => {
  it("redirects / to the Instances page", async () => {
    const router = renderAt("/");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Agama instances" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/instances");
  });

  it("hides and shows the navigation with the hamburger button (§8.1)", async () => {
    const user = userEvent.setup();
    renderAt("/instances");
    const toggle = await screen.findByRole("button", { name: "Main navigation" });
    // Open on a desktop-wide window
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Profiles" })).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Profiles" })).not.toBeInTheDocument();

    await user.click(toggle);
    expect(screen.getByRole("link", { name: "Profiles" })).toBeInTheDocument();
  });

  it("navigates between the three sections", async () => {
    const user = userEvent.setup();
    const router = renderAt("/instances");

    await user.click(screen.getByRole("link", { name: "Profiles" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Installation profiles" }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/profiles");
    expect(screen.getByRole("link", { name: "Profiles" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Instances" })).not.toHaveAttribute("aria-current");

    await user.click(screen.getByRole("link", { name: "Settings" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Dashboard settings" }),
    ).toBeInTheDocument();
  });

  it("sets the color scheme and contrast from the Appearance popover, and stores them (§8.1)", async () => {
    const user = userEvent.setup();
    localStorage.clear();
    renderAt("/instances");
    const root = document.documentElement;
    // jsdom's matchMedia stub (src/test/setup.ts) reports no OS preference: light, standard.
    expect(root).not.toHaveClass("pf-v6-theme-dark");

    await user.click(screen.getByRole("button", { name: "Appearance" }));
    const popover = await screen.findByRole("dialog", { name: "Appearance" });
    const scheme = within(popover).getByRole("group", { name: "Color scheme" });
    const contrast = within(popover).getByRole("group", { name: "Contrast" });
    expect(within(scheme).getByRole("button", { name: "Automatic color scheme" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      within(popover).getByText("“Automatic” honors the browser and system preferences"),
    ).toBeInTheDocument();

    await user.click(within(scheme).getByRole("button", { name: "Dark color scheme" }));
    expect(root).toHaveClass("pf-v6-theme-dark");
    expect(within(scheme).getByRole("button", { name: "Dark color scheme" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(contrast).getByRole("button", { name: "High contrast" }));
    expect(root).toHaveClass("pf-v6-theme-high-contrast");
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("agama-dashboard:v1:settings") ?? "{}")).toMatchObject(
        { colorScheme: "dark", contrast: "high" },
      ),
    );

    await user.click(within(scheme).getByRole("button", { name: "Light color scheme" }));
    await user.click(within(contrast).getByRole("button", { name: "Automatic contrast" }));
    expect(root).not.toHaveClass("pf-v6-theme-dark");
    expect(root).not.toHaveClass("pf-v6-theme-high-contrast");
    await user.click(within(scheme).getByRole("button", { name: "Automatic color scheme" }));
    localStorage.clear();
  });

  it("shows the dashboard origin in the masthead", () => {
    renderAt("/instances");
    expect(screen.getByLabelText("Dashboard origin")).toHaveTextContent(window.location.origin);
  });

  it("redirects unknown routes to Instances", async () => {
    const router = renderAt("/nope");
    await screen.findByRole("heading", { level: 1, name: "Agama instances" });
    expect(router.state.location.pathname).toBe("/instances");
  });
});

describe("query client", () => {
  it("never polls (SPECIFICATION.md §7.7.3)", () => {
    const defaults = createQueryClient().getDefaultOptions().queries;
    expect(defaults?.refetchInterval).toBe(false);
    expect(defaults?.refetchOnWindowFocus).toBe(false);
    expect(defaults?.refetchOnReconnect).toBe(false);
  });
});
