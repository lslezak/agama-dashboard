import {
  Masthead,
  MastheadBrand,
  MastheadContent,
  MastheadLogo,
  MastheadMain,
  MastheadToggle,
  Nav,
  NavItem,
  NavList,
  Page,
  PageSidebar,
  PageSidebarBody,
  PageToggleButton,
  Content,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from "@patternfly/react-core";
import CogIcon from "@patternfly/react-icons/dist/esm/icons/cog-icon";
import FileCodeIcon from "@patternfly/react-icons/dist/esm/icons/file-code-icon";
import InfoCircleIcon from "@patternfly/react-icons/dist/esm/icons/info-circle-icon";
import ServerIcon from "@patternfly/react-icons/dist/esm/icons/server-icon";
import { Link, Outlet, useLocation } from "react-router";
import { t } from "../../utils/i18n";
import { Notifications } from "../common/Notifications";
import { AppearanceSettings } from "./AppearanceSettings";
import { DiscoverySwitch } from "./DiscoverySwitch";

const NAV_ITEMS = [
  { to: "/instances", label: () => t("Instances"), icon: <ServerIcon /> },
  { to: "/profiles", label: () => t("Profiles"), icon: <FileCodeIcon /> },
  { to: "/settings", label: () => t("Settings"), icon: <CogIcon /> },
  { to: "/about", label: () => t("About"), icon: <InfoCircleIcon /> },
];

/**
 * Page frame (SPECIFICATION.md §8.1): masthead with the navigation toggle (hamburger), the dashboard
 * origin, the discovery switch with its state (§7.9) and the appearance settings; vertical navigation.
 */
export function AppLayout() {
  const { pathname } = useLocation();
  const masthead = (
    <Masthead>
      <MastheadMain>
        <MastheadToggle>
          {/* Shows and hides the navigation; PatternFly keeps the state (open on wide screens). */}
          <PageToggleButton isHamburgerButton aria-label={t("Main navigation")} />
        </MastheadToggle>
        <MastheadBrand>
          {/* The logo box is as high as the toggle, made for an image: centre the text in it. */}
          <MastheadLogo component="span" style={{ display: "flex", alignItems: "center" }}>
            {t("Agama Dashboard")}
          </MastheadLogo>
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
              <DiscoverySwitch />
            </ToolbarItem>
            <ToolbarItem>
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
            {NAV_ITEMS.map(({ to, label, icon }) => (
              <NavItem key={to} isActive={pathname === to || pathname.startsWith(`${to}/`)}>
                {/* NavItem's `icon` prop is not applied to a router Link child: PF's markup here. */}
                <Link to={to}>
                  <span className="pf-v6-c-nav__link-icon">{icon}</span>
                  <span className="pf-v6-c-nav__link-text">{label()}</span>
                </Link>
              </NavItem>
            ))}
          </NavList>
        </Nav>
      </PageSidebarBody>
    </PageSidebar>
  );

  return (
    <Page masthead={masthead} sidebar={sidebar} isManagedSidebar mainContainerId="main-content">
      <Outlet />
      <Notifications />
    </Page>
  );
}
