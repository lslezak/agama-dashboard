import {
  Alert,
  Button,
  Flex,
  FlexItem,
  Label,
  Popover,
  Stack,
  StackItem,
} from "@patternfly/react-core";
import OutlinedQuestionCircleIcon from "@patternfly/react-icons/dist/esm/icons/outlined-question-circle-icon";
import type { Instance } from "../../model/instance";
import { useConnection, useServices } from "../../services";
import { t } from "../../utils/i18n";
import { CorsBootParameter } from "../common/CorsNote";
import { connectionStateInfo } from "./connectionStates";

/**
 * Opens the instance's ping URL in a new tab, where the user accepts the self-signed certificate
 * (SPECIFICATION.md §7.2.2).
 */
export function openCertificatePage(address: string): void {
  window.open(`${address}/api/ping`, "_blank", "noopener");
}

/**
 * Calls `callback` once, when the user comes back to this tab or window (it is visible and has the
 * focus again), e.g. after accepting a certificate in the tab `openCertificatePage` opened.
 */
export function whenBack(callback: () => void): void {
  const onBack = () => {
    if (document.visibilityState !== "visible" || !document.hasFocus()) return;
    document.removeEventListener("visibilitychange", onBack);
    window.removeEventListener("focus", onBack);
    callback();
  };
  // The certificate page may open in a tab (visibility) or in a window (focus).
  document.addEventListener("visibilitychange", onBack);
  window.addEventListener("focus", onBack);
}

interface ActionsProps {
  instance: Instance;
  onEditAddress?: (instance: Instance) => void;
  onLogin?: (instance: Instance) => void;
}

/** The actions of §10 for the instance's current connection state. */
export function ConnectionActions({ instance, onEditAddress, onLogin }: ActionsProps) {
  const { state, checking } = useConnection(instance.id);
  const { manager } = useServices();

  const retry = (
    <Button
      key="retry"
      variant="link"
      isInline
      isLoading={checking}
      isDisabled={checking}
      onClick={() => void manager.retry(instance.id)}
    >
      {t("Retry")}
    </Button>
  );
  const editAddress = onEditAddress && (
    <Button key="edit" variant="link" isInline onClick={() => onEditAddress(instance)}>
      {t("Edit address")}
    </Button>
  );

  const login = onLogin && (
    <Button key="login" variant="secondary" size="sm" onClick={() => onLogin(instance)}>
      {t("Log in")}
    </Button>
  );

  let actions: (JSX.Element | undefined)[];
  switch (state) {
    case "needsLogin":
    case "loginFailed":
      actions = [login];
      break;
    case "unreachableOrUntrusted":
      actions = [
        <Button
          key="accept"
          variant="secondary"
          size="sm"
          onClick={() => openCertificatePage(instance.activeAddress)}
        >
          {t("Open to accept the certificate")}
        </Button>,
        retry,
        editAddress,
      ];
      break;
    case "notAgama":
      actions = [editAddress, retry];
      break;
    case "corsNotEnabled":
    case "localNetworkDenied":
    case "agamaTooOld":
    case "stopped":
      actions = [retry];
      break;
    default:
      actions = [];
  }
  const shown = actions.filter((action) => action !== undefined);
  if (shown.length === 0) return null;
  return (
    <Flex spaceItems={{ default: "spaceItemsMd" }} alignItems={{ default: "alignItemsCenter" }}>
      {shown.map((action) => (
        <FlexItem key={action.key}>{action}</FlexItem>
      ))}
    </Flex>
  );
}

/** Extra explanation below a state's message: the boot parameter for `corsNotEnabled`. */
function StateDetails({ instance }: { instance: Instance }) {
  const { state } = useConnection(instance.id);
  if (state === "corsNotEnabled") return <CorsBootParameter />;
  if (state === "localNetworkDenied") {
    return t(
      "Allow “Local network access” for this dashboard in the browser's site settings, then retry.",
    );
  }
  return null;
}

/** The status cell of an instance row: a badge, a details popover and the actions. */
export function ConnectionStatusCell({ instance, onEditAddress, onLogin }: ActionsProps) {
  const { state, finishAction } = useConnection(instance.id);
  const info = connectionStateInfo(state, finishAction);
  return (
    <Flex
      direction={{ default: "column" }}
      spaceItems={{ default: "spaceItemsSm" }}
      alignItems={{ default: "alignItemsFlexStart" }}
    >
      <FlexItem>
        <Label color={info.color} icon={info.icon}>
          {info.title}
        </Label>
        {info.message && (
          <Popover
            headerContent={info.title}
            bodyContent={
              <Stack hasGutter>
                <StackItem>{info.message}</StackItem>
                <StackItem>
                  <StateDetails instance={instance} />
                </StackItem>
              </Stack>
            }
          >
            <Button variant="plain" size="sm" aria-label={t("More information")}>
              <OutlinedQuestionCircleIcon />
            </Button>
          </Popover>
        )}
      </FlexItem>
      <FlexItem>
        <ConnectionActions
          instance={instance}
          {...(onEditAddress ? { onEditAddress } : {})}
          {...(onLogin ? { onLogin } : {})}
        />
      </FlexItem>
    </Flex>
  );
}

/** The current problem as an inline alert, used by the Add wizard (§7.2.2). */
export function ConnectionProblemAlert({ instance }: { instance: Instance }) {
  const { state, finishAction } = useConnection(instance.id);
  const info = connectionStateInfo(state, finishAction);
  if (!info.message) return null;
  return (
    <Alert
      isInline
      variant={info.color === "red" ? "danger" : "warning"}
      title={info.title}
      actionLinks={<ConnectionActions instance={instance} />}
    >
      <Stack hasGutter>
        <StackItem>{info.message}</StackItem>
        <StackItem>
          <StateDetails instance={instance} />
        </StackItem>
      </Stack>
    </Alert>
  );
}
