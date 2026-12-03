/**
 * The install confirmation (SPECIFICATION.md §7.7.1): per instance the product and what happens
 * to the disks; bulk installs need the number of instances typed in. Instances that are not
 * ready are skipped with the reason.
 */
import {
  Alert,
  Button,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Form,
  FormGroup,
  List,
  ListItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Spinner,
  Stack,
  StackItem,
  TextInput,
  Title,
} from "@patternfly/react-core";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";
import type { InstallSummary } from "../../api/instanceManager";
import { addressLabel } from "../../model/addresses";
import { diskLabel } from "../../model/installation";
import { displayName, type Instance } from "../../model/instance";
import { useServices } from "../../services";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";
import { createLimiter } from "../../utils/limiter";
import { useInstallBlockers } from "./useInstanceData";

/** At most this many install requests are sent at a time. */
const ACTION_CONCURRENCY = 4;

function StorageDetails({ summary }: { summary: InstallSummary }) {
  const storage = summary.storage;
  if (!storage || (storage.deletions.length === 0 && storage.shrinks.length === 0)) {
    return <Content component="p">{t("No storage changes planned")}</Content>;
  }
  return (
    <Stack hasGutter>
      {storage.deletions.length > 0 && (
        <StackItem>
          <Alert
            isInline
            isPlain
            variant="danger"
            title={
              storage.disks.length > 0
                ? t(
                    "All data on the following devices may be lost: %s",
                    storage.disks.map(diskLabel).join(", "),
                  )
                : t("Existing data will be deleted")
            }
          >
            <List aria-label={t("Deleted")}>
              {storage.deletions.map((text, index) => (
                <ListItem key={index}>{text}</ListItem>
              ))}
            </List>
          </Alert>
        </StackItem>
      )}
      {storage.shrinks.length > 0 && (
        <StackItem>
          <Content component="p">{t("Will be shrunk")}</Content>
          <List aria-label={t("Will be shrunk")}>
            {storage.shrinks.map((text, index) => (
              <ListItem key={index}>{text}</ListItem>
            ))}
          </List>
        </StackItem>
      )}
    </Stack>
  );
}

function TargetSummary({
  instance,
  summary,
  loading,
  error,
  failure,
}: {
  instance: Instance;
  summary: InstallSummary | undefined;
  loading: boolean;
  error: unknown;
  failure: string | undefined;
}) {
  const name = displayName(instance);
  return (
    <section aria-label={name}>
      <Title headingLevel="h3" size="md">
        {name}
      </Title>
      <DescriptionList isCompact isHorizontal>
        <DescriptionListGroup>
          <DescriptionListTerm>{t("Address")}</DescriptionListTerm>
          <DescriptionListDescription>
            {addressLabel(instance.activeAddress)}
          </DescriptionListDescription>
        </DescriptionListGroup>
        <DescriptionListGroup>
          <DescriptionListTerm>{t("Product")}</DescriptionListTerm>
          <DescriptionListDescription>
            {loading ? <Spinner size="sm" aria-label={t("Loading…")} /> : (summary?.product ?? "–")}
          </DescriptionListDescription>
        </DescriptionListGroup>
        <DescriptionListGroup>
          <DescriptionListTerm>{t("Storage")}</DescriptionListTerm>
          <DescriptionListDescription>
            {loading ? (
              <Spinner size="sm" aria-label={t("Loading…")} />
            ) : summary ? (
              <StorageDetails summary={summary} />
            ) : (
              t("The storage changes cannot be shown: %s", errorMessage(error))
            )}
          </DescriptionListDescription>
        </DescriptionListGroup>
      </DescriptionList>
      {failure && (
        <Alert
          isInline
          variant="danger"
          title={t("The installation could not be started")}
          className="pf-v6-u-mt-sm"
        >
          {failure}
        </Alert>
      )}
    </section>
  );
}

export function InstallDialog({
  targets,
  onClose,
}: {
  targets: readonly Instance[];
  onClose: () => void;
}) {
  const { manager, notifications } = useServices();
  const blockers = useInstallBlockers(targets);
  const ready = targets.filter((i) => blockers[i.id] === undefined);
  const skipped = targets.filter((i) => blockers[i.id] !== undefined);
  const summaries = useQueries({
    queries: ready.map((instance) => ({
      queryKey: ["installSummary", instance.id],
      queryFn: () => manager.installSummary(instance.id),
      gcTime: 0,
      staleTime: 0,
      retry: false,
    })),
  });
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);
  const [failures, setFailures] = useState<Record<string, string>>({});

  const needsTyping = ready.length > 1;
  const confirmed = !needsTyping || typed.trim() === String(ready.length);

  const install = async () => {
    setRunning(true);
    setFailures({});
    const limit = createLimiter(ACTION_CONCURRENCY);
    const outcomes = await Promise.all(
      ready.map((instance) =>
        limit(() =>
          manager.install(instance.id).then(
            () => [instance, undefined] as const,
            (error: unknown) => [instance, errorMessage(error)] as const,
          ),
        ),
      ),
    );
    setRunning(false);
    const failed = outcomes.filter(([, failure]) => failure !== undefined);
    const started = outcomes.length - failed.length;
    if (started > 0) {
      notifications.getState().notify({
        variant: "success",
        title:
          outcomes.length === 1
            ? t("Installation started on %s", displayName(ready[0] as Instance))
            : t("Installation started on %s instances", started),
      });
    }
    if (failed.length === 0) onClose();
    else setFailures(Object.fromEntries(failed.map(([i, failure]) => [i.id, failure ?? ""])));
  };

  const title =
    targets.length === 1
      ? t("Install %s?", displayName(targets[0] as Instance))
      : t("Install on %s instances?", ready.length);

  return (
    <Modal isOpen variant="medium" onClose={onClose} aria-labelledby="install-title">
      <ModalHeader title={title} labelId="install-title" titleIconVariant="warning" />
      <ModalBody>
        <Stack hasGutter>
          {ready.length > 0 && (
            <StackItem>
              <Content component="p">
                {t(
                  "The installation starts at once and cannot be cancelled. Check what happens to the disks.",
                )}
              </Content>
            </StackItem>
          )}
          {ready.map((instance, index) => (
            <StackItem key={instance.id}>
              <TargetSummary
                instance={instance}
                summary={summaries[index]?.data}
                loading={summaries[index]?.isPending ?? true}
                error={summaries[index]?.error}
                failure={failures[instance.id]}
              />
            </StackItem>
          ))}
          {skipped.length > 0 && (
            <StackItem>
              <Title headingLevel="h3" size="md">
                {t("Skipped")}
              </Title>
              <List aria-label={t("Skipped")}>
                {skipped.map((instance) => (
                  <ListItem key={instance.id}>
                    {displayName(instance)}: {blockers[instance.id]}
                  </ListItem>
                ))}
              </List>
            </StackItem>
          )}
          {needsTyping && (
            <StackItem>
              <Form onSubmit={(event) => event.preventDefault()}>
                <FormGroup
                  label={t("Type %s to confirm", ready.length)}
                  fieldId="install-confirm"
                  isRequired
                >
                  <TextInput
                    id="install-confirm"
                    value={typed}
                    onChange={(_event, value) => setTyped(value)}
                    autoComplete="off"
                  />
                </FormGroup>
              </Form>
            </StackItem>
          )}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="danger"
          onClick={() => void install()}
          isDisabled={ready.length === 0 || !confirmed || running}
          isLoading={running}
        >
          {t("Install")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {Object.keys(failures).length > 0 ? t("Close") : t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
