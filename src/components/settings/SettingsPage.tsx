import {
  Button,
  Card,
  CardBody,
  CardTitle,
  Content,
  Form,
  FormGroup,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  PageSection,
  Radio,
  Stack,
  StackItem,
  Switch,
  Title,
} from "@patternfly/react-core";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { useServices, useSettings } from "../../services";
import { exportStoredData } from "../../store/persistence";
import { downloadJson } from "../../utils/download";
import { t } from "../../utils/i18n";
import { CorsBootParameter } from "../common/CorsNote";
import { DiscoverySettings } from "./DiscoverySettings";
import { KnownPasswords } from "./KnownPasswords";

function ResetDialog({ onClose }: { onClose: () => void }) {
  const { reset } = useServices();
  return (
    <Modal isOpen variant="small" onClose={onClose} aria-labelledby="reset-title">
      <ModalHeader title={t("Reset dashboard?")} labelId="reset-title" titleIconVariant="warning" />
      <ModalBody>
        {t(
          "This deletes all instances, profiles, settings and sessions stored by this dashboard in this browser. The installers themselves are not changed.",
        )}
      </ModalBody>
      <ModalFooter>
        <Button variant="danger" onClick={reset}>
          {t("Reset")}
        </Button>
        <Button variant="link" onClick={onClose}>
          {t("Cancel")}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/** The settings (SPECIFICATION.md §7.10). */
export function SettingsPage() {
  const { settings: store } = useServices();
  const settings = useSettings((state) => state.settings);
  const update = store.getState().update;
  const [resetting, setResetting] = useState(false);
  const { hash } = useLocation();

  // "Enter passwords" in the instances banner links here and opens the Add dialog (§7.3.2). The
  // The discovery status on the Instances page links to its settings (§7.9).
  const enterPasswords = hash === "#known-passwords";
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  const exportAll = () => {
    const date = new Date().toISOString().slice(0, 10);
    // Instances, profiles and settings; never sessions or known passwords (§7.10, §9.2).
    downloadJson(`agama-dashboard-${date}.json`, exportStoredData(window.localStorage));
  };

  return (
    <>
      <PageSection>
        <Title headingLevel="h1">{t("Dashboard settings")}</Title>
      </PageSection>
      <PageSection>
        <Stack hasGutter>
          <StackItem>
            <Card>
              <CardTitle>
                <Title headingLevel="h2" size="lg">
                  {t("Login")}
                </Title>
              </CardTitle>
              <CardBody>
                <Form>
                  <Switch
                    id="setting-auto-login"
                    label={t("Log in automatically with the known passwords")}
                    isChecked={settings.autoLogin}
                    onChange={(_event, on) => update({ autoLogin: on })}
                  />
                  <FormGroup
                    role="radiogroup"
                    fieldId="setting-sessions"
                    label={t("Keep sessions")}
                    isStack
                  >
                    <Radio
                      id="setting-sessions-tab"
                      name="setting-sessions"
                      label={t("In this tab only")}
                      description={t("Sessions end when the tab is closed (default).")}
                      isChecked={settings.rememberSessions === "tab"}
                      onChange={() => update({ rememberSessions: "tab" })}
                    />
                    <Radio
                      id="setting-sessions-browser"
                      name="setting-sessions"
                      label={t("In this browser")}
                      description={t(
                        "Sessions survive closing the browser, until the tokens expire (24 hours). Anyone using this browser profile can control the instances meanwhile.",
                      )}
                      isChecked={settings.rememberSessions === "browser"}
                      onChange={() => update({ rememberSessions: "browser" })}
                    />
                  </FormGroup>
                </Form>
              </CardBody>
            </Card>
          </StackItem>
          <StackItem>
            <Card id="known-passwords">
              <CardTitle>
                <Title headingLevel="h2" size="lg">
                  {t("Known passwords")}
                </Title>
              </CardTitle>
              <CardBody>
                <KnownPasswords startAdding={enterPasswords} />
              </CardBody>
            </Card>
          </StackItem>
          <StackItem>
            <Card>
              <CardTitle>
                <Title headingLevel="h2" size="lg">
                  {t("Behaviour")}
                </Title>
              </CardTitle>
              <CardBody>
                <Form>
                  <Switch
                    id="setting-prefer-ip"
                    label={t("After login use IP address instead of the mDNS *.local name")}
                    isChecked={settings.preferIpAddress}
                    onChange={(_event, on) => update({ preferIpAddress: on })}
                  />
                  <Switch
                    id="setting-confirm-bulk"
                    label={t("Confirm actions on several instances")}
                    isChecked={settings.confirmBulkActions}
                    onChange={(_event, on) => update({ confirmBulkActions: on })}
                  />
                  <Content component="small">
                    {t("Starting an installation always asks for confirmation.")}
                  </Content>
                </Form>
              </CardBody>
            </Card>
          </StackItem>
          <StackItem>
            <Card id="discovery">
              <CardTitle>
                <Title headingLevel="h2" size="lg">
                  {t("Discovery server")}
                </Title>
              </CardTitle>
              <CardBody>
                <DiscoverySettings />
              </CardBody>
            </Card>
          </StackItem>
          <StackItem>
            <Card>
              <CardTitle>
                <Title headingLevel="h2" size="lg">
                  {t("Boot parameter")}
                </Title>
              </CardTitle>
              <CardBody>
                <Content component="p">
                  {t("Boot the Agama instances with this parameter to allow this dashboard:")}
                </Content>
                <CorsBootParameter />
              </CardBody>
            </Card>
          </StackItem>
          <StackItem>
            <Card>
              <CardTitle>
                <Title headingLevel="h2" size="lg">
                  {t("Data")}
                </Title>
              </CardTitle>
              <CardBody>
                <Content component="p">
                  {t(
                    "The export contains the instances, profiles and settings. It never contains login passwords or session tokens; profiles are exported as they are, including any passwords in them.",
                  )}
                </Content>
                <Button variant="secondary" onClick={exportAll}>
                  {t("Export all data")}
                </Button>{" "}
                <Button variant="danger" onClick={() => setResetting(true)}>
                  {t("Reset dashboard")}
                </Button>
              </CardBody>
            </Card>
          </StackItem>
        </Stack>
      </PageSection>
      {resetting && <ResetDialog onClose={() => setResetting(false)} />}
    </>
  );
}
