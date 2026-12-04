import {
  Alert,
  Button,
  CodeBlock,
  CodeBlockCode,
  Content,
  Form,
  FormGroup,
  FormSelect,
  FormSelectOption,
  List,
  ListItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@patternfly/react-core";
import { useState } from "react";
import { useStore } from "zustand";
import { checkProfile, type CheckFailure, type CheckResult } from "../../api/profileCheck";
import { displayName } from "../../model/instance";
import type { ProfileFormat } from "../../model/profile";
import { useInstances, useServices } from "../../services";
import { t } from "../../utils/i18n";

const STAGE_TITLE = {
  evaluate: () => t("Jsonnet evaluation failed"),
  parse: () => t("The result is not valid JSON"),
  validate: () => t("The profile is not valid"),
  load: () => t("Loading the configuration failed"),
};

/** A failed check or load as one line of text, for a toast. */
export function failureText(failure: CheckFailure): string {
  const title = STAGE_TITLE[failure.stage]();
  // Agama's Jsonnet errors already start with "Jsonnet evaluation failed".
  const message = failure.message.startsWith(title)
    ? failure.message
    : `${title}: ${failure.message}`;
  return [message, ...failure.errors].join(" · ");
}

/** A failed check or load, with the Problem Details (§10): Jsonnet errors are monospace. */
export function CheckFailureAlert({ failure }: { failure: CheckFailure }) {
  return (
    <Alert isInline variant="danger" title={STAGE_TITLE[failure.stage]()}>
      {failure.stage === "evaluate" ? (
        <CodeBlock>
          <CodeBlockCode>{failure.message}</CodeBlockCode>
        </CodeBlock>
      ) : (
        <Content component="p">{failure.message}</Content>
      )}
      {failure.errors.length > 0 && (
        <List>
          {failure.errors.map((error, index) => (
            <ListItem key={index}>{error}</ListItem>
          ))}
        </List>
      )}
    </Alert>
  );
}

/**
 * "Validate on instance…" (§7.8.3): evaluates (Jsonnet) and validates the content on a connected
 * instance, without loading it.
 */
export function ValidateOnInstanceDialog({
  format,
  content,
  onClose,
}: {
  format: ProfileFormat;
  content: string;
  onClose: () => void;
}) {
  const { manager, connections } = useServices();
  const instances = useInstances((state) => state.instances);
  const states = useStore(connections, (state) => state.connections);
  const connected = instances.filter((i) => states[i.id]?.state === "connected");
  const [instanceId, setInstanceId] = useState(connected[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult>();

  const validate = async () => {
    const api = manager.api(instanceId);
    if (!api) return;
    setBusy(true);
    setResult(undefined);
    setResult(await checkProfile(api, format, content));
    setBusy(false);
  };

  return (
    <Modal isOpen variant="medium" onClose={onClose} aria-labelledby="validate-title">
      <ModalHeader title={t("Validate on instance")} labelId="validate-title" />
      <ModalBody>
        {connected.length === 0 ? (
          <Content component="p">
            {t("No instance is connected. Log in to an instance on the Instances page first.")}
          </Content>
        ) : (
          <Form onSubmit={(event) => event.preventDefault()}>
            <Content component="p">
              {format === "jsonnet"
                ? t(
                    "The profile is evaluated on the instance (with its hardware information), then validated against its schema. Nothing is loaded.",
                  )
                : t("The profile is validated against the instance's schema. Nothing is loaded.")}
            </Content>
            <FormGroup label={t("Instance")} fieldId="validate-instance">
              <FormSelect
                id="validate-instance"
                value={instanceId}
                onChange={(_event, value) => {
                  setInstanceId(value);
                  setResult(undefined);
                }}
              >
                {connected.map((instance) => (
                  <FormSelectOption
                    key={instance.id}
                    value={instance.id}
                    label={displayName(instance)}
                  />
                ))}
              </FormSelect>
            </FormGroup>
            {result?.ok && <Alert isInline variant="success" title={t("The profile is valid")} />}
            {result?.ok === false && <CheckFailureAlert failure={result} />}
          </Form>
        )}
      </ModalBody>
      <ModalFooter>
        <Button
          onClick={() => void validate()}
          isDisabled={busy || connected.length === 0}
          isLoading={busy}
        >
          {t("Validate")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Close")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
