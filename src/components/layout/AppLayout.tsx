import {
  Masthead,
  MastheadBrand,
  MastheadContent,
  MastheadLogo,
  MastheadMain,
  Nav,
  NavItem,
  NavList,
  Page,
  PageSidebar,
  PageSidebarBody,
  Content,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from "@patternfly/react-core";
import { Link, Outlet, useLocation } from "react-router";
import { t } from "../../utils/i18n";
import { Notifications } from "../common/Notifications";
import { AppearanceSettings } from "./AppearanceSettings";

const NAV_ITEMS = [
  { to: "/instances", label: () => t("Instances") },
  { to: "/profiles", label: () => t("Profiles") },
  { to: "/settings", label: () => t("Settings") },
];

/**
 * Page frame (SPECIFICATION.md §8.1): masthead with the dashboard origin and the appearance settings,
 * vertical navigation.
 */
export function AppLayout() {
  const { pathname } = useLocation();
  const masthead = (
    <Masthead>
      <MastheadMain>
        <MastheadBrand>
          <MastheadLogo component="span">{t("Agama Dashboard")}</MastheadLogo>
        </MastheadBrand>
      </MastheadMain>
      <MastheadContent>
        <Toolbar isFullHeight isStatic>
          <ToolbarContent>
            <ToolbarItem>
              {/* The masthead toolbar stretches its items; centre the text on the switch. */}
              <Content
                component="small"
                aria-label={t("Dashboard origin")}
                style={{ alignSelf: "center" }}
              >
                {window.location.origin}
              </Content>
            </ToolbarItem>
            <ToolbarItem align={{ default: "alignEnd" }}>
              <AppearanceSettings />
            </ToolbarItem>
          </ToolbarContent>
        </Toolbar>
      </MastheadContent>
    </Masthead>
  );

  const sidebar = (
    <PageSidebar>
      <PageSidebarBody>
        <Nav aria-label={t("Main navigation")}>
          <NavList>
            {NAV_ITEMS.map(({ to, label }) => (
              <NavItem key={to} isActive={pathname === to || pathname.startsWith(`${to}/`)}>
                <Link to={to}>{label()}</Link>
              </NavItem>
            ))}
          </NavList>
        </Nav>
      </PageSidebarBody>
    </PageSidebar>
  );

  return (
    // Desktop only (minimum width 1280 px, §1.3): the sidebar is always open, no toggle.
    <Page masthead={masthead} sidebar={sidebar} mainContainerId="main-content">
      <Outlet />
      <Notifications />
    </Page>
  );
}
