import {
  Dropdown,
  DropdownItem,
  DropdownList,
  Button,
  Flex,
  FlexItem,
  Label,
  List,
  ListItem,
  Popover,
  Progress,
  ProgressMeasureLocation,
  ProgressSize,
  Spinner,
  Stack,
  StackItem,
  Title,
  Tooltip,
} from "@patternfly/react-core";
import CheckCircleIcon from "@patternfly/react-icons/dist/esm/icons/check-circle-icon";
import ClockIcon from "@patternfly/react-icons/dist/esm/icons/clock-icon";
import ExclamationCircleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon";
import ExclamationTriangleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-triangle-icon";
import InProgressIcon from "@patternfly/react-icons/dist/esm/icons/in-progress-icon";
import PowerOffIcon from "@patternfly/react-icons/dist/esm/icons/power-off-icon";
import RebootingIcon from "@patternfly/react-icons/dist/esm/icons/rebooting-icon";
import StopCircleIcon from "@patternfly/react-icons/dist/esm/icons/stop-circle-icon";
import OutlinedCheckCircleIcon from "@patternfly/react-icons/dist/esm/icons/outlined-check-circle-icon";
import QuestionCircleIcon from "@patternfly/react-icons/dist/esm/icons/question-circle-icon";
import { useState, type CSSProperties, type ReactNode } from "react";
import { TOKEN_REFRESH_BEFORE_MS } from "../../api/instanceManager";
import type { FinishAction, Issue } from "../../api/types";
import { hostOf } from "../../model/addresses";
import { FINISH_ACTIONS, FINISH_LABEL } from "../../model/installation";
import type { Instance } from "../../model/instance";
import type { InstanceStatus } from "../../model/status";
import { useConnection, useServices, useSession } from "../../services";
import { downloadBlob } from "../../utils/download";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";
import { useNow } from "../../utils/useNow";
import { ConnectionStatusCell } from "./ConnectionStatus";

/** The icons of the finish actions, in every menu that offers them (§7.7.2). */
export const FINISH_ICON: Record<FinishAction, ReactNode> = {
  reboot: <RebootingIcon />,
  poweroff: <PowerOffIcon />,
  halt: <StopCircleIcon />,
};
import { connectionStateInfo } from "./connectionStates";
import { useInstanceView } from "./useInstanceData";

/** Last known data while offline or reconnecting (§7.4 row 1a, §7.5) */
export const STALE_STYLE: CSSProperties = { opacity: 0.55 };

/** Opens the Agama UI in a new tab, logged in if there is a session (§7.6). */
export function useOpenUi(): (id: string) => void {
  const { manager } = useServices();
  return (id) => {
    const url = manager.uiUrl(id);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };
}

/** Saves the instance's logs as `agama-logs-<host>.tar.gz` (§7.7.2); failures become a toast. */
export function useDownloadLogs(): (instance: Instance) => Promise<void> {
  const { manager, notifications } = useServices();
  return async (instance) => {
    try {
      const blob = await manager.downloadLogs(instance.id);
      downloadBlob(`agama-logs-${hostOf(instance.activeAddress)}.tar.gz`, blob);
    } catch (error) {
      notifications.getState().notify({
        variant: "danger",
        title: t("Cannot download the logs of %s", hostOf(instance.activeAddress)),
        detail: errorMessage(error),
      });
    }
  };
}

/**
 * A link inside a label ("2 issues", "Ready to install") takes the label's text color, underlined
 * as inline links are: the brand link color is hardly readable on the orange label in the dark
 * theme, and the links look the same on every label.
 */
const LINK_IN_LABEL = Object.fromEntries(
  [
    "Color",
    "hover--Color",
    "m-clicked--Color",
    "TextDecorationColor",
    "hover--TextDecorationColor",
    "m-clicked--TextDecorationColor",
  ].map((name) => [`--pf-v6-c-button--m-link--m-inline--${name}`, "var(--pf-v6-c-label--Color)"]),
) as CSSProperties;

/** "2 issues" as a link that opens the list of issues, grouped by scope. */
function IssuesPopover({ issues }: { issues: readonly Issue[] }) {
  const byScope = new Map<string, Issue[]>();
  for (const issue of issues)
    byScope.set(issue.scope, [...(byScope.get(issue.scope) ?? []), issue]);
  return (
    <Popover
      headerContent={t("Issues")}
      bodyContent={
        <Stack hasGutter>
          {[...byScope].map(([scope, list]) => (
            <StackItem key={scope}>
              <Title headingLevel="h4" size="md">
                {scope}
              </Title>
              <List>
                {list.map((issue, index) => (
                  <ListItem key={index}>{issue.description}</ListItem>
                ))}
              </List>
            </StackItem>
          ))}
        </Stack>
      }
    >
      <Button
        variant="link"
        isInline
        aria-label={t("Show %s issues", issues.length)}
        style={LINK_IN_LABEL}
      >
        {t("%s issues", issues.length)}
      </Button>
    </Popover>
  );
}

/**
 * "Ready to install" with the text as a link that opens the Install dialog (§7.7.1), like the
 * issue count of "Not configured"; the action is its tooltip and accessible description.
 */
function ReadyToInstallLabel({ onInstall }: { onInstall: () => void }) {
  return (
    // Never squeezed by the table, which would wrap the link (see "Not configured").
    <Label
      color="green"
      variant="outline"
      icon={<OutlinedCheckCircleIcon />}
      style={{ minWidth: "max-content" }}
    >
      <Tooltip content={t("Install…")}>
        <Button variant="link" isInline style={LINK_IN_LABEL} onClick={onInstall}>
          {t("Ready to install")}
        </Button>
      </Tooltip>
    </Label>
  );
}

/**
 * The installing status fills the Status column, at least 16rem wide, but its changing texts (the
 * step, the package) never size the column: the content takes no width of its own (`width: 0`)
 * and stretches to the wrapper (`min-width: 100%`), which asks the table only for the minimum.
 */
function FillColumn({ children }: { children: ReactNode }) {
  return (
    <div style={{ minWidth: "16rem" }}>
      <div style={{ width: 0, minWidth: "100%" }}>{children}</div>
    </div>
  );
}
const TRUNCATED: CSSProperties = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

/**
 * "Installed" with the text as a link to a menu of the finish actions (§7.7.2): Reboot, Power off
 * and Halt, each asking for confirmation like the row actions.
 */
function InstalledLabel({ onFinish }: { onFinish: (action: FinishAction) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Label color="green" icon={<CheckCircleIcon />} style={{ minWidth: "max-content" }}>
      <Dropdown
        isOpen={open}
        onOpenChange={setOpen}
        onSelect={() => setOpen(false)}
        popperProps={{ appendTo: () => document.body }}
        toggle={(ref) => (
          <Button
            ref={ref}
            variant="link"
            isInline
            style={LINK_IN_LABEL}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {t("Installed")}
          </Button>
        )}
      >
        <DropdownList>
          {FINISH_ACTIONS.map((action) => (
            <DropdownItem key={action} icon={FINISH_ICON[action]} onClick={() => onFinish(action)}>
              {FINISH_LABEL[action]()}…
            </DropdownItem>
          ))}
        </DropdownList>
      </Dropdown>
    </Label>
  );
}

/** The §7.4 badge for a derived status (rows 2–9). */
export function InstanceStatusBadge({
  instance,
  status,
  onInstall,
  onFinish,
}: {
  instance: Instance;
  status: InstanceStatus;
  /** Makes "Ready to install" open the Install dialog */
  onInstall?: ((instance: Instance) => void) | undefined;
  /** Makes "Installed" a menu of the finish actions */
  onFinish?: ((instance: Instance, action: FinishAction) => void) | undefined;
}) {
  const openUi = useOpenUi();
  const downloadLogs = useDownloadLogs();
  switch (status.kind) {
    case "waitingForInput":
      return (
        <Flex spaceItems={{ default: "spaceItemsSm" }} alignItems={{ default: "alignItemsCenter" }}>
          <Label color="orange" icon={<QuestionCircleIcon />}>
            {t("Waiting for input (%s)", status.questions)}
          </Label>
          <Button variant="link" isInline onClick={() => openUi(instance.id)}>
            {t("Open UI")}
          </Button>
        </Flex>
      );
    case "installing": {
      const { percent, step, detail } = status.progress;
      const title = [t("Installing"), step].filter(Boolean).join(" – ");
      // Truncated texts in a column-filling box: the step and the package change all the time,
      // and the Status column would otherwise change its width with each of them.
      return percent === null ? (
        <FillColumn>
          <Flex
            spaceItems={{ default: "spaceItemsSm" }}
            alignItems={{ default: "alignItemsCenter" }}
            flexWrap={{ default: "nowrap" }}
          >
            <Spinner size="md" aria-label={t("Installing")} />
            <span title={title} style={TRUNCATED}>
              {title}
            </span>
          </Flex>
        </FillColumn>
      ) : (
        <FillColumn>
          <Progress
            value={percent}
            title={title}
            isTitleTruncated
            size={ProgressSize.sm}
            measureLocation={ProgressMeasureLocation.outside}
            helperText={
              detail ? (
                <span title={detail} style={{ ...TRUNCATED, display: "block" }}>
                  {detail}
                </span>
              ) : undefined
            }
            aria-label={title}
          />
        </FillColumn>
      );
    }
    case "installed":
      return onFinish ? (
        <InstalledLabel onFinish={(action) => onFinish(instance, action)} />
      ) : (
        <Label color="green" icon={<CheckCircleIcon />}>
          {t("Installed")}
        </Label>
      );
    case "failed":
      return (
        <Flex spaceItems={{ default: "spaceItemsSm" }} alignItems={{ default: "alignItemsCenter" }}>
          <Label color="red" icon={<ExclamationCircleIcon />}>
            {t("Installation failed")}
          </Label>
          <Button variant="link" isInline onClick={() => openUi(instance.id)}>
            {t("Open UI")}
          </Button>
          <Button variant="link" isInline onClick={() => void downloadLogs(instance)}>
            {t("Download logs")}
          </Button>
        </Flex>
      );
    case "busy":
      return (
        <Label color="blue" icon={<InProgressIcon />}>
          {[t("Busy"), status.tasks[0]?.description].filter(Boolean).join(" – ")}
        </Label>
      );
    case "productNotSelected":
      return <Label status="info">{t("Product not selected")}</Label>;
    case "notConfigured": {
      // "Not configured (%s)", with the issue count as the link that shows them.
      const [before = "", after = ""] = t("Not configured (%s)").split("%s");
      return (
        // Never truncated: the table would otherwise squeeze the label and hide the link.
        <Label
          color="orange"
          icon={<ExclamationTriangleIcon />}
          style={{ minWidth: "max-content" }}
        >
          {before}
          <IssuesPopover issues={status.issues} />
          {after}
        </Label>
      );
    }
    case "readyToInstall":
      return onInstall ? (
        <ReadyToInstallLabel onInstall={() => onInstall(instance)} />
      ) : (
        <Label color="green" variant="outline" icon={<OutlinedCheckCircleIcon />}>
          {t("Ready to install")}
        </Label>
      );
    case "unknownStage":
      return (
        <Label color="grey" icon={<QuestionCircleIcon />}>
          {t('Unknown stage "%s"', status.stage)}
        </Label>
      );
  }
}

/** "Expires soon" when the token expires within 5 min and no silent re-login worked (§7.3.2). */
function ExpiryBadge({ id }: { id: string }) {
  const session = useSession(id);
  const now = useNow(30_000);
  if (!session || session.expiresAt - now > TOKEN_REFRESH_BEFORE_MS) return null;
  return (
    <Label color="orange" variant="outline" icon={<ClockIcon />} isCompact>
      {t("Session expires soon")}
    </Label>
  );
}

interface Props {
  instance: Instance;
  onEditAddress?: (instance: Instance) => void;
  onLogin?: (instance: Instance) => void;
  /** "Ready to install" opens the Install dialog (§7.7.1) */
  onInstall?: (instance: Instance) => void;
  /** "Installed" offers the finish actions (§7.7.2) */
  onFinish?: (instance: Instance, action: FinishAction) => void;
}

/** The Status column (§7.4): the connection state, or the installer status once connected. */
export function InstanceStatusCell({
  instance,
  onEditAddress,
  onLogin,
  onInstall,
  onFinish,
}: Props) {
  const { state } = useConnection(instance.id);
  const view = useInstanceView(instance);

  if (state !== "connected" && state !== "reconnecting") {
    return (
      <ConnectionStatusCell
        instance={instance}
        {...(onEditAddress ? { onEditAddress } : {})}
        {...(onLogin ? { onLogin } : {})}
      />
    );
  }
  const reconnecting = state === "reconnecting";
  const info = connectionStateInfo(state);
  return (
    <Flex
      direction={{ default: "column" }}
      spaceItems={{ default: "spaceItemsSm" }}
      alignItems={{ default: "alignItemsFlexStart" }}
    >
      {reconnecting && (
        <FlexItem>
          <Label color={info.color} icon={info.icon}>
            {info.title}
          </Label>
        </FlexItem>
      )}
      <FlexItem
        // Full width, so the installing progress can fill the column (labels keep their size).
        alignSelf={{ default: "alignSelfStretch" }}
        data-testid="instance-status"
        data-stale={reconnecting || undefined}
        style={reconnecting ? STALE_STYLE : undefined}
      >
        {view.status ? (
          // Not while reconnecting: Install needs a connection (the status shown is stale).
          <InstanceStatusBadge
            instance={instance}
            status={view.status}
            onInstall={reconnecting ? undefined : onInstall}
            onFinish={reconnecting ? undefined : onFinish}
          />
        ) : (
          <Label color="blue" icon={<InProgressIcon />}>
            {t("Loading…")}
          </Label>
        )}
      </FlexItem>
      <FlexItem>
        <ExpiryBadge id={instance.id} />
      </FlexItem>
    </Flex>
  );
}
