import {
  Alert,
  Button,
  Checkbox,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Modal,
  Spinner,
  Stack,
  StackItem,
  Wizard,
  WizardFooter,
  WizardHeader,
  WizardStep,
  useWizardContext,
  type CustomWizardFooterFunction,
} from "@patternfly/react-core";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { suggestNextUrl } from "../../model/addresses";
import { displayName, isReachableWithCors, type Instance } from "../../model/instance";
import { useConnection, useInstances, useServices } from "../../services";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";
import { useLocalNetworkPermission } from "../../utils/useLocalNetworkPermission";
import { CorsNote } from "../common/CorsNote";
import { PasswordInput } from "../common/PasswordInput";
import { ConnectionProblemAlert } from "./ConnectionStatus";
import { AddressList } from "./InstanceDetails";
import { AddressField, checkAddress } from "./InstanceDialogs";
import { InstanceStatusCell } from "./InstanceStatusCell";

const ADDRESS_FIELD_ID = "add-instance-address";
const CANCEL_BUTTON_ID = "add-instance-cancel";

/** Step 1 (SPECIFICATION.md §7.1.1): the address, pre-filled with the suggestion, and the CORS note. */
function AddressStep({
  value,
  error,
  onChange,
  onSubmit,
}: {
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
  onSubmit: () => boolean;
}) {
  const permission = useLocalNetworkPermission();
  const { goToNextStep } = useWizardContext();
  return (
    <Stack hasGutter>
      <StackItem>
        <Form
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (onSubmit()) void goToNextStep();
          }}
        >
          <AddressField id={ADDRESS_FIELD_ID} value={value} error={error} onChange={onChange} />
        </Form>
      </StackItem>
      {permission === "prompt" && (
        <StackItem>
          <Alert isInline isPlain variant="info" title={t("Your browser may ask for permission")}>
            {t(
              "The browser may ask to allow this site to access devices on your local network. Allow it, otherwise the dashboard cannot reach the instance.",
            )}
          </Alert>
        </StackItem>
      )}
      <StackItem>
        <CorsNote />
      </StackItem>
    </Stack>
  );
}

/**
 * Step 2: the connection diagnosis and the certificate trust flow (§7.2.2). While this step is
 * shown, the instance is re-probed every 2 s, and the wizard advances when it becomes reachable.
 */
function ConnectionStep({ instance }: { instance: Instance }) {
  const { scheduler } = useServices();
  const { goToNextStep } = useWizardContext();
  const connection = useConnection(instance.id);
  const reachable = isReachableWithCors(connection.state);

  useEffect(() => {
    if (reachable) return undefined;
    return scheduler.watch(instance.id, () => false);
  }, [scheduler, instance.id, reachable]);

  useEffect(() => {
    if (reachable) void goToNextStep();
  }, [reachable, goToNextStep]);

  if (connection.state === "unknown" || connection.state === "probing") {
    return (
      <Content component="p">
        <Spinner size="md" aria-hidden /> {t("Connecting to %s…", instance.activeAddress)}
      </Content>
    );
  }
  return (
    <Stack hasGutter>
      <StackItem>
        <ConnectionProblemAlert instance={instance} />
      </StackItem>
      {connection.state === "unreachableOrUntrusted" && (
        <StackItem>
          <Content component="ol">
            <Content component="li">
              {t("Click “Open to accept the certificate”. The instance opens in a new tab.")}
            </Content>
            <Content component="li">
              {t(
                'Accept the browser\'s security warning. The page then shows {"status":"success"} and you can close it.',
              )}
            </Content>
            <Content component="li">
              {t("Come back here: the dashboard notices it within a few seconds.")}
            </Content>
          </Content>
          <Content component="small">
            {t(
              "For many machines, deploy a CA-signed certificate to the instances instead, or import the certificate into the trust store of the operating system or browser.",
            )}
          </Content>
        </StackItem>
      )}
    </Stack>
  );
}

/**
 * Step 3 (§7.1.1, §7.3): log in, unless a known password already worked. The wizard advances by
 * itself once connected; "Log in later" skips the step.
 */
function LoginStep({ instance }: { instance: Instance }) {
  const { manager } = useServices();
  const { goToNextStep } = useWizardContext();
  const { state } = useConnection(instance.id);
  const inputRef = useRef<HTMLInputElement>(null);
  const [empty, setEmpty] = useState(true);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const connected = state === "connected";
  const askingForPassword = state === "needsLogin" || state === "loginFailed";

  useEffect(() => {
    if (connected) void goToNextStep();
  }, [connected, goToNextStep]);

  // The password field takes the focus whenever it (re)appears, for keyboard users (§1.3). After
  // the wizard's own focus move to the step content, which it makes in a timeout on step change.
  useEffect(() => {
    if (!askingForPassword) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [askingForPassword]);

  const submit = async () => {
    const input = inputRef.current;
    const password = input?.value ?? "";
    if (password === "" || busy) return;
    setBusy(true);
    setError(undefined);
    const outcome = await manager.login(instance.id, password, remember);
    setBusy(false);
    setAttempt((n) => n + 1);
    if (outcome.ok) return;
    setError(
      outcome.reason === "wrongPassword" ? t("Wrong password") : errorMessage(outcome.error),
    );
    if (input) {
      input.value = "";
      input.focus();
    }
    setEmpty(true);
  };

  if (state === "loggingIn" || state === "probing" || connected) {
    return (
      <Content component="p">
        <Spinner size="md" aria-hidden /> {t("Logging in to %s…", displayName(instance))}
      </Content>
    );
  }
  if (state !== "needsLogin" && state !== "loginFailed") {
    return <ConnectionProblemAlert instance={instance} />;
  }
  return (
    <Form onSubmit={(event: FormEvent) => event.preventDefault()}>
      {state === "loginFailed" && !error && (
        <Alert isInline variant="warning" title={t("None of the known passwords worked")} />
      )}
      <FormGroup label={t("Root password")} fieldId="wizard-password" isRequired>
        <PasswordInput
          id="wizard-password"
          inputRef={inputRef}
          onEmptyChange={setEmpty}
          onEnter={() => void submit()}
          isDisabled={busy}
          resetKey={attempt}
          validated={error ? "error" : "default"}
          aria-describedby="wizard-password-helper"
        />
        <FormHelperText>
          <HelperText id="wizard-password-helper">
            <HelperTextItem variant={error ? "error" : "default"}>
              {error ?? t("The root password of the installer (not the installed system).")}
            </HelperTextItem>
          </HelperText>
        </FormHelperText>
      </FormGroup>
      <Checkbox
        id="wizard-remember"
        label={t("Add to known passwords for this session")}
        isChecked={remember}
        onChange={(_event, checked) => setRemember(checked)}
      />
      <div>
        <Button onClick={() => void submit()} isDisabled={empty || busy} isLoading={busy}>
          {t("Log in")}
        </Button>
      </div>
    </Form>
  );
}

/** Step 4: the host name, the addresses (§7.2.4) and the status. */
function SummaryStep({ instance }: { instance: Instance }) {
  return (
    <DescriptionList isHorizontal>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Name")}</DescriptionListTerm>
        <DescriptionListDescription>{displayName(instance)}</DescriptionListDescription>
      </DescriptionListGroup>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Addresses")}</DescriptionListTerm>
        <DescriptionListDescription>
          <AddressList instance={instance} />
        </DescriptionListDescription>
      </DescriptionListGroup>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Status")}</DescriptionListTerm>
        <DescriptionListDescription>
          <InstanceStatusCell instance={instance} />
        </DescriptionListDescription>
      </DescriptionListGroup>
    </DescriptionList>
  );
}

/**
 * The Add instance wizard (§7.1.1). The instance is registered when the address step is
 * completed, so closing the wizard later does not lose it.
 */
export function AddInstanceWizard({ onClose }: { onClose: () => void }) {
  const { instances } = useServices();
  const [suggestion] = useState(() => suggestNextUrl(instances.getState().instances));
  const [address, setAddress] = useState(suggestion);
  const [error, setError] = useState<string>();
  const [addedId, setAddedId] = useState<string>();
  const added = useInstances((state) => state.instances.find((i) => i.id === addedId));
  const connection = useConnection(addedId);

  /** Registers the instance; returns whether the wizard may advance. */
  const submitAddress = (): boolean => {
    if (added) return true;
    const result = checkAddress(address, instances.getState().instances);
    if ("error" in result) {
      setError(result.error);
      return false;
    }
    setAddedId(instances.getState().add(result.url).id);
    return true;
  };

  /** One footer for all steps: Next registers the instance on the address step (§7.1.1). */
  const footer: CustomWizardFooterFunction = (activeStep, next, _back, close) => {
    const step = activeStep.id;
    const onNext = (event: MouseEvent<HTMLButtonElement>) => {
      if (step === "address") {
        if (submitAddress()) void next(event);
      } else if (step === "summary") {
        onClose();
      } else {
        void next(event);
      }
    };
    return (
      <WizardFooter
        activeStep={activeStep}
        onNext={onNext}
        onBack={() => undefined}
        onClose={(event) => void close(event)}
        isBackHidden
        nextButtonText={
          step === "summary"
            ? t("Finish")
            : step === "login" && connection.state !== "connected"
              ? t("Log in later")
              : t("Next")
        }
        cancelButtonText={addedId ? t("Close") : t("Cancel")}
        cancelButtonProps={{ id: CANCEL_BUTTON_ID }}
        isNextDisabled={
          step === "address"
            ? address.trim() === ""
            : step === "connection" && !isReachableWithCors(connection.state)
        }
      />
    );
  };

  return (
    // The wizard header has the close button; the modal itself only closes on Escape.
    <Modal
      isOpen
      variant="medium"
      onEscapePress={onClose}
      aria-labelledby="add-instance-title"
      // focus-trap restores this focus when the focused element goes away, e.g. the address field on
      // the next step: a selector matching nothing would throw, so the footer's Cancel (after the
      // field in document order, so querySelector prefers the field) is the fallback.
      elementToFocus={`#${ADDRESS_FIELD_ID}, #${CANCEL_BUTTON_ID}`}
    >
      <Wizard
        height={560}
        isVisitRequired
        onClose={onClose}
        footer={footer}
        header={
          <WizardHeader
            title={t("Add instance")}
            titleId="add-instance-title"
            onClose={onClose}
            closeButtonAriaLabel={t("Close the wizard")}
          />
        }
      >
        <WizardStep name={t("Address")} id="address">
          <AddressStep
            value={address}
            error={error}
            onChange={(value) => {
              setAddress(value);
              setError(undefined);
            }}
            onSubmit={submitAddress}
          />
        </WizardStep>
        <WizardStep name={t("Connection")} id="connection">
          {added && <ConnectionStep instance={added} />}
        </WizardStep>
        <WizardStep name={t("Log in")} id="login">
          {added && <LoginStep instance={added} />}
        </WizardStep>
        <WizardStep name={t("Summary")} id="summary">
          {added && <SummaryStep instance={added} />}
        </WizardStep>
      </Wizard>
    </Modal>
  );
}
