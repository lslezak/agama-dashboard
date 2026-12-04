import {
  Button,
  Content,
  DataList,
  DataListAction,
  DataListCell,
  DataListItem,
  DataListItemCells,
  DataListItemRow,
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
import AngleDownIcon from "@patternfly/react-icons/dist/esm/icons/angle-down-icon";
import AngleUpIcon from "@patternfly/react-icons/dist/esm/icons/angle-up-icon";
import PencilAltIcon from "@patternfly/react-icons/dist/esm/icons/pencil-alt-icon";
import PlusCircleIcon from "@patternfly/react-icons/dist/esm/icons/plus-circle-icon";
import TrashIcon from "@patternfly/react-icons/dist/esm/icons/trash-icon";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { KnownPassword } from "../../store/credentials";
import { useCredentials, useServices } from "../../services";
import { t } from "../../utils/i18n";
import { PasswordInput } from "../common/PasswordInput";

/** One entry: its label only. The secret is never shown again (SPECIFICATION.md §7.3.2). */
function PasswordRow({
  entry,
  index,
  count,
}: {
  entry: KnownPassword;
  index: number;
  count: number;
}) {
  const { credentials } = useServices();
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(entry.label);
  const labelRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) labelRef.current?.focus();
  }, [editing]);
  const id = `known-password-${entry.id}`;
  const save = () => {
    credentials.getState().relabel(entry.id, label);
    setEditing(false);
  };
  return (
    <DataListItem aria-labelledby={`${id}-label`}>
      <DataListItemRow>
        <DataListItemCells
          dataListCells={[
            <DataListCell key="label">
              {editing ? (
                <TextInput
                  aria-label={t("Label")}
                  value={label}
                  ref={labelRef}
                  onChange={(_event, value) => setLabel(value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") save();
                    if (event.key === "Escape") setEditing(false);
                  }}
                  onBlur={save}
                />
              ) : (
                <span id={`${id}-label`}>{entry.label}</span>
              )}
            </DataListCell>,
            <DataListCell key="secret" aria-hidden>
              ••••••••
            </DataListCell>,
          ]}
        />
        <DataListAction
          aria-labelledby={`${id}-label`}
          id={`${id}-actions`}
          aria-label={t("Actions")}
        >
          <Button
            variant="plain"
            aria-label={t("Move %s up", entry.label)}
            isDisabled={index === 0}
            onClick={() => credentials.getState().move(entry.id, -1)}
            icon={<AngleUpIcon />}
          />
          <Button
            variant="plain"
            aria-label={t("Move %s down", entry.label)}
            isDisabled={index === count - 1}
            onClick={() => credentials.getState().move(entry.id, 1)}
            icon={<AngleDownIcon />}
          />
          <Button
            variant="plain"
            aria-label={t("Rename %s", entry.label)}
            onClick={() => {
              setLabel(entry.label);
              setEditing(true);
            }}
            icon={<PencilAltIcon />}
          />
          <Button
            variant="plain"
            aria-label={t("Delete %s", entry.label)}
            onClick={() => credentials.getState().remove(entry.id)}
            icon={<TrashIcon />}
          />
        </DataListAction>
      </DataListItemRow>
    </DataListItem>
  );
}

/**
 * "Add password" (§7.3.2): the secret first (required, focused), then an optional label. The
 * password field is uncontrolled and disappears with the dialog, so the secret never stays in the
 * DOM.
 */
function AddPasswordDialog({ onClose }: { onClose: () => void }) {
  const { credentials } = useServices();
  const count = useCredentials((state) => state.knownPasswords.length);
  const inputRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState("");
  const [empty, setEmpty] = useState(true);

  const add = (event?: FormEvent) => {
    event?.preventDefault();
    const secret = inputRef.current?.value ?? "";
    if (secret === "") return;
    credentials.getState().add(label.trim() || t("Password %s", count + 1), secret);
    onClose();
  };

  return (
    <Modal
      isOpen
      variant="small"
      onClose={onClose}
      aria-labelledby="add-password-title"
      aria-describedby="add-password-note"
      // The modal's focus trap would otherwise start at its first control.
      elementToFocus="#known-password-secret"
    >
      <ModalHeader title={t("Add password")} labelId="add-password-title" />
      <ModalBody>
        <Form id="add-password-form" onSubmit={add}>
          <FormGroup label={t("Password")} fieldId="known-password-secret" isRequired>
            <PasswordInput
              id="known-password-secret"
              inputRef={inputRef}
              onEmptyChange={setEmpty}
              onEnter={() => add()}
              aria-describedby="add-password-note"
            />
            <FormHelperText>
              <HelperText>
                <HelperTextItem id="add-password-note">
                  {t("Kept in memory only and never shown again once added.")}
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
          <FormGroup label={t("Label")} fieldId="known-password-label">
            <TextInput
              id="known-password-label"
              value={label}
              placeholder={t("Password %s", count + 1)}
              onChange={(_event, value) => setLabel(value)}
              autoComplete="off"
            />
          </FormGroup>
        </Form>
      </ModalBody>
      <ModalFooter>
        <Button type="submit" form="add-password-form" isDisabled={empty}>
          {t("Add")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/**
 * Settings → Known passwords (§7.3.2): memory only, tried in this order by automatic login.
 * `startAdding` opens the Add dialog at once ("Enter passwords" on the Instances page).
 */
export function KnownPasswords({ startAdding = false }: { startAdding?: boolean }) {
  const passwords = useCredentials((state) => state.knownPasswords);
  const [adding, setAdding] = useState(startAdding);

  return (
    <>
      <Content component="p">
        {t(
          "Tried in this order when an instance needs login. Kept in memory only: they are lost when this page is reloaded or closed, and they are never shown again once added.",
        )}
      </Content>
      {passwords.length > 0 && (
        <DataList aria-label={t("Known passwords")} isCompact>
          {passwords.map((entry, index) => (
            <PasswordRow key={entry.id} entry={entry} index={index} count={passwords.length} />
          ))}
        </DataList>
      )}
      <Button
        variant="secondary"
        icon={<PlusCircleIcon />}
        style={{ marginBlockStart: "var(--pf-t--global--spacer--md)" }}
        onClick={() => setAdding(true)}
      >
        {t("Add password")}
      </Button>
      {adding && <AddPasswordDialog onClose={() => setAdding(false)} />}
    </>
  );
}
