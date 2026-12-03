import { Alert, PageSection } from "@patternfly/react-core";
import { t } from "../../utils/i18n";

/**
 * Shown instead of the app when it is opened from `file://` (SPECIFICATION.md §4.1): that origin
 * is `null`, Agama cannot allow it in `inst.cors`, and localStorage is unreliable there.
 */
export function FileProtocolNotice() {
  return (
    <PageSection>
      <Alert variant="danger" isInline title={t("The dashboard cannot run from a local file")}>
        {t(
          "Serve it over HTTP(S) instead, for example with “npm run preview” or any static web server, or use the hosted version.",
        )}
      </Alert>
    </PageSection>
  );
}
