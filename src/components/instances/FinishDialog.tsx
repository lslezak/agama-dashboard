/**
 * Reboot, Power off and Halt after the installation (SPECIFICATION.md §7.7.2), for one instance
 * or a selection. Bulk actions skip the confirmation when "Confirm bulk actions" is off (§7.10).
 */
import {
  Button,
  Content,
  List,
  ListItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Stack,
  StackItem,
} from "@patternfly/react-core";
import { useState } from "react";
import type { InstanceManager } from "../../api/instanceManager";
import type { FinishAction } from "../../api/types";
import { FINISH_LABEL } from "../../model/installation";
import { displayName, type Instance } from "../../model/instance";
import { useServices } from "../../services";
import type { NotificationsState } from "../../store/notifications";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";
import { createLimiter } from "../../utils/limiter";
import { useFinishBlockers } from "./useInstanceData";

const ACTION_CONCURRENCY = 4;

const EXPLANATION: Record<FinishAction, () => string> = {
  reboot: () => t("The installer stops and the machine boots the installed system."),
  poweroff: () => t("The installer stops and the machine powers off."),
  halt: () => t("The installer stops and the machine halts."),
};

/** Sends the finish action to the instances; reports the outcome as a toast. */
export async function finishInstances(
  manager: InstanceManager,
  notify: NotificationsState["notify"],
  targets: readonly Instance[],
  action: FinishAction,
): Promise<void> {
  const limit = createLimiter(ACTION_CONCURRENCY);
  const failures = (
    await Promise.all(
      targets.map((instance) =>
        limit(() =>
          manager.finish(instance.id, action).then(
            () => undefined,
            (error: unknown) => `${displayName(instance)}: ${errorMessage(error)}`,
          ),
        ),
      ),
    )
  ).filter((failure) => failure !== undefined);
  const sent = targets.length - failures.length;
  if (sent > 0) {
    notify({
      variant: "success",
      title: t("%s sent to %s instances", FINISH_LABEL[action](), sent),
    });
  }
  if (failures.length > 0) {
    notify({
      variant: "danger",
      title: t("%s failed on %s instances", FINISH_LABEL[action](), failures.length),
      detail: failures.join("\n"),
    });
  }
}

export function FinishDialog({
  targets,
  action,
  onClose,
}: {
  targets: readonly Instance[];
  action: FinishAction;
  onClose: () => void;
}) {
  const { manager, notifications } = useServices();
  const blockers = useFinishBlockers(targets);
  const [eligible] = useState(() => targets.filter((i) => blockers[i.id] === undefined));
  const skipped = targets.filter((i) => !eligible.includes(i));
  const [running, setRunning] = useState(false);
  const label = FINISH_LABEL[action]();

  const confirm = async () => {
    setRunning(true);
    await finishInstances(manager, notifications.getState().notify, eligible, action);
    onClose();
  };

  return (
    <Modal isOpen variant="small" onClose={onClose} aria-labelledby="finish-title">
      <ModalHeader
        title={
          targets.length === 1
            ? t("%s %s?", label, displayName(targets[0] as Instance))
            : t("%s %s instances?", label, eligible.length)
        }
        labelId="finish-title"
        titleIconVariant="warning"
      />
      <ModalBody>
        <Stack hasGutter>
          <StackItem>
            <Content component="p">
              {eligible.length > 0
                ? EXPLANATION[action]()
                : t("None of the instances has finished the installation.")}
            </Content>
          </StackItem>
          {eligible.length > 1 && (
            <StackItem>
              <List aria-label={t("Instances")}>
                {eligible.map((instance) => (
                  <ListItem key={instance.id}>{displayName(instance)}</ListItem>
                ))}
              </List>
            </StackItem>
          )}
          {skipped.length > 0 && (
            <StackItem>
              <Content component="p">{t("Skipped")}</Content>
              <List aria-label={t("Skipped")}>
                {skipped.map((instance) => (
                  <ListItem key={instance.id}>
                    {displayName(instance)}: {blockers[instance.id]}
                  </ListItem>
                ))}
              </List>
            </StackItem>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="warning"
          onClick={() => void confirm()}
          isDisabled={eligible.length === 0 || running}
          isLoading={running}
        >
          {label}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
