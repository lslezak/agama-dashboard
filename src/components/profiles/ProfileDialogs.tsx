import {
  Alert,
  Button,
  Content,
  Form,
  FormGroup,
  FormHelperText,
  FormSelect,
  FormSelectOption,
  HelperText,
  HelperTextItem,
  List,
  ListItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  Radio,
  TextArea,
  TextInput,
  ToggleGroup,
  ToggleGroupItem,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { Fragment, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useStore } from "zustand";
import jsonnetExample from "../../assets/agama/profile.jsonnet?raw";
import minimalExample from "../../assets/agama/profile_tw_minimal.json?raw";
import { displayName, type Instance } from "../../model/instance";
import {
  EMPTY_JSON,
  JSONNET_SKELETON,
  nameError,
  uniqueName,
  type Profile,
  type ProfileFormat,
} from "../../model/profile";
import { useInstances, useProfiles, useServices } from "../../services";
import type { ConflictResolution } from "../../store/profiles";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";

export const FORMAT_LABEL: Record<ProfileFormat, string> = { json: "JSON", jsonnet: "Jsonnet" };

/** JSON or Jsonnet */
export function FormatToggle({
  value,
  onChange,
  isDisabled = false,
}: {
  value: ProfileFormat;
  onChange: (format: ProfileFormat) => void;
  isDisabled?: boolean;
}) {
  return (
    <ToggleGroup aria-label={t("Format")}>
      {(["json", "jsonnet"] as const).map((format) => (
        <ToggleGroupItem
          key={format}
          text={FORMAT_LABEL[format]}
          buttonId={`format-${format}`}
          isSelected={value === format}
          isDisabled={isDisabled}
          onChange={() => onChange(format)}
        />
      ))}
    </ToggleGroup>
  );
}

type Start = "empty" | "minimal" | "jsonnetExample" | "instance";

/** Instances whose configuration can be read: connected ones. */
function useConnectedInstances() {
  const { connections } = useServices();
  const instances = useInstances((state) => state.instances);
  const states = useStore(connections, (state) => state.connections);
  return instances.filter((i) => states[i.id]?.state === "connected");
}

/** New profile (§7.8.2): name, format and a starting point. */
export function NewProfileDialog({ onClose }: { onClose: () => void }) {
  const { profiles, manager } = useServices();
  const navigate = useNavigate();
  const existing = useProfiles((state) => state.profiles);
  const connected = useConnectedInstances();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [start, setStart] = useState<Start>("empty");
  const [emptyFormat, setEmptyFormat] = useState<ProfileFormat>("json");
  const [instanceId, setInstanceId] = useState(connected[0]?.id ?? "");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const format: ProfileFormat =
    start === "jsonnetExample" ? "jsonnet" : start === "empty" ? emptyFormat : "json";
  const nameProblem = nameError(name, existing);
  const showNameProblem = touched && nameProblem;

  const contentFor = async (): Promise<string> => {
    switch (start) {
      case "empty":
        return format === "json" ? EMPTY_JSON : JSONNET_SKELETON;
      case "minimal":
        return minimalExample;
      case "jsonnetExample":
        return jsonnetExample;
      case "instance": {
        const api = manager.api(instanceId);
        if (!api) throw new Error(t("Choose a connected instance."));
        return `${JSON.stringify(await api.getConfig(), null, 2)}\n`;
      }
    }
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    setTouched(true);
    if (nameProblem || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const content = await contentFor();
      const profile = profiles.getState().create({ name, format, content, description });
      onClose();
      void navigate(`/profiles/${profile.id}`);
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  };

  return (
    <Modal isOpen variant="medium" onClose={onClose} aria-labelledby="new-profile-title">
      <ModalHeader title={t("New profile")} labelId="new-profile-title" />
      <ModalBody>
        <Form id="new-profile-form" onSubmit={(event) => void submit(event)}>
          <FormGroup label={t("Name")} isRequired fieldId="new-profile-name">
            <TextInput
              id="new-profile-name"
              value={name}
              onChange={(_event, value) => setName(value)}
              onBlur={() => setTouched(true)}
              validated={showNameProblem ? "error" : "default"}
              aria-describedby="new-profile-name-helper"
            />
            {showNameProblem && (
              <FormHelperText>
                <HelperText id="new-profile-name-helper">
                  <HelperTextItem variant="error">{nameProblem}</HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
          </FormGroup>
          <FormGroup label={t("Description")} fieldId="new-profile-description">
            <TextArea
              id="new-profile-description"
              value={description}
              onChange={(_event, value) => setDescription(value)}
              rows={2}
              resizeOrientation="vertical"
            />
          </FormGroup>
          <FormGroup role="radiogroup" label={t("Start from")} fieldId="new-profile-start" isStack>
            <Radio
              id="start-empty"
              name="start"
              label={t("Empty")}
              isChecked={start === "empty"}
              onChange={() => setStart("empty")}
              body={
                start === "empty" && <FormatToggle value={emptyFormat} onChange={setEmptyFormat} />
              }
            />
            <Radio
              id="start-minimal"
              name="start"
              label={t("Minimal Tumbleweed example (JSON)")}
              isChecked={start === "minimal"}
              onChange={() => setStart("minimal")}
            />
            <Radio
              id="start-jsonnet"
              name="start"
              label={t("Jsonnet example")}
              description={t("Chooses the product depending on the memory of each machine.")}
              isChecked={start === "jsonnetExample"}
              onChange={() => setStart("jsonnetExample")}
            />
            <Radio
              id="start-instance"
              name="start"
              label={t("Configuration of an instance (JSON)")}
              description={t(
                "Configure one machine in the Agama UI, then use its configuration for others.",
              )}
              isChecked={start === "instance"}
              isDisabled={connected.length === 0}
              onChange={() => setStart("instance")}
              body={
                start === "instance" && (
                  <FormSelect
                    value={instanceId}
                    onChange={(_event, value) => setInstanceId(value)}
                    aria-label={t("Instance")}
                  >
                    {connected.map((instance) => (
                      <FormSelectOption
                        key={instance.id}
                        value={instance.id}
                        label={displayName(instance)}
                      />
                    ))}
                  </FormSelect>
                )
              }
            />
          </FormGroup>
          {error && (
            <Alert isInline variant="danger" title={t("Cannot create the profile")}>
              {error}
            </Alert>
          )}
        </Form>
      </ModalBody>
      <ModalFooter>
        <Button type="submit" form="new-profile-form" isLoading={busy} isDisabled={busy}>
          {t("Create")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

const RESOLUTION_LABEL: Record<ConflictResolution, () => string> = {
  keepBoth: () => t("Keep both"),
  replace: () => t("Replace"),
  skip: () => t("Skip"),
};

/** Asks per conflicting name: keep both, replace or skip (§7.8.2). */
export function ImportConflictsDialog({
  fileName,
  conflicts,
  total,
  onClose,
}: {
  fileName: string;
  conflicts: Profile[];
  total: number;
  onClose: (resolutions?: ReadonlyMap<Profile, ConflictResolution>) => void;
}) {
  const [resolutions, setResolutions] = useState(
    () => new Map<Profile, ConflictResolution>(conflicts.map((p) => [p, "keepBoth"])),
  );
  const set = (profile: Profile, resolution: ConflictResolution) =>
    setResolutions((current) => new Map(current).set(profile, resolution));
  const setAll = (resolution: ConflictResolution) =>
    setResolutions(new Map(conflicts.map((p) => [p, resolution])));

  return (
    <Modal isOpen variant="medium" onClose={() => onClose()} aria-labelledby="import-title">
      <ModalHeader title={t("Import profiles")} labelId="import-title" />
      <ModalBody>
        <Content component="p">
          {t("%s contains %s profiles. These names already exist in the library:", fileName, total)}
        </Content>
        <Table aria-label={t("Name conflicts")} variant="compact">
          <Thead>
            <Tr>
              <Th>{t("Name")}</Th>
              <Th>{t("Action")}</Th>
            </Tr>
          </Thead>
          <Tbody>
            {conflicts.map((profile, index) => (
              <Tr key={index}>
                <Td dataLabel={t("Name")}>{profile.name}</Td>
                <Td dataLabel={t("Action")}>
                  <ToggleGroup aria-label={t("Action for %s", profile.name)} isCompact>
                    {(["keepBoth", "replace", "skip"] as const).map((resolution) => (
                      <ToggleGroupItem
                        key={resolution}
                        text={RESOLUTION_LABEL[resolution]()}
                        isSelected={resolutions.get(profile) === resolution}
                        onChange={() => set(profile, resolution)}
                      />
                    ))}
                  </ToggleGroup>
                </Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
        {conflicts.length > 1 && (
          <Content component="p" className="pf-v6-u-mt-sm">
            {t("For all:")}
            {(["keepBoth", "replace", "skip"] as const).map((resolution, index) => (
              <Fragment key={resolution}>
                {index > 0 ? " · " : " "}
                <Button variant="link" isInline onClick={() => setAll(resolution)}>
                  {RESOLUTION_LABEL[resolution]()}
                </Button>
              </Fragment>
            ))}
          </Content>
        )}
      </ModalBody>
      <ModalFooter>
        <Button onClick={() => onClose(resolutions)}>{t("Import")}</Button>
        <Button variant="link" onClick={() => onClose()}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/** Delete one or several profiles, with confirmation (§7.8.1). */
export function DeleteProfilesDialog({
  targets,
  onClose,
}: {
  targets: Profile[];
  onClose: (deleted: boolean) => void;
}) {
  const { profiles } = useServices();
  const title =
    targets.length === 1
      ? t("Delete %s?", (targets[0] as Profile).name)
      : t("Delete %s profiles?", targets.length);
  return (
    <Modal isOpen variant="small" onClose={() => onClose(false)} aria-labelledby="delete-title">
      <ModalHeader title={title} labelId="delete-title" titleIconVariant="warning" />
      <ModalBody>
        {targets.length > 1 && (
          <List>
            {targets.map((p) => (
              <ListItem key={p.id}>{p.name}</ListItem>
            ))}
          </List>
        )}
        <Content component="p">
          {t("This cannot be undone. Export profiles first to keep a copy.")}
        </Content>
      </ModalBody>
      <ModalFooter>
        <Button
          variant="danger"
          onClick={() => {
            profiles.getState().remove(targets.map((p) => p.id));
            onClose(true);
          }}
        >
          {t("Delete")}
        </Button>
        <Button variant="link" onClick={() => onClose(false)}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/**
 * "Save as profile" on the Configuration tab of the details (§8.2): asks for the name, which must
 * not be taken (an existing profile is never overwritten), and an optional description. The name
 * suggested is free already.
 */
export function SaveAsProfileDialog({
  instance,
  content,
  onClose,
}: {
  instance: Instance;
  /** The configuration as shown when the dialog was opened */
  content: string;
  onClose: () => void;
}) {
  const { profiles, notifications } = useServices();
  const existing = useProfiles((state) => state.profiles);
  const [name, setName] = useState(() =>
    uniqueName(t("%s configuration", displayName(instance)), profiles.getState().profiles),
  );
  const [description, setDescription] = useState("");
  const nameProblem = nameError(name, existing);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (nameProblem) return;
    const profile = profiles.getState().create({ name, format: "json", content, description });
    notifications
      .getState()
      .notify({ variant: "success", title: t("Saved as profile %s", profile.name) });
    onClose();
  };

  return (
    <Modal
      isOpen
      variant="small"
      onClose={onClose}
      aria-labelledby="save-profile-title"
      elementToFocus="#save-profile-name"
    >
      <ModalHeader
        title={t("Save configuration as profile")}
        labelId="save-profile-title"
        description={t(
          "The current configuration of %s is saved as a JSON profile.",
          displayName(instance),
        )}
      />
      <ModalBody>
        <Form id="save-profile-form" onSubmit={submit}>
          <FormGroup label={t("Name")} isRequired fieldId="save-profile-name">
            <TextInput
              id="save-profile-name"
              value={name}
              onChange={(_event, value) => setName(value)}
              validated={nameProblem ? "error" : "default"}
              aria-describedby="save-profile-name-helper"
            />
            {nameProblem && (
              <FormHelperText>
                <HelperText id="save-profile-name-helper">
                  <HelperTextItem variant="error">{nameProblem}</HelperTextItem>
                </HelperText>
              </FormHelperText>
            )}
          </FormGroup>
          <FormGroup label={t("Description")} fieldId="save-profile-description">
            <TextArea
              id="save-profile-description"
              value={description}
              onChange={(_event, value) => setDescription(value)}
              rows={2}
              resizeOrientation="vertical"
            />
          </FormGroup>
        </Form>
      </ModalBody>
      <ModalFooter>
        <Button type="submit" form="save-profile-form" isDisabled={nameProblem !== undefined}>
          {t("Save")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
