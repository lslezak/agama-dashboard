import {
  Alert,
  Button,
  Checkbox,
  Content,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  List,
  ListItem,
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

interface Failure {
  instance: Instance;
  message: string;
}

const failureMessage = (outcome: Exclude<LoginOutcome, { ok: true }>) =>
  outcome.reason === "wrongPassword" ? t("Wrong password") : errorMessage(outcome.error);

/**
 * Login to one instance, or the same password to several (bulk login, SPECIFICATION.md §7.3.1).
 * No `<form>` submission with a username, so password managers do not offer to save it (§9.2).
 */
export function LoginDialog({ targets, onClose }: { targets: Instance[]; onClose: () => void }) {
  const { manager } = useServices();
  const inputRef = useRef<HTMLInputElement>(null);
  const [empty, setEmpty] = useState(true);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // After a partial bulk failure, only the failed instances are tried again.
  const [remaining, setRemaining] = useState(targets);
  const [failures, setFailures] = useState<Failure[]>([]);
  const single = targets.length === 1;

  const submit = async () => {
    const input = inputRef.current;
    const password = input?.value ?? "";
    if (password === "" || busy) return;
    setBusy(true);
    const outcomes = await Promise.all(
      remaining.map((instance) => manager.login(instance.id, password, remember)),
    );
    setBusy(false);
    setAttempt((n) => n + 1); // hides a revealed password again
    const failed: Failure[] = [];
    outcomes.forEach((outcome, index) => {
      const instance = remaining[index];
      if (!outcome.ok && instance) failed.push({ instance, message: failureMessage(outcome) });
    });
    if (failed.length === 0) {
      onClose();
      return;
    }
    setFailures(failed);
    setRemaining(failed.map((f) => f.instance));
    if (input) {
      input.value = "";
      input.focus();
    }
    setEmpty(true);
  };

  const title = single
    ? t("Log in to %s", displayName(targets[0] as Instance))
    : t("Log in to %s instances", targets.length);
  const singleError = single ? failures[0]?.message : undefined;

  return (
    <Modal
      isOpen
      variant="small"
      onClose={onClose}
      aria-labelledby="login-title"
      elementToFocus="#login-password"
    >
      <ModalHeader title={title} labelId="login-title" />
      <ModalBody>
        <Form onSubmit={(event) => event.preventDefault()}>
          {!single && (
            <Content component="p">{t("The password is tried on each selected instance.")}</Content>
          )}
          <FormGroup label={t("Root password")} fieldId="login-password" isRequired>
            <PasswordInput
              id="login-password"
              inputRef={inputRef}
              onEmptyChange={setEmpty}
              onEnter={() => void submit()}
              isDisabled={busy}
              resetKey={attempt}
              validated={singleError ? "error" : "default"}
              aria-describedby="login-password-helper"
            />
            <FormHelperText>
              <HelperText id="login-password-helper">
                <HelperTextItem variant={singleError ? "error" : "default"}>
                  {singleError ??
                    t("The root password of the installer (not the installed system).")}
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
          {!single && failures.length > 0 && (
            <Alert
              isInline
              variant="danger"
              title={t("Login failed on %s instances", failures.length)}
            >
              <List>
                {failures.map(({ instance, message }) => (
                  <ListItem key={instance.id}>
                    {displayName(instance)}: {message}
                  </ListItem>
                ))}
              </List>
            </Alert>
          )}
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
