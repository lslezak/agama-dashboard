import {
  Button,
  Checkbox,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@patternfly/react-core";
import { useRef, useState } from "react";
import type { LoginOutcome } from "../../api/instanceManager";
import { displayName, type Instance } from "../../model/instance";
import { useServices } from "../../services";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";
import { PasswordInput } from "../common/PasswordInput";

const failureMessage = (outcome: Exclude<LoginOutcome, { ok: true }>) =>
  outcome.reason === "wrongPassword" ? t("Wrong password") : errorMessage(outcome.error);

/**
 * Login to an instance (SPECIFICATION.md §7.3.1). There is no bulk login: a password added to the
 * known passwords is tried on the other instances that need a login automatically (§7.3.2).
 * No `<form>` submission with a username, so password managers do not offer to save it (§9.2).
 */
export function LoginDialog({ instance, onClose }: { instance: Instance; onClose: () => void }) {
  const { manager } = useServices();
  const inputRef = useRef<HTMLInputElement>(null);
  const [empty, setEmpty] = useState(true);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string>();

  const submit = async () => {
    const input = inputRef.current;
    const password = input?.value ?? "";
    if (password === "" || busy) return;
    setBusy(true);
    const outcome = await manager.login(instance.id, password, remember);
    setBusy(false);
    setAttempt((n) => n + 1); // hides a revealed password again
    if (outcome.ok) {
      onClose();
      return;
    }
    setError(failureMessage(outcome));
    if (input) {
      input.value = "";
      input.focus();
    }
    setEmpty(true);
  };

  return (
    <Modal
      isOpen
      variant="small"
      onClose={onClose}
      aria-labelledby="login-title"
      elementToFocus="#login-password"
    >
      <ModalHeader title={t("Log in to %s", displayName(instance))} labelId="login-title" />
      <ModalBody>
        <Form onSubmit={(event) => event.preventDefault()}>
          <FormGroup label={t("Root password")} fieldId="login-password" isRequired>
            <PasswordInput
              id="login-password"
              inputRef={inputRef}
              onEmptyChange={setEmpty}
              onEnter={() => void submit()}
              isDisabled={busy}
              resetKey={attempt}
              validated={error ? "error" : "default"}
              aria-describedby="login-password-helper"
            />
            <FormHelperText>
              <HelperText id="login-password-helper">
                <HelperTextItem variant={error ? "error" : "default"}>
                  {error ?? t("The root password of the installer (not the installed system).")}
                </HelperTextItem>
              </HelperText>
            </FormHelperText>
          </FormGroup>
          <Checkbox
            id="login-remember"
            label={t("Add to known passwords for this session")}
            description={t(
              "Kept in memory only and used to log in to other instances automatically.",
            )}
            isChecked={remember}
            onChange={(_event, checked) => setRemember(checked)}
          />
        </Form>
      </ModalBody>
      <ModalFooter>
        <Button onClick={() => void submit()} isDisabled={empty || busy} isLoading={busy}>
          {t("Log in")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
