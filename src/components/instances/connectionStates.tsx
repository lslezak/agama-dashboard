/** Texts and badges for each connection state (SPECIFICATION.md §10). */
import type { ReactNode } from "react";
import type { LabelProps } from "@patternfly/react-core";
import BanIcon from "@patternfly/react-icons/dist/esm/icons/ban-icon";
import CheckCircleIcon from "@patternfly/react-icons/dist/esm/icons/check-circle-icon";
import ExclamationCircleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon";
import ExclamationTriangleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-triangle-icon";
import KeyIcon from "@patternfly/react-icons/dist/esm/icons/key-icon";
import LockIcon from "@patternfly/react-icons/dist/esm/icons/lock-icon";
import PowerOffIcon from "@patternfly/react-icons/dist/esm/icons/power-off-icon";
import QuestionCircleIcon from "@patternfly/react-icons/dist/esm/icons/question-circle-icon";
import SyncAltIcon from "@patternfly/react-icons/dist/esm/icons/sync-alt-icon";
import type { FinishAction } from "../../api/types";
import type { ConnectionState } from "../../model/instance";
import { t } from "../../utils/i18n";

export interface ConnectionStateInfo {
  /** Short badge text */
  title: string;
  /** The explanation from §10, if the state needs one */
  message?: string;
  color: NonNullable<LabelProps["color"]>;
  /** Status is never conveyed by colour alone (§8.4) */
  icon: ReactNode;
}

const STOPPED_TITLE: Record<FinishAction, () => string> = {
  reboot: () => t("Rebooted (installer no longer running)"),
  poweroff: () => t("Powered off"),
  halt: () => t("Halted"),
};

export function connectionStateInfo(
  state: ConnectionState,
  finishAction?: FinishAction,
): ConnectionStateInfo {
  switch (state) {
    case "unknown":
      return { title: t("Not checked yet"), color: "grey", icon: <QuestionCircleIcon /> };
    case "probing":
      return { title: t("Connecting…"), color: "blue", icon: <SyncAltIcon /> };
    case "localNetworkDenied":
      return {
        title: t("Local network access blocked"),
        message: t("The browser blocks this site from accessing devices on your local network."),
        color: "red",
        icon: <BanIcon />,
      };
    case "unreachableOrUntrusted":
      return {
        title: t("Certificate not trusted or offline"),
        message: t(
          "Cannot connect: certificate not trusted, host offline, or name not resolvable. Agama generates a new self-signed certificate on each boot, so the browser has to accept it once per boot and per address.",
        ),
        color: "orange",
        icon: <LockIcon />,
      };
    case "corsNotEnabled":
      return {
        title: t("Access from this dashboard not allowed"),
        message: t(
          "Instance reachable but does not allow access from this dashboard. Either it was booted without the inst.cors boot parameter below (or with a different origin), or the Agama version is too old to support inst.cors (it requires a build newer than Agama 25).",
        ),
        color: "red",
        icon: <BanIcon />,
      };
    case "notAgama":
      return {
        title: t("Not an Agama installer"),
        message: t("The address does not respond like an Agama installer."),
        color: "red",
        icon: <ExclamationCircleIcon />,
      };
    case "needsLogin":
      return { title: t("Login required"), color: "grey", icon: <KeyIcon /> };
    case "loggingIn":
      return { title: t("Logging in…"), color: "blue", icon: <SyncAltIcon /> };
    case "loginFailed":
      return {
        title: t("Login failed"),
        message: t("None of the known passwords worked."),
        color: "red",
        icon: <KeyIcon />,
      };
    case "agamaTooOld":
      return {
        title: t("Agama too old"),
        message: t(
          "This Agama version is too old for the dashboard. It needs a build with browser WebSocket login and the CORS header fix (A1, A2). Boot the instance with a newer Agama image, then retry.",
        ),
        color: "red",
        icon: <ExclamationCircleIcon />,
      };
    case "connected":
      return { title: t("Connected"), color: "green", icon: <CheckCircleIcon /> };
    case "reconnecting":
      return {
        title: t("Reconnecting…"),
        message: t("Live updates interrupted, reconnecting… The last known status stays visible."),
        color: "orange",
        icon: <ExclamationTriangleIcon />,
      };
    case "stopped":
      return {
        title: finishAction ? STOPPED_TITLE[finishAction]() : t("Installer no longer running"),
        color: "grey",
        icon: <PowerOffIcon />,
      };
  }
}
