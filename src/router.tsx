import { createHashRouter, Navigate, type RouteObject } from "react-router";
import { AboutPage } from "./components/about/AboutPage";
import { AppLayout } from "./components/layout/AppLayout";
import { InstancesPage } from "./components/instances/InstancesPage";
import { ProfilesPage } from "./components/profiles/ProfilesPage";
import { SettingsPage } from "./components/settings/SettingsPage";

/** Hash routes (`#/instances`) work on any static server without rewrites (SPECIFICATION.md §5.2). */
export const routes: RouteObject[] = [
  {
    path: "/",
    element: <AppLayout />,
    children: [
      { index: true, element: <Navigate to="/instances" replace /> },
      { path: "instances", element: <InstancesPage /> },
      { path: "profiles", element: <ProfilesPage /> },
      {
        // Monaco is large: the editor is loaded only when opened (§11).
        path: "profiles/:id",
        lazy: async () => ({
          Component: (await import("./components/profiles/ProfileEditorPage")).ProfileEditorPage,
        }),
      },
      { path: "settings", element: <SettingsPage /> },
      { path: "about", element: <AboutPage /> },
      { path: "*", element: <Navigate to="/instances" replace /> },
    ],
  },
];

export function createRouter() {
  return createHashRouter(routes);
}
