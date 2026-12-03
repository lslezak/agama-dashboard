import {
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
} from "@patternfly/react-core";
import CheckCircleIcon from "@patternfly/react-icons/dist/esm/icons/check-circle-icon";
import ClockIcon from "@patternfly/react-icons/dist/esm/icons/clock-icon";
import ExclamationCircleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon";
import ExclamationTriangleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-triangle-icon";
import InProgressIcon from "@patternfly/react-icons/dist/esm/icons/in-progress-icon";
import OutlinedCheckCircleIcon from "@patternfly/react-icons/dist/esm/icons/outlined-check-circle-icon";
import QuestionCircleIcon from "@patternfly/react-icons/dist/esm/icons/question-circle-icon";
import type { CSSProperties } from "react";
import { TOKEN_REFRESH_BEFORE_MS } from "../../api/instanceManager";
import type { Issue } from "../../api/types";
import { hostOf } from "../../model/addresses";
import type { Instance } from "../../model/instance";
import type { InstanceStatus } from "../../model/status";
import { useConnection, useServices, useSession } from "../../services";
import { downloadBlob } from "../../utils/download";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";
import { useNow } from "../../utils/useNow";
import { ConnectionStatusCell } from "./ConnectionStatus";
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
      <Button variant="link" isInline>
        {t("Show issues")}
      </Button>
    </Popover>
  );
}

/** The §7.4 badge for a derived status (rows 2–9). */
export function InstanceStatusBadge({
  instance,
  status,
}: {
  instance: Instance;
  status: InstanceStatus;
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
      return percent === null ? (
        <Flex spaceItems={{ default: "spaceItemsSm" }} alignItems={{ default: "alignItemsCenter" }}>
          <Spinner size="md" aria-label={t("Installing")} />
          <span>{title}</span>
        </Flex>
      ) : (
        <Progress
          value={percent}
          title={title}
          size={ProgressSize.sm}
          measureLocation={ProgressMeasureLocation.outside}
          helperText={detail}
          aria-label={title}
          style={{ minWidth: "14rem" }}
        />
      );
    }
    case "installed":
      return (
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
    case "notConfigured":
      return (
        <Flex spaceItems={{ default: "spaceItemsSm" }} alignItems={{ default: "alignItemsCenter" }}>
          <Label color="orange" icon={<ExclamationTriangleIcon />}>
            {t("Not configured (%s issues)", status.issues.length)}
          </Label>
          <IssuesPopover issues={status.issues} />
        </Flex>
      );
    case "readyToInstall":
      return (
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
}

/** The Status column (§7.4): the connection state, or the installer status once connected. */
export function InstanceStatusCell({ instance, onEditAddress, onLogin }: Props) {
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
        data-testid="instance-status"
        data-stale={reconnecting || undefined}
        style={reconnecting ? STALE_STYLE : undefined}
      >
        {view.status ? (
          <InstanceStatusBadge instance={instance} status={view.status} />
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
