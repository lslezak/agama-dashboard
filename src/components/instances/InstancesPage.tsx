import {
  Alert,
  AlertActionLink,
  Button,
  EmptyState,
  EmptyStateActions,
  EmptyStateBody,
  EmptyStateFooter,
  PageSection,
  Title,
} from "@patternfly/react-core";
import PlusCircleIcon from "@patternfly/react-icons/dist/esm/icons/plus-circle-icon";
import { useState } from "react";
import { useNavigate } from "react-router";
import { useStore } from "zustand";
import { useCredentials, useInstances, useServices, useSettings } from "../../services";
import { t } from "../../utils/i18n";
import { useLocalNetworkPermission } from "../../utils/useLocalNetworkPermission";
import { CorsNote } from "../common/CorsNote";
import { AddInstanceWizard } from "./AddInstanceWizard";
import { ScanButton } from "./Discovery";
import { InstanceTable } from "./InstanceTable";

/** Blocking banner when the browser denies local-network access (SPECIFICATION.md §4.1). */
function LocalNetworkBanner() {
  const permission = useLocalNetworkPermission();
  const { scheduler } = useServices();
  if (permission !== "denied") return null;
  return (
    <Alert
      isInline
      variant="danger"
      className="pf-v6-u-mb-md"
      title={t("The browser blocks this site from accessing devices on your local network")}
      actionLinks={
        <AlertActionLink onClick={() => scheduler.probeAll()}>{t("Retry")}</AlertActionLink>
      }
    >
      {t(
        "Open the site settings of this dashboard (the icon left of the address bar), allow “Local network access”, and reload the page.",
      )}
    </Alert>
  );
}

/**
 * Known passwords live in memory only, so after a reload they are gone (SPECIFICATION.md §7.3.2):
 * "Enter the known passwords to log in to n instances automatically" ("… to log in automatically"
 * for one).
 */
function KnownPasswordsBanner() {
  const navigate = useNavigate();
  const { connections } = useServices();
  const autoLogin = useSettings((state) => state.settings.autoLogin);
  const empty = useCredentials((state) => state.knownPasswords.length === 0);
  const waiting = useStore(
    connections,
    (state) =>
      Object.values(state.connections).filter(
        (c) => c.state === "needsLogin" || c.state === "loginFailed",
      ).length,
  );
  if (!autoLogin || !empty || waiting === 0) return null;
  return (
    <Alert
      isInline
      variant="info"
      className="pf-v6-u-mb-md"
      title={
        waiting === 1
          ? t("Enter the known passwords to log in automatically")
          : t("Enter the known passwords to log in to %s instances automatically", waiting)
      }
      actionLinks={
        <AlertActionLink onClick={() => void navigate("/settings#known-passwords")}>
          {t("Enter passwords")}
        </AlertActionLink>
      }
    />
  );
}

export function InstancesPage() {
  const count = useInstances((state) => state.instances.length);
  const [adding, setAdding] = useState(false);
  const openWizard = () => setAdding(true);

  return (
    <>
      <PageSection>
        <Title headingLevel="h1">{t("Agama instances")}</Title>
      </PageSection>
      <PageSection>
        <LocalNetworkBanner />
        <KnownPasswordsBanner />
        {count === 0 ? (
          <EmptyState titleText={t("No instances yet")} headingLevel="h2">
            <EmptyStateBody>
              <CorsNote />
            </EmptyStateBody>
            <EmptyStateFooter>
              <EmptyStateActions>
                <Button icon={<PlusCircleIcon />} onClick={openWizard}>
                  {t("Add")}
                </Button>
                <ScanButton />
              </EmptyStateActions>
            </EmptyStateFooter>
          </EmptyState>
        ) : (
          <InstanceTable onAdd={openWizard} />
        )}
      </PageSection>
      {adding && <AddInstanceWizard onClose={() => setAdding(false)} />}
    </>
  );
}
