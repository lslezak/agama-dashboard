import {
  ClipboardCopy,
  Content,
  ExpandableSection,
  Stack,
  StackItem,
} from "@patternfly/react-core";
import { useState } from "react";
import { t } from "../../utils/i18n";

/** `inst.cors=<origin>` for this dashboard, never hard-coded (SPECIFICATION.md §7.1.2). */
export function corsBootParameter(origin: string = window.location.origin): string {
  return `inst.cors=${origin}`;
}

/** The boot parameter with a copy button. */
export function CorsBootParameter() {
  return (
    <ClipboardCopy
      isReadOnly
      hoverTip={t("Copy")}
      clickTip={t("Copied")}
      textAriaLabel={t("Boot parameter")}
      toggleAriaLabel={t("Show the boot parameter")}
    >
      {corsBootParameter()}
    </ClipboardCopy>
  );
}

/**
 * The CORS note (§7.1.2), shown in the Add wizard and in the empty instance list. The `*` value is
 * mentioned only in the collapsed troubleshooting note, as a testing-only option.
 */
export function CorsNote() {
  const [helpExpanded, setHelpExpanded] = useState(false);
  const [troubleshootingExpanded, setTroubleshootingExpanded] = useState(false);
  return (
    <Stack hasGutter>
      <StackItem>
        <Content component="p">
          {t("The Agama instance must be booted with the boot parameter")}
        </Content>
      </StackItem>
      <StackItem>
        <CorsBootParameter />
      </StackItem>
      <StackItem>
        <Content component="p">
          {t(
            "The value must match this dashboard's origin exactly (scheme, host and port, without any path). Only one origin can be specified.",
          )}
        </Content>
      </StackItem>
      <StackItem>
        <ExpandableSection
          toggleText={t("How do I add boot parameters?")}
          isExpanded={helpExpanded}
          onToggle={(_event, expanded) => setHelpExpanded(expanded)}
        >
          <Content component="ul">
            <Content component="li">
              {t(
                "In the boot menu, select the installer entry and press “e” to edit it. Append the parameter to the line that starts with “linux”, then press Ctrl+X or F10 to boot.",
              )}
            </Content>
            <Content component="li">
              {t("For PXE boot, append the parameter to the kernel command line.")}
            </Content>
          </Content>
        </ExpandableSection>
      </StackItem>
      <StackItem>
        <ExpandableSection
          toggleText={t("Troubleshooting")}
          isExpanded={troubleshootingExpanded}
          onToggle={(_event, expanded) => setTroubleshootingExpanded(expanded)}
        >
          <Content component="p">
            {t(
              "For testing only, inst.cors=* allows access from any origin. It also lets any web site you visit use the instance's API, so do not use it in production.",
            )}
          </Content>
        </ExpandableSection>
      </StackItem>
    </Stack>
  );
}
