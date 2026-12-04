import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import { BUILD_INFO } from "../../buildInfo";
import { routes } from "../../router";
import { createServices } from "../../services";
import { FakeAgama } from "../../test/fakeAgama";
import { BuildFooter } from "./AboutPage";

function renderAt(path: string) {
  const fake = new FakeAgama();
  const services = createServices({
    discovery: null,
    storage: null,
    sessionStorage: null,
    fetch: fake.fetch,
    createSocket: fake.createSocket,
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} services={services} storage={localStorage} />);
  return router;
}

afterEach(() => localStorage.clear());

describe("About page (§8.5)", () => {
  it("is in the navigation and describes the dashboard and its use", async () => {
    const user = userEvent.setup();
    const router = renderAt("/instances");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    await user.click(within(nav).getByRole("link", { name: "About" }));
    expect(router.state.location.pathname).toBe("/about");
    expect(screen.getByRole("heading", { level: 1, name: "About Agama Dashboard" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "What it is" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "How to use it" })).toBeVisible();
    // The steps carry the real boot parameter and discovery command, ready to copy.
    expect(screen.getByRole("textbox", { name: "Boot parameter" })).toHaveValue(
      `inst.cors=${window.location.origin}`,
    );
    expect(screen.getByRole("textbox", { name: "Command" })).toHaveValue(
      "npx agama-discovery-server@latest",
    );

    await user.click(screen.getByRole("link", { name: "Go to Profiles" }));
    expect(router.state.location.pathname).toBe("/profiles");
  });

  it("ends with the build date and the commit, linked to its sources", () => {
    renderAt("/about");
    const footer = screen.getByText(/^Built on /).closest("footer");
    // The values vite.config.ts put in at build time, here from this checkout
    expect(footer).toHaveTextContent(/^Built on .+\./);
    if (BUILD_INFO.commit) expect(footer).toHaveTextContent(BUILD_INFO.commit);
  });

  it.each([
    [
      "with a link to the sources",
      { commit: "03f6398", sourceUrl: "https://github.com/o/r/tree/03f6398abc", modified: false },
      "from commit 03f6398",
    ],
    ["without a known commit", { modified: false }, "Built on"],
    ["from uncommitted changes", { commit: "03f6398", modified: true }, "includes uncommitted"],
  ])("shows the build %s", (_name, build, text) => {
    render(<BuildFooter build={{ date: "2026-12-04T18:14:00Z", ...build }} />);
    const footer = document.body;
    // English and UTC, whatever the browser's language and time zone
    expect(footer).toHaveTextContent(/^Built on December 4, 2026 at 18:14 UTC\b/);
    expect(footer).toHaveTextContent(text);
    const link = screen.queryByRole("link");
    if ("sourceUrl" in build) {
      expect(link).toHaveAttribute("href", build.sourceUrl);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAccessibleName("03f6398");
    } else {
      expect(link).not.toBeInTheDocument();
    }
    if (!("commit" in build)) expect(footer).not.toHaveTextContent("commit");
  });
});
