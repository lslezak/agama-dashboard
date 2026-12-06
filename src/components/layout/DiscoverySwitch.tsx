import { Button, Content, Popover, Spinner, Switch } from "@patternfly/react-core";
import ExclamationTriangleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-triangle-icon";
import ExternalLinkAltIcon from "@patternfly/react-icons/dist/esm/icons/external-link-alt-icon";
import { useEffect, useId, useRef, useState } from "react";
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

/**
 * What the popover of the switch says (§7.9.1); `page`: the server's status page. `body` is also
 * the switch's accessible description; for a problem the popover shows the details instead.
 */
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
    case "notRunning":
      return { title, body: t("Start it on this computer to find the Agama instances.") };
    case "originNotAllowed":
      return { title, body: t("Restart it with this dashboard's origin, then check again.") };
    default:
      return { title, body: t("Start the latest version, then check again.") };
  }
}

/**
 * Discovery in the masthead (SPECIFICATION.md §8.1, §7.9): the on/off switch with a popover that
 * shows the discovery server's state on hover and focus. While the server is unavailable or cannot
 * search, a warning icon next to the switch marks it, and the popover, a warning then, also opens
 * from the icon and tells how to fix it. The popover is rendered right after them, so that the
 * keyboard reaches its buttons and links (the command's copy button, Check again, Settings).
 */
export function DiscoverySwitch() {
  const { settings } = useServices();
  const enabled = useSettings((state) => state.settings.discovery);
  const state = useDiscovery((s) => s);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const statusId = useId();
  const problem = enabled && discoveryHasProblem(state);
  const status = statusText(state, enabled);
  const details = problem && state.status !== "connected";

  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const show = () => {
    clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hide = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };
  const close = () => {
    clearTimeout(closeTimer.current);
    setOpen(false);
  };

  return (
    // The masthead toolbar stretches its items: centre them. Focus events of the switch, the icon
    // and the popover (also while moving between them) bubble here, not to Popper's listener.
    <div
      style={{ display: "flex", alignItems: "center", gap: "var(--pf-t--global--spacer--sm)" }}
      onFocus={show}
      onBlur={hide}
    >
      <div
        ref={triggerRef}
        style={{ display: "flex", alignItems: "center", gap: "var(--pf-t--global--spacer--sm)" }}
      >
        <Switch
          id="masthead-discovery"
          label={t("mDNS discovery")}
          isChecked={enabled}
          aria-describedby={statusId}
          onChange={(_event, on) =>
            settings.getState().update({ discovery: on, discoveryChosen: true })
          }
        />
        {/* The status for screen readers, which do not get the hover popover */}
        <span id={statusId} className="pf-v6-screen-reader">
          {`${status.title}. ${status.body}`}
        </span>
        {enabled && state.status === "connecting" && <Spinner size="md" aria-hidden />}
        {problem && (
          <Button
            variant="plain"
            aria-label={t("Discovery server problem")}
            aria-describedby={statusId}
            onClick={show}
            icon={
              <ExclamationTriangleIcon color="var(--pf-t--global--icon--color--status--warning--default)" />
            }
          />
        )}
      </div>
      <Popover
        triggerRef={triggerRef}
        triggerAction="hover"
        isVisible={open}
        shouldOpen={show}
        shouldClose={hide}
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
        {...(problem
          ? {
              alertSeverityVariant: "warning" as const,
              alertSeverityScreenReaderText: t("Warning:"),
              headerIcon: <ExclamationTriangleIcon />,
            }
          : {})}
        bodyContent={
          details ? (
            <DiscoveryProblem state={state} titled={false} />
          ) : (
            <Content component="p">{status.body}</Content>
          )
        }
        footerContent={
          <Link to="/settings#discovery" onClick={close}>
            {t("Settings")}
          </Link>
        }
        maxWidth={details ? "30rem" : "24rem"}
        distance={12}
        position="bottom"
        appendTo="inline"
      />
    </div>
  );
}
