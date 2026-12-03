import { createHashRouter, Navigate, type RouteObject } from "react-router";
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
      { path: "settings", element: <SettingsPage /> },
      { path: "*", element: <Navigate to="/instances" replace /> },
    ],
  },
];

export function createRouter() {
  return createHashRouter(routes);
}
