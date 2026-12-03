import {
  ActionGroup,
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
  TextInput,
} from "@patternfly/react-core";
import AngleDownIcon from "@patternfly/react-icons/dist/esm/icons/angle-down-icon";
import AngleUpIcon from "@patternfly/react-icons/dist/esm/icons/angle-up-icon";
import PencilAltIcon from "@patternfly/react-icons/dist/esm/icons/pencil-alt-icon";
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

/** Settings → Known passwords (§7.3.2): memory only, tried in this order by automatic login. */
export function KnownPasswords() {
  const { credentials } = useServices();
  const passwords = useCredentials((state) => state.knownPasswords);
  const inputRef = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState("");
  const [empty, setEmpty] = useState(true);
  const [added, setAdded] = useState(0);

  const add = (event?: FormEvent) => {
    event?.preventDefault();
    const input = inputRef.current;
    if (!input || input.value === "") return;
    credentials.getState().add(label || t("Password %s", passwords.length + 1), input.value);
    input.value = "";
    setEmpty(true);
    setLabel("");
    setAdded((n) => n + 1);
  };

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
      <Form onSubmit={add} className="pf-v6-u-mt-md">
        <FormGroup label={t("Label")} fieldId="known-password-label">
          <TextInput
            id="known-password-label"
            value={label}
            placeholder={t("Password %s", passwords.length + 1)}
            onChange={(_event, value) => setLabel(value)}
            autoComplete="off"
          />
        </FormGroup>
        <FormGroup label={t("Password")} fieldId="known-password-secret">
          <PasswordInput
            id="known-password-secret"
            inputRef={inputRef}
            onEmptyChange={setEmpty}
            onEnter={() => add()}
            resetKey={added}
          />
        </FormGroup>
        <ActionGroup>
          <Button type="submit" isDisabled={empty}>
            {t("Add password")}
          </Button>
        </ActionGroup>
      </Form>
    </>
  );
}
