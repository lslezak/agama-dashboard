import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { App } from "./App";
import { routes } from "./router";
import { createQueryClient } from "./queryClient";

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

describe("App shell", () => {
  it("redirects / to the Instances page", async () => {
    const router = renderAt("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Instances" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/instances");
  });

  it("navigates between the three sections", async () => {
    const user = userEvent.setup();
    const router = renderAt("/instances");

    await user.click(screen.getByRole("link", { name: "Profiles" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Profiles" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/profiles");
    expect(screen.getByRole("link", { name: "Profiles" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Instances" })).not.toHaveAttribute("aria-current");

    await user.click(screen.getByRole("link", { name: "Settings" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
  });

  it("shows the dashboard origin in the masthead", () => {
    renderAt("/instances");
    expect(screen.getByLabelText("Dashboard origin")).toHaveTextContent(window.location.origin);
  });

  it("redirects unknown routes to Instances", async () => {
    const router = renderAt("/nope");
    await screen.findByRole("heading", { level: 1, name: "Instances" });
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
