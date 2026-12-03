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
import { useState } from "react";
import { useInstances, useServices } from "../../services";
import { t } from "../../utils/i18n";
import { useLocalNetworkPermission } from "../../utils/useLocalNetworkPermission";
import { CorsNote } from "../common/CorsNote";
import { AddInstanceWizard } from "./AddInstanceWizard";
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

export function InstancesPage() {
  const count = useInstances((state) => state.instances.length);
  const [adding, setAdding] = useState(false);
  const openWizard = () => setAdding(true);

  return (
    <>
      <PageSection>
        <Title headingLevel="h1">{t("Instances")}</Title>
      </PageSection>
      <PageSection>
        <LocalNetworkBanner />
        {count === 0 ? (
          <EmptyState titleText={t("No instances yet")} headingLevel="h2">
            <EmptyStateBody>
              <CorsNote />
            </EmptyStateBody>
            <EmptyStateFooter>
              <EmptyStateActions>
                <Button onClick={openWizard}>{t("Add instance")}</Button>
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
