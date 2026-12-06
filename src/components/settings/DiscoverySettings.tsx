import {
  Content,
  Form,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Switch,
  TextInput,
} from "@patternfly/react-core";
import { useState, type FormEvent } from "react";
import { DEFAULT_DISCOVERY_ADDRESS, normalizeDiscoveryAddress } from "../../model/discovery";
import { useDiscovery, useServices, useSettings } from "../../services";
import { t } from "../../utils/i18n";
import { DiscoveryProblem } from "../instances/Discovery";

const ADDRESS_ID = "setting-discovery-address";

/** The discovery server settings and its state (SPECIFICATION.md §7.9, §7.10). */
export function DiscoverySettings() {
  const { settings: store } = useServices();
  const enabled = useSettings((state) => state.settings.discovery);
  const address = useSettings((state) => state.settings.discoveryAddress);
  const discovery = useDiscovery((state) => state);
  const [value, setValue] = useState(address);
  const [error, setError] = useState<string>();

  // The stored address changed, e.g. in another tab: show it.
  const [stored, setStored] = useState(address);
  if (stored !== address) {
    setStored(address);
    setValue(address);
  }

  /** Stores a valid address; invalid input stays in the field with the reason. */
  const apply = () => {
    const result = normalizeDiscoveryAddress(value);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(undefined);
    setValue(result.url);
    if (result.url !== address) store.getState().update({ discoveryAddress: result.url });
  };

  return (
    <Form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        apply();
      }}
    >
      <Switch
        id="setting-discovery"
        label={t("Find instances with the discovery server")}
        isChecked={enabled}
        onChange={(_event, on) => store.getState().update({ discovery: on, discoveryChosen: true })}
      />
      <FormGroup label={t("Server address")} fieldId={ADDRESS_ID}>
        <TextInput
          id={ADDRESS_ID}
          value={value}
          isDisabled={!enabled}
          validated={error ? "error" : "default"}
          aria-describedby={`${ADDRESS_ID}-helper`}
          onChange={(_event, text) => {
            setValue(text);
            setError(undefined);
          }}
          onBlur={apply}
          // Not left to the form: the command box of the hint is a second text field, and a form
          // with two of them is not submitted by Enter.
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              apply();
            }
          }}
        />
        <FormHelperText>
          <HelperText id={`${ADDRESS_ID}-helper`}>
            <HelperTextItem variant={error ? "error" : "default"}>
              {error ??
                t(
                  "The server runs on this computer: localhost or 127.0.0.1 with its port (default %s).",
                  DEFAULT_DISCOVERY_ADDRESS,
                )}
            </HelperTextItem>
          </HelperText>
        </FormHelperText>
      </FormGroup>
      {enabled &&
        (discovery.status === "connected" ? (
          <Content component="p" role="status">
            {discovery.instances.length === 1
              ? t(
                  "Connected to the discovery server %s. It has found 1 instance.",
                  discovery.version ?? "?",
                )
              : t(
                  "Connected to the discovery server %s. It has found %s instances.",
                  discovery.version ?? "?",
                  discovery.instances.length,
                )}
          </Content>
        ) : (
          <DiscoveryProblem state={discovery} titled />
        ))}
    </Form>
  );
}
