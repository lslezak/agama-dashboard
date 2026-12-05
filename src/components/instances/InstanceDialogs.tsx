import {
  Button,
  Content,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  TextInput,
} from "@patternfly/react-core";
import { useState, type FormEvent } from "react";
import { addressLabel, normalizeAddress } from "../../model/addresses";
import { displayName, isRegistered, type Instance } from "../../model/instance";
import { useServices } from "../../services";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";

/**
 * Validates an address input: normalisable, and not a known address of another instance
 * (SPECIFICATION.md §7.1.1). Returns the normalised URL or the error text.
 */
export function checkAddress(
  input: string,
  instances: readonly Instance[],
  exceptId?: string,
): { url: string } | { error: string } {
  const result = normalizeAddress(input);
  if (!result.ok) return { error: result.error };
  if (isRegistered(result.url, instances, exceptId)) {
    return { error: t("%s is already registered.", result.url) };
  }
  return { url: result.url };
}

interface AddressFieldProps {
  id: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}

export function AddressField({ id, value, error, onChange }: AddressFieldProps) {
  return (
    <FormGroup label={t("Address")} isRequired fieldId={id}>
      <TextInput
        id={id}
        value={value}
        onChange={(_event, text) => onChange(text)}
        validated={error ? "error" : "default"}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={`${id}-helper`}
      />
      <FormHelperText>
        <HelperText id={`${id}-helper`}>
          <HelperTextItem variant={error ? "error" : "default"}>
            {error ?? t("For example agama.local, 192.168.1.10, https://[fd00::1] or host:8443")}
          </HelperTextItem>
        </HelperText>
      </FormHelperText>
    </FormGroup>
  );
}

export function RenameDialog({ instance, onClose }: { instance: Instance; onClose: () => void }) {
  const { instances } = useServices();
  const [label, setLabel] = useState(instance.label ?? "");
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    instances.getState().rename(instance.id, label);
    onClose();
  };
  return (
    <Modal variant="small" isOpen onClose={onClose} aria-labelledby="rename-title">
      <ModalHeader title={t("Rename instance")} labelId="rename-title" />
      <ModalBody>
        <Form id="rename-form" onSubmit={submit}>
          <FormGroup label={t("Name")} fieldId="rename-label">
            <TextInput
              id="rename-label"
              value={label}
              onChange={(_event, text) => setLabel(text)}
              placeholder={instance.lastKnown?.hostname ?? addressLabel(instance.activeAddress)}
              autoComplete="off"
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem>{t("Leave empty to show the host name.")}</HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
        </Form>
      </ModalBody>
      <ModalFooter>
        <Button type="submit" form="rename-form">
          {t("Save")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export function EditAddressDialog({
  instance,
  onClose,
}: {
  instance: Instance;
  onClose: () => void;
}) {
  const { instances } = useServices();
  const [value, setValue] = useState(instance.addedUrl);
  const [error, setError] = useState<string>();
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const result = checkAddress(value, instances.getState().instances, instance.id);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    if (result.url !== instance.activeAddress || result.url !== instance.addedUrl) {
      instances.getState().changeAddress(instance.id, result.url);
    }
    onClose();
  };
  return (
    <Modal variant="small" isOpen onClose={onClose} aria-labelledby="edit-address-title">
      <ModalHeader title={t("Edit address")} labelId="edit-address-title" />
      <ModalBody>
        <Form id="edit-address-form" onSubmit={submit}>
          <AddressField
            id="edit-address"
            value={value}
            error={error}
            onChange={(text) => {
              setValue(text);
              setError(undefined);
            }}
          />
        </Form>
      </ModalBody>
      <ModalFooter>
        <Button type="submit" form="edit-address-form">
          {t("Save")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/**
 * Removal with confirmation (§7.1.5). It deletes the instance from the dashboard only; nothing
 * changes on the machine.
 */
export function RemoveDialog({
  targets,
  kept = 0,
  onClose,
}: {
  targets: readonly Instance[];
  /** Selected instances left out because the discovery server lists them (§7.9.2) */
  kept?: number;
  onClose: (removed: boolean) => void;
}) {
  const { instances, notifications } = useServices();
  const remove = () => {
    instances.getState().remove(targets.map((i) => i.id));
    notifications.getState().notify({
      variant: "success",
      title:
        targets.length === 1
          ? t("Removed %s", displayName(targets[0] as Instance))
          : t("Removed %s instances", targets.length),
    });
    onClose(true);
  };
  const title =
    targets.length === 1 ? t("Remove instance?") : t("Remove %s instances?", targets.length);
  return (
    <Modal
      variant="small"
      isOpen
      onClose={() => onClose(false)}
      aria-labelledby="remove-title"
      aria-describedby="remove-body"
    >
      <ModalHeader title={title} titleIconVariant="warning" labelId="remove-title" />
      <ModalBody id="remove-body">
        <Content component="p">
          {t(
            "The dashboard forgets these instances and their sessions. Nothing changes on the machines.",
          )}
        </Content>
        <Content component="ul">
          {targets.map((instance) => (
            <Content component="li" key={instance.id}>
              {displayName(instance)} ({instance.activeAddress})
            </Content>
          ))}
        </Content>
        {kept > 0 && (
          <Content component="p">
            {kept === 1
              ? t(
                  "1 selected instance is kept: the discovery server lists it and would add it again.",
                )
              : t(
                  "%s selected instances are kept: the discovery server lists them and would add them again.",
                  kept,
                )}
          </Content>
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="danger" onClick={remove}>
          {t("Remove")}
        </Button>
        <Button variant="link" onClick={() => onClose(false)}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/**
 * "Reset configuration…" (SPECIFICATION.md §7.8.6): after the confirmation, an empty profile
 * replaces the configuration (`PUT /api/config {}`), like loading `{}` with Replace. A toast reports
 * the outcome.
 */
export function ResetConfigDialog({
  instance,
  onClose,
}: {
  instance: Instance;
  onClose: () => void;
}) {
  const { manager, notifications } = useServices();
  const [running, setRunning] = useState(false);
  const name = displayName(instance);
  const reset = async () => {
    setRunning(true);
    const { notify } = notifications.getState();
    try {
      const api = manager.api(instance.id);
      if (!api) throw new Error(t("Not connected"));
      await api.loadConfig({}, "replace");
      notify({ variant: "success", title: t("The configuration of %s was reset", name) });
    } catch (error) {
      notify({
        variant: "danger",
        title: t("Resetting the configuration of %s failed", name),
        detail: errorMessage(error),
      });
    }
    onClose();
  };
  return (
    <Modal
      variant="small"
      isOpen
      onClose={onClose}
      aria-labelledby="reset-config-title"
      aria-describedby="reset-config-body"
    >
      <ModalHeader
        title={t("Reset the configuration of %s?", name)}
        titleIconVariant="warning"
        labelId="reset-config-title"
      />
      <ModalBody id="reset-config-body">
        <Content component="p">
          {t(
            "An empty profile replaces the configuration: every setting made so far is removed, including the selected product. To keep it, use “Save as profile…” on the Configuration tab of the details first.",
          )}
        </Content>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="danger"
          onClick={() => void reset()}
          isDisabled={running}
          isLoading={running}
        >
          {t("Reset")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
