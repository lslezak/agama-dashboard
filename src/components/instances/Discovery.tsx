import {
  Alert,
  Button,
  ClipboardCopy,
  Content,
  Spinner,
  Stack,
  StackItem,
  Tooltip,
} from "@patternfly/react-core";
import SearchIcon from "@patternfly/react-icons/dist/esm/icons/search-icon";
import { useMemo, type ReactNode } from "react";
import type { DiscoveryState } from "../../api/discovery";
import { currentNames, discoveryCommand } from "../../model/discovery";
import { useDiscovery, useInstances, useServices } from "../../services";
import { t } from "../../utils/i18n";
import { useLocalNetworkPermission } from "../../utils/useLocalNetworkPermission";

/** The command that starts the discovery server, with a copy button (agama-discovery-server §9.1). */
export function DiscoveryCommand({ address, origin }: { address: string; origin?: string }) {
  const command = discoveryCommand(address) + (origin ? ` --allow-origin ${origin}` : "");
  return (
    <ClipboardCopy
      isReadOnly
      hoverTip={t("Copy the command")}
      clickTip={t("Copied")}
      textAriaLabel={t("Command")}
      toggleAriaLabel={t("Show the command")}
    >
      {command}
    </ClipboardCopy>
  );
}

/** Whether the discovery server is on but does not work: not reachable, or cannot search. */
export function discoveryHasProblem(state: DiscoveryState): boolean {
  return (
    state.status === "notRunning" ||
    state.status === "originNotAllowed" ||
    state.status === "incompatible" ||
    (state.status === "connected" && !state.mdnsReady)
  );
}

/** The headline of the discovery server's state (§7.9.1) */
export function discoveryTitle(state: DiscoveryState): string {
  switch (state.status) {
    case "connected":
      return state.mdnsReady
        ? t("Discovery server %s", state.version ?? "?")
        : t("The discovery server cannot search the network");
    case "notRunning":
      return t("The discovery server is not running");
    case "originNotAllowed":
      return t("The discovery server at %s does not allow this dashboard", state.address);
    case "incompatible":
      return state.problem ?? t("Incompatible discovery server");
    default:
      return t("Discovery server");
  }
}

/** What the connected discovery server has found (§7.9.2) */
export function foundText(state: DiscoveryState): string {
  const found = state.instances.filter((i) => i.state === "active").length;
  const text =
    found === 0
      ? t("No Agama instances found in the network yet.")
      : found === 1
        ? t("1 instance found in the network, added to the list.")
        : t("%s instances found in the network, added to the list.", found);
  return state.source === "fake" ? `${text} ${t("(fake source)")}` : text;
}

/**
 * What the dashboard knows about the discovery server when it is not connected: how to start it,
 * or what is wrong (§7.9.1). `null` when connected or switched off. `titled`: the problems that
 * need the user come in an alert with `discoveryTitle`; otherwise the caller shows the title.
 */
export function DiscoveryProblem({ state, titled }: { state: DiscoveryState; titled: boolean }) {
  const { discovery } = useServices();
  const permission = useLocalNetworkPermission();
  const { status, address } = state;
  const checkAgain = (
    <Button variant="link" isInline onClick={() => discovery.retryNow()}>
      {t("Check again")}
    </Button>
  );
  const warning = (body: ReactNode) =>
    titled ? (
      <Alert isInline variant="warning" title={discoveryTitle(state)}>
        {body}
      </Alert>
    ) : (
      body
    );
  switch (status) {
    case "connecting":
      return (
        <Content component="p">
          <Spinner size="md" aria-hidden />{" "}
          {t("Connecting to the discovery server at %s…", address)}
        </Content>
      );
    case "notRunning":
      return (
        <Stack hasGutter>
          <StackItem>
            <Content component="p">
              {t(
                "Find the Agama instances in your network automatically: start the Agama discovery server on this computer. It needs Node.js; npm asks before it installs the server.",
              )}
            </Content>
          </StackItem>
          <StackItem>
            <DiscoveryCommand address={address} />
          </StackItem>
          <StackItem>
            <Content component="small">
              {t("The dashboard looks for it at %s and connects when it runs.", address)}{" "}
              {checkAgain}
            </Content>
          </StackItem>
          {permission === "prompt" && (
            <StackItem>
              <Content component="small">
                {t(
                  "The browser may ask to allow this site to access devices on your local network, which includes the discovery server. Allow it.",
                )}
              </Content>
            </StackItem>
          )}
        </Stack>
      );
    case "originNotAllowed":
      return warning(
        <Stack hasGutter>
          <StackItem>{t("Restart it with this dashboard's origin, then check again:")}</StackItem>
          <StackItem>
            <DiscoveryCommand address={address} origin={window.location.origin} />
          </StackItem>
          <StackItem>{checkAgain}</StackItem>
        </Stack>,
      );
    case "incompatible":
      return warning(
        <Stack hasGutter>
          <StackItem>{t("Start the latest version, then check again:")}</StackItem>
          <StackItem>
            <DiscoveryCommand address={address} />
          </StackItem>
          <StackItem>{checkAgain}</StackItem>
        </Stack>,
      );
    default:
      return null;
  }
}

/**
 * Starts a scan of the network (§7.9.2), next to "Add". Only when discovery is on; unavailable
 * while the server is not connected (its state is in the masthead) and during a scan.
 */
export function ScanButton() {
  const { discovery } = useServices();
  const status = useDiscovery((state) => state.status);
  const scanning = useDiscovery((state) => state.scanning);
  if (status === "off") return null;
  const connected = status === "connected";
  const button = (
    <Button
      variant="secondary"
      // The spinner replaces the icon during a scan.
      {...(scanning ? {} : { icon: <SearchIcon /> })}
      isLoading={scanning}
      spinnerAriaValueText={t("Searching the network…")}
      isAriaDisabled={!connected || scanning}
      onClick={() => discovery.scan()}
    >
      {t("Scan")}
    </Button>
  );
  return connected ? (
    button
  ) : (
    <Tooltip
      content={t(
        "The discovery server is not available. The icon next to the Discovery switch at the top tells why.",
      )}
    >
      {button}
    </Tooltip>
  );
}

/**
 * The current `.local` names of the registered instances, by id (§7.9.2): the only names shown.
 * Empty while discovery is off or the server is not connected.
 */
export function useCurrentNames(): Map<string, string[]> {
  const discovered = useDiscovery((state) => state.instances);
  const registered = useInstances((state) => state.instances);
  return useMemo(() => currentNames(discovered, registered), [discovered, registered]);
}

/** The current `.local` names of one instance (§7.9.2) */
export function useInstanceNames(id: string): string[] {
  return useCurrentNames().get(id) ?? NO_NAMES;
}
const NO_NAMES: string[] = [];

/**
 * The registered instances the discovery server lists as active: they cannot be removed while it
 * does, because they would be added again (§7.9.2).
 */
export function useDiscoveredIds(): Set<string> {
  const names = useCurrentNames();
  return useMemo(() => new Set(names.keys()), [names]);
}

/** Why an instance cannot be removed now */
export const DISCOVERED_REMOVE_BLOCKER = () =>
  t(
    "Found by the discovery server, which would add it again. Switch mDNS discovery off at the top to remove it.",
  );
