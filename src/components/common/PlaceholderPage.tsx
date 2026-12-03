import { EmptyState, EmptyStateBody, PageSection, Title } from "@patternfly/react-core";
import { t } from "../../utils/i18n";

interface PlaceholderPageProps {
  title: string;
  milestone: string;
}

/** Temporary page body for sections implemented in later milestones (SPECIFICATION.md §15). */
export function PlaceholderPage({ title, milestone }: PlaceholderPageProps) {
  return (
    <>
      <PageSection>
        <Title headingLevel="h1">{title}</Title>
      </PageSection>
      <PageSection>
        <EmptyState titleText={t("Not implemented yet")} headingLevel="h2">
          <EmptyStateBody>{t("This page arrives in milestone %s.", milestone)}</EmptyStateBody>
        </EmptyState>
      </PageSection>
    </>
  );
}
