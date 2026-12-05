/**
 * The Load dialog (SPECIFICATION.md §7.8.5): targets and profile, an optional edit of a temporary
 * copy (§7.8.4), merge or replace, then the per-target results. Monaco is loaded only when the
 * review step is shown (§11).
 */
import {
  Alert,
  Button,
  Checkbox,
  Content,
  Form,
  FormGroup,
  FormHelperText,
  FormSelect,
  FormSelectOption,
  HelperText,
  HelperTextItem,
  Icon,
  List,
  ListItem,
  Modal,
  Radio,
  Spinner,
  Stack,
  StackItem,
  Switch,
  Wizard,
  WizardFooter,
  WizardHeader,
  WizardStep,
  type CustomWizardFooterFunction,
} from "@patternfly/react-core";
import CheckCircleIcon from "@patternfly/react-icons/dist/esm/icons/check-circle-icon";
import ExclamationCircleIcon from "@patternfly/react-icons/dist/esm/icons/exclamation-circle-icon";
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import type { InstanceManager } from "../../api/instanceManager";
import { loadProfile, type LoadResult } from "../../api/profileCheck";
import type { LoadMode } from "../../api/types";
import { displayName, type Instance } from "../../model/instance";
import { DROPPED_FILE_ID, sizeError, type Profile, type ProfileFormat } from "../../model/profile";
import { useInstances, useProfiles, useServices } from "../../services";
import { createLimiter } from "../../utils/limiter";
import { t } from "../../utils/i18n";
import { InstallDialog } from "../instances/InstallDialog";
import { useInstallBlockers, useLoadBlockers } from "../instances/useInstanceData";
import { MarkerList } from "./editor/MarkerList";
import type { EditorMarker } from "./editor/ProfileCodeEditor";
import { CheckFailureAlert } from "./ValidateOnInstanceDialog";

const ProfileCodeEditor = lazy(async () => ({
  default: (await import("./editor/ProfileCodeEditor")).ProfileCodeEditor,
}));

/** At most this many targets are processed at a time (§7.8.5, step 4). */
export const LOAD_CONCURRENCY = 4;

/** Loads the content into one instance (§7.8.5, step 4); not connected is a failed load. */
export async function loadInto(
  manager: InstanceManager,
  id: string,
  format: ProfileFormat,
  content: string,
  mode: LoadMode,
): Promise<LoadResult> {
  const api = manager.api(id);
  return api
    ? await loadProfile(api, format, content, mode)
    : { ok: false, stage: "load", message: t("Not connected"), errors: [] };
}

type TargetResult =
  { state: "waiting" } | { state: "running" } | { state: "done"; result: LoadResult };

export interface LoadProfileDialogProps {
  /** Pre-selected profile ("Load into…", drag & drop) */
  profileId?: string | undefined;
  /** A file dropped onto an instance row: offered first and pre-selected, but not stored */
  file?: Profile | undefined;
  /** Pre-selected instances ("Load profile…", drag & drop); blocked ones are not checked */
  targetIds?: readonly string[] | undefined;
  /** Start at the review step with "Edit before loading" on (the drop menu, §7.8.5) */
  edit?: boolean | undefined;
  onClose: () => void;
}

function TargetsStep({
  profiles,
  profileId,
  onProfile,
  checked,
  onCheck,
  blockers,
}: {
  profiles: Profile[];
  profileId: string;
  onProfile: (id: string) => void;
  checked: ReadonlySet<string>;
  onCheck: (id: string, on: boolean) => void;
  blockers: Record<string, string | undefined>;
}) {
  const instances = useInstances((state) => state.instances);
  return (
    <Form onSubmit={(event) => event.preventDefault()}>
      <FormGroup label={t("Profile")} fieldId="load-profile" isRequired>
        {profiles.length === 0 ? (
          <Content component="p">{t("No profiles yet. Create one on the Profiles page.")}</Content>
        ) : (
          <FormSelect
            id="load-profile"
            value={profileId}
            onChange={(_event, value) => onProfile(value)}
          >
            <FormSelectOption value="" label={t("Choose a profile")} isPlaceholder isDisabled />
            {profiles.map((profile) => (
              <FormSelectOption
                key={profile.id}
                value={profile.id}
                label={
                  profile.id === DROPPED_FILE_ID
                    ? t("%s (dropped file)", profile.name)
                    : profile.name
                }
              />
            ))}
          </FormSelect>
        )}
      </FormGroup>
      <FormGroup label={t("Instances")} role="group" fieldId="load-targets" isStack isRequired>
        {instances.length === 0 && (
          <Content component="p">{t("No instances yet. Add one on the Instances page.")}</Content>
        )}
        {instances.map((instance) => {
          const blocker = blockers[instance.id];
          return (
            <Checkbox
              key={instance.id}
              id={`load-target-${instance.id}`}
              label={displayName(instance)}
              description={blocker}
              isDisabled={blocker !== undefined}
              isChecked={blocker === undefined && checked.has(instance.id)}
              onChange={(_event, on) => onCheck(instance.id, on)}
            />
          );
        })}
      </FormGroup>
    </Form>
  );
}

/**
 * The review step fills the wizard's body (§7.8.5): the editor takes the height the other parts
 * leave, so the step fits without a scroll bar; a long problem list scrolls on its own.
 */
const FILL: CSSProperties = { height: "100%" };
// A zero basis: the editor keeps the size Monaco last laid out, which must not count as content.
const EDITOR_AREA: CSSProperties = { flex: "1 1 0", minHeight: "10rem", overflow: "hidden" };
const PROBLEMS_AREA: CSSProperties = { maxHeight: "6rem", overflowY: "auto" };

function ReviewStep({
  profile,
  editing,
  onEditing,
  draft,
  onDraft,
  saveBack,
  onSaveBack,
}: {
  profile: Profile;
  editing: boolean;
  onEditing: (on: boolean) => void;
  draft: string;
  onDraft: (value: string) => void;
  /** Not for a dropped file: there is no stored profile */
  saveBack: boolean | undefined;
  onSaveBack: (on: boolean) => void;
}) {
  const [markers, setMarkers] = useState<EditorMarker[]>([]);
  const tooLarge = editing ? sizeError(draft) : undefined;
  return (
    <Stack hasGutter style={FILL}>
      <StackItem>
        <Switch
          id="load-edit"
          label={t("Edit before loading")}
          isChecked={editing}
          onChange={(_event, on) => onEditing(on)}
        />
        <HelperText>
          <HelperTextItem>
            {saveBack === undefined
              ? editing
                ? t("You are editing a temporary copy. The file stays unchanged.")
                : t("The file is loaded as it is. You can skip this step.")
              : editing
                ? t("You are editing a temporary copy. The stored profile stays unchanged.")
                : t("The profile is loaded as stored. You can skip this step.")}
          </HelperTextItem>
        </HelperText>
      </StackItem>
      <StackItem isFilled style={EDITOR_AREA}>
        <Suspense fallback={<Spinner size="lg" aria-label={t("Loading the editor")} />}>
          <ProfileCodeEditor
            value={editing ? draft : profile.content}
            format={profile.format}
            onChange={onDraft}
            onMarkers={setMarkers}
            isReadOnly={!editing}
            height="100%"
          />
        </Suspense>
      </StackItem>
      {editing && markers.length > 0 && (
        // Scrolls when long: focusable, so that it can be scrolled with the keyboard.
        <StackItem style={PROBLEMS_AREA} tabIndex={0} role="region" aria-label={t("Problems")}>
          <MarkerList markers={markers} />
        </StackItem>
      )}
      {tooLarge && (
        <StackItem>
          <Alert isInline variant="danger" title={tooLarge} />
        </StackItem>
      )}
      {editing && saveBack !== undefined && (
        <StackItem>
          <Checkbox
            id="load-save-back"
            label={t("Save changes back to the profile")}
            isChecked={saveBack}
            onChange={(_event, on) => onSaveBack(on)}
          />
        </StackItem>
      )}
    </Stack>
  );
}

function ModeStep({
  mode,
  onMode,
  summary,
}: {
  mode: LoadMode;
  onMode: (mode: LoadMode) => void;
  summary: string;
}) {
  return (
    <Form onSubmit={(event) => event.preventDefault()}>
      <FormGroup label={t("Mode")} role="radiogroup" fieldId="load-mode" isStack>
        <Radio
          id="load-mode-merge"
          name="load-mode"
          label={t("Merge")}
          description={t(
            "Merges the profile into the current configuration, like “agama config load”.",
          )}
          isChecked={mode === "merge"}
          onChange={() => onMode("merge")}
        />
        <Radio
          id="load-mode-replace"
          name="load-mode"
          label={t("Replace")}
          description={t(
            "Replaces the whole configuration: settings that are not in the profile are removed.",
          )}
          isChecked={mode === "replace"}
          onChange={() => onMode("replace")}
        />
      </FormGroup>
      <FormHelperText>
        <HelperText>
          <HelperTextItem>{summary}</HelperTextItem>
        </HelperText>
      </FormHelperText>
    </Form>
  );
}

function ResultsStep({
  results,
  onInstall,
}: {
  results: [string, TargetResult][];
  onInstall: (targets: Instance[]) => void;
}) {
  const instances = useInstances((state) => state.instances);
  const name = (id: string) => {
    const instance = instances.find((i) => i.id === id);
    return instance ? displayName(instance) : id;
  };
  const done = results.filter(([, r]) => r.state === "done");
  const loadedIds = new Set(
    done.filter(([, r]) => r.state === "done" && r.result.ok).map(([id]) => id),
  );
  const loaded = loadedIds.size;
  // "Install now" for the targets that became ready (§7.8.5, step 5).
  const loadedInstances = instances.filter((i) => loadedIds.has(i.id));
  const installBlockers = useInstallBlockers(loadedInstances);
  const ready = loadedInstances.filter((i) => installBlockers[i.id] === undefined);
  return (
    <Stack hasGutter>
      <StackItem>
        <List isPlain aria-label={t("Results")}>
          {results.map(([id, target]) => (
            <ListItem key={id} aria-label={name(id)}>
              {target.state === "done" ? (
                target.result.ok ? (
                  <Icon status="success" isInline>
                    <CheckCircleIcon />
                  </Icon>
                ) : (
                  <Icon status="danger" isInline>
                    <ExclamationCircleIcon />
                  </Icon>
                )
              ) : (
                <Spinner size="sm" isInline aria-hidden />
              )}{" "}
              <strong>{name(id)}</strong>{" "}
              {target.state === "waiting"
                ? t("Waiting…")
                : target.state === "running"
                  ? t("Loading…")
                  : target.result.ok
                    ? t("Loaded")
                    : t("Failed")}
              {target.state === "done" && !target.result.ok && (
                <div className="pf-v6-u-mt-sm">
                  <CheckFailureAlert failure={target.result} />
                </div>
              )}
            </ListItem>
          ))}
        </List>
      </StackItem>
      {done.length === results.length && (
        <StackItem>
          <Content component="p">
            {loaded === results.length
              ? t(
                  "The profile was loaded. The instances now compute their proposals; the status follows on the Instances page.",
                )
              : t("Loaded into %s of %s instances.", loaded, results.length)}
          </Content>
          {ready.length > 0 && (
            <Button variant="primary" onClick={() => onInstall(ready)}>
              {ready.length === loaded
                ? t("Install now…")
                : t("Install now on %s ready instances…", ready.length)}
            </Button>
          )}
        </StackItem>
      )}
    </Stack>
  );
}

export function LoadProfileDialog({
  profileId,
  file,
  targetIds = [],
  edit = false,
  onClose,
}: LoadProfileDialogProps) {
  const { manager, profiles: store, notifications } = useServices();
  const stored = useProfiles((state) => state.profiles);
  const instances = useInstances((state) => state.instances);
  const blockers = useLoadBlockers(instances);
  const sortedStored = [...stored].sort((a, b) => a.name.localeCompare(b.name));
  const profiles = file ? [file, ...stored] : stored;
  const sorted = file ? [file, ...sortedStored] : sortedStored;

  const [chosenId, setChosenId] = useState(
    file ? file.id : profileId && stored.some((p) => p.id === profileId) ? profileId : "",
  );
  const [checked, setChecked] = useState<ReadonlySet<string>>(
    () => new Set(targetIds.filter((id) => blockers[id] === undefined)),
  );
  // Only with a profile to edit; the wizard reads its start step once.
  const [startEditing] = useState(edit && chosenId !== "");
  const [editing, setEditing] = useState(startEditing);
  const [draft, setDraft] = useState<string>();
  const [saveBack, setSaveBack] = useState(false);
  const [mode, setMode] = useState<LoadMode>("merge");
  const [results, setResults] = useState<[string, TargetResult][]>();
  const [installTargets, setInstallTargets] = useState<Instance[]>();
  const open = useRef(true);
  useEffect(
    () => () => {
      open.current = false;
    },
    [],
  );

  const profile = profiles.find((p) => p.id === chosenId);
  const targets = instances.filter((i) => checked.has(i.id) && blockers[i.id] === undefined);
  const content = editing && profile ? (draft ?? profile.content) : profile?.content;
  const edited = profile !== undefined && content !== profile.content;

  const chooseProfile = (id: string) => {
    setChosenId(id);
    setEditing(false);
    setDraft(undefined);
    setSaveBack(false);
  };

  const start = () => {
    if (!profile || content === undefined) return;
    const format = profile.format;
    const ids = targets.map((i) => i.id);
    if (edited && saveBack && profile !== file) store.getState().update(profile.id, { content });
    const state = new Map<string, TargetResult>(ids.map((id) => [id, { state: "waiting" }]));
    const publish = () => setResults([...state.entries()]);
    const set = (id: string, result: TargetResult) => {
      state.set(id, result);
      publish();
    };
    publish();
    const limit = createLimiter(LOAD_CONCURRENCY);
    void Promise.all(
      ids.map((id) =>
        limit(async () => {
          set(id, { state: "running" });
          const result = await loadInto(manager, id, format, content, mode);
          set(id, { state: "done", result });
          return result;
        }),
      ),
    ).then((all) => {
      // The results stay visible in the dialog; a toast only if it was closed meanwhile.
      if (open.current) return;
      const failed = all.filter((r) => !r.ok).length;
      notifications.getState().notify(
        failed === 0
          ? {
              variant: "success",
              title: t("Loaded %s into %s instances", profile.name, all.length),
            }
          : {
              variant: "danger",
              title: t("Loading %s failed on %s of %s instances", profile.name, failed, all.length),
            },
      );
    });
  };

  const started = results !== undefined;
  const summary = !profile
    ? ""
    : edited
      ? t("The edited copy of %s will be loaded into %s instances.", profile.name, targets.length)
      : t("%s will be loaded into %s instances.", profile.name, targets.length);

  const footer: CustomWizardFooterFunction = (activeStep, next, back, close) => {
    const step = activeStep.id;
    return (
      <WizardFooter
        activeStep={activeStep}
        onNext={(event) => {
          if (step === "results") return onClose();
          if (step === "mode") start();
          void next(event);
        }}
        onBack={(event) => void back(event)}
        onClose={(event) => void close(event)}
        isBackDisabled={step === "targets"}
        isBackHidden={step === "results"}
        isCancelHidden={step === "results"}
        nextButtonText={step === "mode" ? t("Load") : step === "results" ? t("Close") : t("Next")}
        isNextDisabled={
          step === "targets"
            ? !profile || targets.length === 0
            : step === "review"
              ? editing && sizeError(draft ?? "") !== undefined
              : false
        }
      />
    );
  };

  if (installTargets) return <InstallDialog targets={installTargets} onClose={onClose} />;

  return (
    <Modal isOpen variant="large" onEscapePress={onClose} aria-labelledby="load-profile-title">
      <Wizard
        height={640}
        isVisitRequired
        startIndex={startEditing ? 2 : 1}
        onClose={onClose}
        footer={footer}
        header={
          <WizardHeader
            title={t("Load profile")}
            titleId="load-profile-title"
            onClose={onClose}
            closeButtonAriaLabel={t("Close the dialog")}
          />
        }
      >
        <WizardStep name={t("Profile and instances")} id="targets" isDisabled={started}>
          <TargetsStep
            profiles={sorted}
            profileId={chosenId}
            onProfile={chooseProfile}
            checked={checked}
            onCheck={(id, on) =>
              setChecked((current) => {
                const nextSet = new Set(current);
                if (on) nextSet.add(id);
                else nextSet.delete(id);
                return nextSet;
              })
            }
            blockers={blockers}
          />
        </WizardStep>
        <WizardStep name={t("Review")} id="review" isDisabled={started}>
          {profile && (
            <ReviewStep
              profile={profile}
              editing={editing}
              onEditing={(on) => {
                setEditing(on);
                if (on && draft === undefined) setDraft(profile.content);
              }}
              draft={draft ?? profile.content}
              onDraft={setDraft}
              saveBack={profile === file ? undefined : saveBack}
              onSaveBack={setSaveBack}
            />
          )}
        </WizardStep>
        <WizardStep name={t("Mode")} id="mode" isDisabled={started}>
          <ModeStep mode={mode} onMode={setMode} summary={summary} />
        </WizardStep>
        <WizardStep name={t("Results")} id="results">
          {results && <ResultsStep results={results} onInstall={setInstallTargets} />}
        </WizardStep>
      </Wizard>
    </Modal>
  );
}
