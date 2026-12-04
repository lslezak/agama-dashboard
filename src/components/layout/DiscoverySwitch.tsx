import { Button, Content, Popover, Spinner, Switch } from "@patternfly/react-core";
import ExclamationTriangleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-triangle-icon";
import ExternalLinkAltIcon from "@patternfly/react-icons/dist/esm/icons/external-link-alt-icon";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { DiscoveryState } from "../../api/discovery";
import { useDiscovery, useServices, useSettings } from "../../services";
import { t } from "../../utils/i18n";
import {
  DiscoveryProblem,
  discoveryHasProblem,
  discoveryTitle,
  foundText,
} from "../instances/Discovery";

/** How long the status popover stays after the pointer or the focus left: time to reach it */
const CLOSE_DELAY_MS = 300;

/** The warning look of a popover */
const warning = () => ({
  alertSeverityVariant: "warning" as const,
  alertSeverityScreenReaderText: t("Warning:"),
  headerIcon: <ExclamationTriangleIcon />,
});

/** What the status popover of the switch says (§7.9.1); `page`: the server's status page */
function statusText(
  state: DiscoveryState,
  enabled: boolean,
): { title: string; body: string; page?: string } {
  if (!enabled) {
    return {
      title: t("Discovery is off"),
      body: t(
        "Switch it on to add the Agama instances in your network automatically. It needs the discovery server on this computer.",
      ),
    };
  }
  const title = discoveryTitle(state);
  switch (state.status) {
    case "connected":
      return {
        title,
        ...(state.mdnsReady ? { page: `${state.address}/` } : {}),
        body: state.mdnsReady
          ? state.scanning
            ? t("Searching the network…")
            : foundText(state)
          : (state.problem ?? t("Check that the firewall allows multicast DNS (UDP port 5353).")),
      };
    case "connecting":
      return { title, body: t("Connecting to the discovery server at %s…", state.address) };
    default:
      return { title, body: t("The warning icon next to the switch tells how to fix it.") };
  }
}

/** The link to the discovery settings, at the foot of both popovers */
function SettingsLink({ onClick }: { onClick: () => void }): ReactNode {
  return (
    <Link to="/settings#discovery" onClick={onClick}>
      {t("Settings")}
    </Link>
  );
}

/**
 * Discovery in the masthead (SPECIFICATION.md §8.1, §7.9): the on/off switch with a popover that
 * shows the discovery server's state on hover and focus. A warning icon while it is unavailable or
 * cannot search opens the details, how to fix it, in a popover of its own.
 */
export function DiscoverySwitch() {
  const { settings } = useServices();
  const enabled = useSettings((state) => state.settings.discovery);
  const state = useDiscovery((s) => s);
  const [statusOpen, setStatusOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const switchRef = useRef<HTMLDivElement>(null);
  const warningRef = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const statusId = useId();
  const problem = enabled && discoveryHasProblem(state);
  const status = statusText(state, enabled);
  // The problem is gone, and with it the warning icon: its popover does not come back with the next.
  if (!problem && detailsOpen) setDetailsOpen(false);

  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const showStatus = () => {
    clearTimeout(closeTimer.current);
    if (!detailsOpen) setStatusOpen(true);
  };
  const hideStatus = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setStatusOpen(false), CLOSE_DELAY_MS);
  };
  const closeAll = () => {
    clearTimeout(closeTimer.current);
    setStatusOpen(false);
    setDetailsOpen(false);
  };

  return (
    // The masthead toolbar stretches its items: centre them.
    <div style={{ display: "flex", alignItems: "center", gap: "var(--pf-t--global--spacer--sm)" }}>
      {/* The input inside gets the focus: its focus events bubble here, not to Popper's listener. */}
      <div ref={switchRef} onFocus={showStatus} onBlur={hideStatus}>
        <Switch
          id="masthead-discovery"
          label={t("mDNS discovery")}
          isChecked={enabled}
          aria-describedby={statusId}
          onChange={(_event, on) => settings.getState().update({ discovery: on })}
        />
        {/* The status for screen readers, which do not get the hover popover */}
        <span id={statusId} className="pf-v6-screen-reader">
          {`${status.title}. ${status.body}`}
        </span>
      </div>
      <Popover
        triggerRef={switchRef}
        triggerAction="hover"
        isVisible={statusOpen}
        shouldOpen={showStatus}
        shouldClose={hideStatus}
        aria-label={t("Discovery server")}
        headerContent={
          status.page ? (
            // The server's status page (agama-discovery-server §5.6)
            <a href={status.page} target="_blank" rel="noopener noreferrer">
              {status.title} <ExternalLinkAltIcon aria-hidden />
            </a>
          ) : (
            status.title
          )
        }
        {...(problem ? warning() : {})}
        bodyContent={<Content component="p">{status.body}</Content>}
        footerContent={<SettingsLink onClick={closeAll} />}
        maxWidth="24rem"
        distance={12}
        position="bottom"
        appendTo={() => document.body}
      />
      {enabled && state.status === "connecting" && <Spinner size="md" aria-hidden />}
      {problem && (
        <>
          <Button
            ref={warningRef}
            variant="plain"
            aria-label={t("Discovery server problem")}
            icon={
              <ExclamationTriangleIcon color="var(--pf-t--global--icon--color--status--warning--default)" />
            }
          />
          <Popover
            triggerRef={warningRef}
            isVisible={detailsOpen}
            shouldOpen={() => {
              closeAll();
              setDetailsOpen(true);
            }}
            shouldClose={() => setDetailsOpen(false)}
            aria-label={t("Discovery server")}
            headerContent={discoveryTitle(state)}
            {...warning()}
            bodyContent={
              state.status === "connected" ? (
                <Content component="p">{status.body}</Content>
              ) : (
                <DiscoveryProblem state={state} titled={false} />
              )
            }
            footerContent={<SettingsLink onClick={closeAll} />}
            maxWidth="30rem"
            position="bottom-end"
            appendTo={() => document.body}
          />
        </>
      )}
    </div>
  );
}
