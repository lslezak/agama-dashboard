import {
  Alert,
  Breadcrumb,
  BreadcrumbItem,
  Button,
  EmptyState,
  EmptyStateBody,
  Flex,
  FlexItem,
  Form,
  FormGroup,
  FormHelperText,
  Grid,
  GridItem,
  HelperText,
  HelperTextItem,
  Label,
  List,
  ListItem,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  PageSection,
  TextArea,
  TextInput,
  Title,
} from "@patternfly/react-core";
import { useEffect, useState } from "react";
import { Link, useBlocker, useParams } from "react-router";
import {
  formatJson,
  nameError,
  sizeError,
  type Profile,
  type ProfileFormat,
} from "../../model/profile";
import { useProfiles, useServices } from "../../services";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";
import { ProfileCodeEditor, type EditorMarker } from "./editor/ProfileCodeEditor";
import { exportProfile } from "./ProfilesPage";
import { FormatToggle } from "./ProfileDialogs";
import { ValidateOnInstanceDialog } from "./ValidateOnInstanceDialog";

interface Draft {
  name: string;
  description: string;
  format: ProfileFormat;
  content: string;
}

const draftOf = (profile: Profile): Draft => ({
  name: profile.name,
  description: profile.description ?? "",
  format: profile.format,
  content: profile.content,
});

const sameDraft = (a: Draft, b: Draft) =>
  a.name === b.name &&
  a.description.trim() === b.description.trim() &&
  a.format === b.format &&
  a.content === b.content;

/** Asks before leaving with unsaved changes (§7.8.3): router navigation and page unload. */
function useUnsavedGuard(dirty: boolean) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return blocker;
}

function MarkerList({ markers }: { markers: EditorMarker[] }) {
  if (markers.length === 0) return null;
  const color = { error: "red", warning: "orange", info: "blue" } as const;
  return (
    <List isPlain aria-label={t("Problems")} className="pf-v6-u-mt-sm">
      {markers.slice(0, 50).map((marker, index) => (
        <ListItem key={index}>
          <Label color={color[marker.severity]} isCompact>
            {t("Line %s", marker.line)}
          </Label>{" "}
          {marker.message}
        </ListItem>
      ))}
    </List>
  );
}

function Editor({ profile }: { profile: Profile }) {
  const { profiles: store, notifications } = useServices();
  const all = useProfiles((state) => state.profiles);
  const [draft, setDraft] = useState(() => draftOf(profile));
  const [markers, setMarkers] = useState<EditorMarker[]>([]);
  const [formatError, setFormatError] = useState<string>();
  const [validating, setValidating] = useState(false);
  const saved = draftOf(profile);
  const dirty = !sameDraft(draft, saved);
  const blocker = useUnsavedGuard(dirty);
  const nameProblem = nameError(draft.name, all, profile.id);
  const sizeProblem = sizeError(draft.content);

  const change = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const save = () => {
    if (nameProblem || sizeProblem) return;
    store.getState().update(profile.id, { ...draft });
    notifications
      .getState()
      .notify({ variant: "success", title: t("Saved %s", draft.name.trim()) });
  };

  // Ctrl+S anywhere on the page, not only inside the editor (§7.8.3)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        document.getElementById("profile-save")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pretty = () => {
    try {
      change({ content: formatJson(draft.content) });
      setFormatError(undefined);
    } catch (error) {
      setFormatError(errorMessage(error));
    }
  };

  const errors = markers.filter((m) => m.severity === "error").length;

  return (
    <>
      <PageSection>
        <Breadcrumb>
          <BreadcrumbItem render={() => <Link to="/profiles">{t("Profiles")}</Link>} />
          <BreadcrumbItem isActive>{profile.name}</BreadcrumbItem>
        </Breadcrumb>
        <Title headingLevel="h1" className="pf-v6-u-mt-sm">
          {profile.name}
        </Title>
      </PageSection>
      <PageSection>
        <Grid hasGutter>
          <GridItem lg={4}>
            <Form onSubmit={(event) => event.preventDefault()}>
              <FormGroup label={t("Name")} isRequired fieldId="profile-name">
                <TextInput
                  id="profile-name"
                  value={draft.name}
                  onChange={(_event, name) => change({ name })}
                  validated={nameProblem ? "error" : "default"}
                  aria-describedby="profile-name-helper"
                />
                {nameProblem && (
                  <FormHelperText>
                    <HelperText id="profile-name-helper">
                      <HelperTextItem variant="error">{nameProblem}</HelperTextItem>
                    </HelperText>
                  </FormHelperText>
                )}
              </FormGroup>
              <FormGroup label={t("Format")} fieldId="profile-format" role="group">
                <FormatToggle value={draft.format} onChange={(format) => change({ format })} />
              </FormGroup>
              <FormGroup label={t("Description")} fieldId="profile-description">
                <TextArea
                  id="profile-description"
                  value={draft.description}
                  onChange={(_event, description) => change({ description })}
                  rows={3}
                  resizeOrientation="vertical"
                />
              </FormGroup>
            </Form>
          </GridItem>
          <GridItem lg={8}>
            <Flex spaceItems={{ default: "spaceItemsSm" }} className="pf-v6-u-mb-sm">
              <FlexItem>
                <Button
                  id="profile-save"
                  onClick={save}
                  isDisabled={!dirty || Boolean(nameProblem) || Boolean(sizeProblem)}
                >
                  {t("Save")}
                </Button>
              </FlexItem>
              <FlexItem>
                <Button variant="secondary" isDisabled={!dirty} onClick={() => setDraft(saved)}>
                  {t("Revert")}
                </Button>
              </FlexItem>
              {draft.format === "json" && (
                <FlexItem>
                  <Button variant="secondary" onClick={pretty}>
                    {t("Format")}
                  </Button>
                </FlexItem>
              )}
              <FlexItem>
                <Button variant="secondary" onClick={() => setValidating(true)}>
                  {t("Validate on instance…")}
                </Button>
              </FlexItem>
              <FlexItem>
                <Button variant="link" onClick={() => exportProfile({ ...profile, ...draft })}>
                  {t("Export")}
                </Button>
              </FlexItem>
              <FlexItem align={{ default: "alignRight" }}>
                {dirty ? (
                  <Label color="orange">{t("Unsaved changes")}</Label>
                ) : (
                  <Label color="green">{t("Saved")}</Label>
                )}
              </FlexItem>
            </Flex>
            {formatError && (
              <Alert
                isInline
                variant="danger"
                title={t("Cannot format: the content is not valid JSON")}
                className="pf-v6-u-mb-sm"
              >
                {formatError}
              </Alert>
            )}
            {sizeProblem && (
              <Alert isInline variant="danger" title={sizeProblem} className="pf-v6-u-mb-sm" />
            )}
            <ProfileCodeEditor
              value={draft.content}
              format={draft.format}
              onChange={(content) => change({ content })}
              onSave={() => document.getElementById("profile-save")?.click()}
              onMarkers={setMarkers}
            />
            {draft.format === "json" && errors === 0 && markers.length === 0 && (
              <HelperText className="pf-v6-u-mt-sm">
                <HelperTextItem>
                  {t(
                    "Checked against the bundled Agama schema. The instance validates again when loading.",
                  )}
                </HelperTextItem>
              </HelperText>
            )}
            <MarkerList markers={markers} />
          </GridItem>
        </Grid>
      </PageSection>
      {validating && (
        <ValidateOnInstanceDialog
          format={draft.format}
          content={draft.content}
          onClose={() => setValidating(false)}
        />
      )}
      {blocker.state === "blocked" && (
        <Modal
          isOpen
          variant="small"
          onClose={() => blocker.reset()}
          aria-labelledby="unsaved-title"
        >
          <ModalHeader
            title={t("Leave without saving?")}
            labelId="unsaved-title"
            titleIconVariant="warning"
          />
          <ModalBody>{t("The changes to %s are lost.", profile.name)}</ModalBody>
          <ModalFooter>
            <Button variant="danger" onClick={() => blocker.proceed()}>
              {t("Discard changes")}
            </Button>
            <Button variant="link" onClick={() => blocker.reset()}>
              {t("Stay")}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </>
  );
}

/** The profile editor route `#/profiles/:id` (SPECIFICATION.md §7.8.3, §8.3). */
export function ProfileEditorPage() {
  const { id } = useParams();
  const profile = useProfiles((state) => state.profiles.find((p) => p.id === id));
  if (!profile) {
    return (
      <PageSection>
        <EmptyState titleText={t("Profile not found")} headingLevel="h1">
          <EmptyStateBody>
            {t("It may have been deleted.")} <Link to="/profiles">{t("Back to profiles")}</Link>
          </EmptyStateBody>
        </EmptyState>
      </PageSection>
    );
  }
  // A new editor (and draft) per profile
  return <Editor key={profile.id} profile={profile} />;
}
