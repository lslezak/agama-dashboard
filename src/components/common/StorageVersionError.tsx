import { Alert, Button, Checkbox, PageSection, Stack, StackItem } from "@patternfly/react-core";
import { useState } from "react";
import { clearStoredData, exportStoredData } from "../../store/persistence";
import { downloadJson } from "../../utils/download";
import { t } from "../../utils/i18n";

/**
 * Shown instead of the app when the stored data has an unknown schema version (SPECIFICATION.md
 * §6): it is never overwritten silently. The user can export it, and reset the dashboard.
 */
export function StorageVersionError({ found, storage }: { found: string; storage: Storage }) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <PageSection>
      <Alert variant="danger" title={t("The stored dashboard data has an unknown version")}>
        <Stack hasGutter>
          <StackItem>
            {t(
              "The data in this browser was written by another version of the dashboard (schema version %s). It was left unchanged. Export it, or reset the dashboard to start over.",
              found,
            )}
          </StackItem>
          <StackItem>
            <Button
              variant="secondary"
              onClick={() => downloadJson("agama-dashboard-data.json", exportStoredData(storage))}
            >
              {t("Export data")}
            </Button>
          </StackItem>
          <StackItem>
            <Checkbox
              id="confirm-reset"
              label={t("I understand that resetting deletes all instances, profiles and settings")}
              isChecked={confirmed}
              onChange={(_event, checked) => setConfirmed(checked)}
            />
          </StackItem>
          <StackItem>
            <Button
              variant="danger"
              isDisabled={!confirmed}
              onClick={() => {
                clearStoredData(storage);
                window.location.reload();
              }}
            >
              {t("Reset dashboard")}
            </Button>
          </StackItem>
        </Stack>
      </Alert>
    </PageSection>
  );
}
