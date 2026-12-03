import {
  Alert,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Form,
  Label,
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
import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { suggestNextUrl } from "../../model/addresses";
import { isReachableWithCors, type Instance } from "../../model/instance";
import { useConnection, useInstances, useServices } from "../../services";
import { t } from "../../utils/i18n";
import { useLocalNetworkPermission } from "../../utils/useLocalNetworkPermission";
import { CorsNote } from "../common/CorsNote";
import { connectionStateInfo } from "./connectionStates";
import { ConnectionProblemAlert } from "./ConnectionStatus";
import { AddressField, checkAddress } from "./InstanceDialogs";

const ADDRESS_FIELD_ID = "add-instance-address";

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

/** Step 3: what was added. Login, the host name and hardware follow in a later milestone. */
function SummaryStep({ instance }: { instance: Instance }) {
  const connection = useConnection(instance.id);
  const info = connectionStateInfo(connection.state);
  return (
    <DescriptionList isHorizontal>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Address")}</DescriptionListTerm>
        <DescriptionListDescription>{instance.activeAddress}</DescriptionListDescription>
      </DescriptionListGroup>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Status")}</DescriptionListTerm>
        <DescriptionListDescription>
          <Label color={info.color} icon={info.icon}>
            {info.title}
          </Label>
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
        nextButtonText={step === "summary" ? t("Finish") : t("Next")}
        cancelButtonText={addedId ? t("Close") : t("Cancel")}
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
    <Modal isOpen variant="medium" onEscapePress={onClose} aria-labelledby="add-instance-title">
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
        <WizardStep name={t("Summary")} id="summary">
          {added && <SummaryStep instance={added} />}
        </WizardStep>
      </Wizard>
    </Modal>
  );
}
