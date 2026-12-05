import {
  Button,
  Content,
  Drawer,
  DrawerContent,
  DrawerContentBody,
  Dropdown,
  DropdownItem,
  DropdownList,
  Icon,
  MenuToggle,
  SearchInput,
  Sidebar,
  SidebarContent,
  SidebarPanel,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
  Tooltip,
} from "@patternfly/react-core";
import {
  ActionsColumn,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  type IAction,
} from "@patternfly/react-table";
import TerminalIcon from "@patternfly/react-icons/dist/esm/icons/terminal-icon";
import DesktopIcon from "@patternfly/react-icons/dist/esm/icons/desktop-icon";
import DownloadIcon from "@patternfly/react-icons/dist/esm/icons/download-icon";
import EllipsisVIcon from "@patternfly/react-icons/dist/esm/icons/ellipsis-v-icon";
import FileCodeIcon from "@patternfly/react-icons/dist/esm/icons/file-code-icon";
import InfoCircleIcon from "@patternfly/react-icons/dist/esm/icons/info-circle-icon";
import LinkIcon from "@patternfly/react-icons/dist/esm/icons/link-icon";
import PencilAltIcon from "@patternfly/react-icons/dist/esm/icons/pencil-alt-icon";
import PlayIcon from "@patternfly/react-icons/dist/esm/icons/play-icon";
import PlugIcon from "@patternfly/react-icons/dist/esm/icons/plug-icon";
import PlusCircleIcon from "@patternfly/react-icons/dist/esm/icons/plus-circle-icon";
import SignInAltIcon from "@patternfly/react-icons/dist/esm/icons/sign-in-alt-icon";
import SignOutAltIcon from "@patternfly/react-icons/dist/esm/icons/sign-out-alt-icon";
import SyncAltIcon from "@patternfly/react-icons/dist/esm/icons/sync-alt-icon";
import TrashIcon from "@patternfly/react-icons/dist/esm/icons/trash-icon";
import UndoIcon from "@patternfly/react-icons/dist/esm/icons/undo-icon";
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from "react";
import type { FinishAction, LoadMode, Status } from "../../api/types";
import { addressLabel } from "../../model/addresses";
import { formatBytes, formatDisks, formatNics, type HardwareSummary } from "../../model/hardware";
import {
  countStatuses,
  FINISH_ACTIONS,
  FINISH_LABEL,
  finishBlocker,
  installBlocker,
  statusSummaryText,
} from "../../model/installation";
import { displayName, matchesFilter, rowAddresses, type Instance } from "../../model/instance";
import { DROPPED_FILE_ID, droppedFileProfile, type Profile } from "../../model/profile";
import { loadBlocker } from "../../model/status";
import {
  useConnection,
  useInstances,
  useProfiles,
  useServices,
  useSession,
  useSettings,
} from "../../services";
import { t } from "../../utils/i18n";
import {
  DISCOVERED_REMOVE_BLOCKER,
  ScanButton,
  useCurrentNames,
  useDiscoveredIds,
  useInstanceNames,
} from "./Discovery";
import { FinishDialog, finishInstances } from "./FinishDialog";
import { InstallDialog } from "./InstallDialog";
import {
  EditAddressDialog,
  RemoveDialog,
  RenameDialog,
  ResetConfigDialog,
} from "./InstanceDialogs";
import { AddressList, InstanceDetails, IpHint } from "./InstanceDetails";
import {
  FINISH_ICON,
  InstanceStatusCell,
  STALE_STYLE,
  useDownloadLogs,
  useOpenUi,
} from "./InstanceStatusCell";
import { LoadProfileDialog, loadInto } from "../profiles/LoadProfileDialog";
import { failureText } from "../profiles/ValidateOnInstanceDialog";
import { DropLoadMenu } from "./DropLoadMenu";
import { LoginDialog } from "./LoginDialog";
import { PROFILE_DRAG_TYPE, ProfilesQuickList } from "./ProfilesQuickList";
import "./InstanceTable.css";
import {
  situationNow,
  useInstanceQuery,
  useInstanceSituations,
  useInstanceView,
} from "./useInstanceData";

/** The terminal (§7.11), with xterm.js, is loaded when it is opened. */
const TerminalDialog = lazy(() => import("./TerminalDialog"));

type Dialog =
  | { kind: "rename"; instance: Instance }
  | { kind: "editAddress"; instance: Instance }
  | { kind: "remove"; targets: Instance[]; kept: number }
  | { kind: "resetConfig"; instance: Instance }
  | { kind: "terminal"; instance: Instance }
  | { kind: "login"; instance: Instance }
  | { kind: "load"; targets: Instance[]; profileId?: string; file?: Profile; edit?: boolean }
  /** A profile or a file dropped onto a row that is not selected, at the drop point (§7.8.5) */
  | { kind: "dropMenu"; instance: Instance; profile: Profile; x: number; y: number }
  | { kind: "install"; targets: Instance[] }
  | { kind: "finish"; targets: Instance[]; action: FinishAction };

const DASH = "–";

/**
 * The address notes are small, subtle text, made for the page background; on the tooltip's inverse
 * background they would be hardly readable, so they take the tooltip's text colour.
 */
const ON_TOOLTIP = {
  "--pf-v6-c-content--small--Color": "var(--pf-v6-c-tooltip__content--Color)",
} as CSSProperties;

/** Terms and values in two columns, in small type like the addresses under the name. */
const HARDWARE_LIST: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  columnGap: "var(--pf-t--global--spacer--sm)",
  margin: 0,
  fontSize: "var(--pf-t--global--font--size--body--sm)",
};
const HARDWARE_TERM: CSSProperties = { color: "var(--pf-t--global--text--color--subtle)" };
const HARDWARE_VALUE: CSSProperties = { margin: 0 };
/** CPU names are long: cut with an ellipsis (the full name on hover), but never below 8rem. */
const HARDWARE_CPU: CSSProperties = {
  ...HARDWARE_VALUE,
  minWidth: "8rem",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

/** The Hardware column (§7.5): model, CPU, memory, disks and network in one list. */
function HardwareSummaryList({ hardware }: { hardware: HardwareSummary }) {
  const disksPending = (
    <Tooltip content={t("Disks are detected after a product is selected")}>
      <span>
        <Icon status="info" isInline>
          <InfoCircleIcon aria-hidden />
        </Icon>
        <span className="pf-v6-screen-reader">
          {t("Disks are detected after a product is selected")}
        </span>
      </span>
    </Tooltip>
  );
  const items: [string, ReactNode, CSSProperties?][] = [
    [t("Model"), hardware.model ?? DASH],
    [t("CPU"), hardware.cpu ?? DASH, HARDWARE_CPU],
    [t("RAM"), hardware.memoryBytes === undefined ? DASH : formatBytes(hardware.memoryBytes)],
    [t("Disks"), hardware.disks === undefined ? disksPending : formatDisks(hardware.disks)],
    [t("Network"), formatNics(hardware.nics)],
  ];
  return (
    <dl style={HARDWARE_LIST}>
      {items.map(([term, value, style = HARDWARE_VALUE]) => (
        <Fragment key={term}>
          <dt style={HARDWARE_TERM}>{term}</dt>
          <dd style={style} title={style === HARDWARE_CPU ? hardware.cpu : undefined}>
            {value}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/**
 * Primary line: label or host name, opening the details, and a monitor icon opening the Agama UI
 * in a new tab (§7.6); secondary line: the row addresses, the active one in bold, with a tooltip
 * listing all addresses and their state (§7.2.4).
 */
function InstanceName({
  instance,
  onDetails,
  onOpenUi,
}: {
  instance: Instance;
  onDetails: () => void;
  onOpenUi: () => void;
}) {
  const name = displayName(instance);
  const names = useInstanceNames(instance.id);
  return (
    <>
      <Button variant="link" isInline onClick={onDetails}>
        {name}
      </Button>{" "}
      <Tooltip content={t("Open UI in a new tab")} aria="none">
        <Button
          variant="plain"
          hasNoPadding
          size="sm"
          icon={<DesktopIcon />}
          aria-label={t("Open UI of %s in a new tab", name)}
          onClick={onOpenUi}
        />
      </Tooltip>
      <Tooltip
        content={
          <div style={ON_TOOLTIP}>
            <AddressList instance={instance} />
          </div>
        }
      >
        <Content component="small" tabIndex={0} data-testid="instance-addresses">
          {rowAddresses(instance, names).map((address, index) => (
            <Fragment key={address.url}>
              {index > 0 && " · "}
              {address.url === instance.activeAddress ? (
                <strong>{addressLabel(address.url)}</strong>
              ) : (
                addressLabel(address.url)
              )}
            </Fragment>
          ))}
        </Content>
      </Tooltip>
      <div>
        <IpHint instance={instance} />
      </div>
    </>
  );
}

interface RowProps {
  instance: Instance;
  rowIndex: number;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onDialog: (dialog: Dialog) => void;
  onDetails: () => void;
  isDetailsOpen: boolean;
  /** A profile or a file is being dragged (§7.8.5): rows that can take it are highlighted */
  isDragging: boolean;
  isDropTarget: boolean;
  onDropTarget: (on: boolean) => void;
  /** At the drop point, in viewport coordinates */
  onDropProfile: (profileId: string, x: number, y: number) => void;
  /** Files dragged from the desktop, at the drop point */
  onDropFiles: (files: File[], x: number, y: number) => void;
  onFinish: (targets: Instance[], action: FinishAction) => void;
  /** Listed by the discovery server: it cannot be removed (§7.9.2) */
  isDiscovered: boolean;
}

/** What browsers put in `dataTransfer.types` for files dragged from the desktop */
const FILES_DRAG_TYPE = "Files";

const dropStyle = (active: boolean) => ({
  outline: `2px ${active ? "solid" : "dashed"} var(--pf-t--global--border--color--clicked)`,
  outlineOffset: "-2px",
});

function InstanceRow(props: RowProps) {
  const { instance, rowIndex, selected, onSelect, onDialog, onDetails, isDetailsOpen } = props;
  const { isDragging, isDropTarget, onDropTarget, onDropProfile, onDropFiles } = props;
  const { onFinish, isDiscovered } = props;
  const { manager } = useServices();
  const { state } = useConnection(instance.id);
  const session = useSession(instance.id);
  const view = useInstanceView(instance);
  const blocker = loadBlocker(state, useInstanceQuery<Status>(instance.id, "status"));
  // The handlers do not wait for `isDragging`: the first dragover may come before the re-render.
  const droppable = blocker === undefined;
  const live = state === "connected" ? view.status : undefined;
  const cannotInstall = installBlocker(state, live);
  const finishing = finishBlocker(state, live) === undefined;
  const openUi = useOpenUi();
  const downloadLogs = useDownloadLogs();
  const hardware = view.hardware;
  const hardwareStyle = view.live ? undefined : STALE_STYLE;

  const actions: IAction[] = [
    { title: t("Open UI"), icon: <DesktopIcon />, onClick: () => openUi(instance.id) },
    {
      // A shell as root on the instance, in a dialog (§7.11)
      title: t("Open terminal…"),
      icon: <TerminalIcon />,
      isDisabled: state !== "connected",
      onClick: () => onDialog({ kind: "terminal", instance }),
    },
    session
      ? {
          title: t("Log out"),
          icon: <SignOutAltIcon />,
          onClick: () => void manager.logout(instance.id),
        }
      : {
          title: t("Log in"),
          icon: <SignInAltIcon />,
          onClick: () => onDialog({ kind: "login", instance }),
        },
    {
      title: t("Refresh"),
      icon: <SyncAltIcon />,
      isDisabled: state !== "connected",
      onClick: () => void manager.refresh(instance.id),
    },
    {
      title: t("Load profile…"),
      icon: <FileCodeIcon />,
      isAriaDisabled: blocker !== undefined,
      ...(blocker === undefined ? {} : { tooltipProps: { content: blocker } }),
      onClick: () => onDialog({ kind: "load", targets: [instance] }),
    },
    {
      // The same guard as loading: it loads an empty profile (§7.8.6).
      title: t("Reset configuration…"),
      icon: <UndoIcon />,
      isAriaDisabled: blocker !== undefined,
      ...(blocker === undefined ? {} : { tooltipProps: { content: blocker } }),
      onClick: () => onDialog({ kind: "resetConfig", instance }),
    },
    {
      title: t("Install…"),
      icon: <PlayIcon />,
      isAriaDisabled: cannotInstall !== undefined,
      ...(cannotInstall === undefined ? {} : { tooltipProps: { content: cannotInstall } }),
      onClick: () => onDialog({ kind: "install", targets: [instance] }),
    },
    ...(finishing
      ? FINISH_ACTIONS.map((action) => ({
          title: `${FINISH_LABEL[action]()}…`,
          icon: FINISH_ICON[action],
          onClick: () => onFinish([instance], action),
        }))
      : []),
    {
      title: t("Download logs"),
      icon: <DownloadIcon />,
      isDisabled: state !== "connected",
      onClick: () => void downloadLogs(instance),
    },
    { title: t("Details"), icon: <InfoCircleIcon />, onClick: onDetails },
    { title: t("Retry"), icon: <PlugIcon />, onClick: () => void manager.retry(instance.id) },
    { isSeparator: true },
    {
      title: t("Rename"),
      icon: <PencilAltIcon />,
      onClick: () => onDialog({ kind: "rename", instance }),
    },
    {
      title: t("Edit address"),
      icon: <LinkIcon />,
      onClick: () => onDialog({ kind: "editAddress", instance }),
    },
    { isSeparator: true },
    {
      title: t("Remove"),
      icon: <TrashIcon />,
      isAriaDisabled: isDiscovered,
      ...(isDiscovered ? { tooltipProps: { content: DISCOVERED_REMOVE_BLOCKER() } } : {}),
      onClick: () => onDialog({ kind: "remove", targets: [instance], kept: 0 }),
    },
  ];

  return (
    <Tr
      aria-label={displayName(instance)}
      isRowSelected={isDetailsOpen}
      {...(droppable &&
        isDragging && {
          style: dropStyle(isDropTarget),
          "data-drop-target": isDropTarget ? "active" : "candidate",
        })}
      {...(droppable && {
        onDragOver: (event: DragEvent) => {
          const types = event.dataTransfer.types;
          if (!types.includes(PROFILE_DRAG_TYPE) && !types.includes(FILES_DRAG_TYPE)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          if (!isDropTarget) onDropTarget(true);
        },
        onDragLeave: (event: DragEvent) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            onDropTarget(false);
        },
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          onDropTarget(false);
          const profileId = event.dataTransfer.getData(PROFILE_DRAG_TYPE);
          const files = [...event.dataTransfer.files];
          if (profileId) onDropProfile(profileId, event.clientX, event.clientY);
          else if (files.length > 0) onDropFiles(files, event.clientX, event.clientY);
        },
      })}
    >
      <Td select={{ rowIndex, onSelect: (_event, on) => onSelect(on), isSelected: selected }} />
      <Td dataLabel={t("Instance")}>
        <InstanceName
          instance={instance}
          onDetails={onDetails}
          onOpenUi={() => openUi(instance.id)}
        />
      </Td>
      <Td dataLabel={t("Status")}>
        <InstanceStatusCell
          instance={instance}
          onEditAddress={(target) => onDialog({ kind: "editAddress", instance: target })}
          onLogin={(target) => onDialog({ kind: "login", instance: target })}
          onInstall={(target) => onDialog({ kind: "install", targets: [target] })}
          onFinish={(target, action) => onFinish([target], action)}
        />
      </Td>
      <Td dataLabel={t("Hardware")} style={hardwareStyle}>
        {hardware ? <HardwareSummaryList hardware={hardware} /> : DASH}
      </Td>
      <Td isActionCell>
        {/* Beside the toggle, moved up as far as needed: the menu is taller than the space below
            a row on a small screen. */}
        <ActionsColumn
          popperProps={{ placement: "left-start", preventOverflow: true }}
          items={actions}
        />
      </Td>
    </Tr>
  );
}

/** The Load dialog's profile: a stored one by its id, a dropped file as it is */
const source = (profile: Profile) =>
  profile.id === DROPPED_FILE_ID ? { file: profile } : { profileId: profile.id };

/**
 * Whether files are being dragged over the page from the desktop: the rows that can take one are
 * highlighted. Files dropped anywhere else are refused, so that the browser does not open them in
 * place of the dashboard.
 */
function useDraggingFiles(): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const hasFiles = (event: globalThis.DragEvent) =>
      event.dataTransfer?.types.includes(FILES_DRAG_TYPE) ?? false;
    // dragenter and dragleave come for every element on the way: counted, to know when the
    // files leave the window.
    let depth = 0;
    const enter = (event: globalThis.DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragging(true);
    };
    const leave = (event: globalThis.DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (event: globalThis.DragEvent) => {
      // A row that takes the files has accepted them already.
      if (!hasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    const drop = (event: globalThis.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
  return dragging;
}

/** The instance list (SPECIFICATION.md §8.2) with the details drawer. */
export function InstanceTable({ onAdd }: { onAdd: () => void }) {
  const instances = useInstances((state) => state.instances);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>();
  const [detailsId, setDetailsId] = useState<string>();
  const hasProfiles = useProfiles((state) => state.profiles.length > 0);
  const [showProfiles, setShowProfiles] = useState(true);
  const [dragging, setDragging] = useState(false);
  const draggingFiles = useDraggingFiles();
  const [dropTargetId, setDropTargetId] = useState<string>();
  const [moreOpen, setMoreOpen] = useState(false);
  const [filter, setFilter] = useState("");
  // Shown `.local` names: only the ones the discovery server announces now (§7.9.2).
  const names = useCurrentNames();
  const shown = instances.filter((instance) =>
    matchesFilter(instance, filter, names.get(instance.id)),
  );
  const services = useServices();
  const confirmBulk = useSettings((state) => state.settings.confirmBulkActions);
  const situations = useInstanceSituations(instances);
  const summary = statusSummaryText(countStatuses(instances.map((i) => situations[i.id]?.status)));

  // Bulk actions apply to the selected rows that are shown; removed instances drop out.
  const selection = useMemo(
    () => instances.filter((i) => selected.has(i.id) && matchesFilter(i, filter, names.get(i.id))),
    [instances, selected, filter, names],
  );
  // Instances the discovery server lists cannot be removed: they would be added again (§7.9.2).
  const discoveredIds = useDiscoveredIds();
  const removable = selection.filter((i) => !discoveredIds.has(i.id));
  const allSelected = shown.length > 0 && shown.every((instance) => selected.has(instance.id));
  const details = instances.find((i) => i.id === detailsId);

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const closeDialog = () => setDialog(undefined);

  /** Merge or Replace from the drop menu: loads at once, a toast reports the outcome (§7.8.5). */
  const quickLoad = (instance: Instance, profile: Profile, mode: LoadMode) => {
    const name = displayName(instance);
    const { manager, notifications } = services;
    void loadInto(manager, instance.id, profile.format, profile.content, mode).then((result) =>
      notifications.getState().notify(
        result.ok
          ? { variant: "success", title: t("Loaded %s into %s", profile.name, name) }
          : {
              variant: "danger",
              title: t("Loading %s into %s failed", profile.name, name),
              detail: failureText(result),
            },
      ),
    );
  };

  /**
   * A profile or a file dropped onto a row: onto a selected row, the Load dialog for the whole
   * selection; onto another row, the drop menu for that instance (§7.8.5).
   */
  const openDropped = (instance: Instance, profile: Profile, x: number, y: number) => {
    if (selected.has(instance.id))
      setDialog({ kind: "load", targets: selection, ...source(profile) });
    else setDialog({ kind: "dropMenu", instance, profile, x, y });
  };

  /** One JSON or Jsonnet file from the desktop, loaded without being stored (§7.8.5) */
  const dropFiles = (instance: Instance, files: File[], x: number, y: number) => {
    const notify = services.notifications.getState().notify;
    const [file, ...more] = files;
    if (!file || more.length > 0) {
      notify({ variant: "danger", title: t("Drop one file at a time") });
      return;
    }
    file.text().then(
      (content) => {
        const result = droppedFileProfile(file.name, content, new Date(file.lastModified));
        if (result.ok) openDropped(instance, result.profile, x, y);
        else
          notify({
            variant: "danger",
            title: t("Cannot load %s", file.name),
            detail: result.error,
          });
      },
      () => notify({ variant: "danger", title: t("Cannot read %s", file.name) }),
    );
  };

  /** Bulk finish actions skip the confirmation when "Confirm bulk actions" is off (§7.10). */
  const requestFinish = (targets: Instance[], action: FinishAction) => {
    if (targets.length > 1 && !confirmBulk) {
      const eligible = targets.filter((instance) => {
        const { state, status } = situationNow(services, instance);
        return finishBlocker(state, status) === undefined;
      });
      void finishInstances(
        services.manager,
        services.notifications.getState().notify,
        eligible,
        action,
      );
      return;
    }
    setDialog({ kind: "finish", targets, action });
  };

  const table = (
    <>
      <Toolbar>
        <ToolbarContent>
          <ToolbarItem>
            <Button icon={<PlusCircleIcon />} onClick={onAdd}>
              {t("Add")}
            </Button>
          </ToolbarItem>
          <ToolbarItem>
            <ScanButton />
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              icon={<PlayIcon />}
              isDisabled={selection.length === 0}
              onClick={() => setDialog({ kind: "install", targets: selection })}
            >
              {t("Install…")}
            </Button>
          </ToolbarItem>
          <ToolbarItem>
            {selection.length > 0 && removable.length === 0 ? (
              <Tooltip content={DISCOVERED_REMOVE_BLOCKER()}>
                <Button variant="secondary" icon={<TrashIcon />} isAriaDisabled>
                  {t("Remove")}
                </Button>
              </Tooltip>
            ) : (
              <Button
                variant="secondary"
                icon={<TrashIcon />}
                isDisabled={removable.length === 0}
                onClick={() =>
                  setDialog({
                    kind: "remove",
                    targets: removable,
                    kept: selection.length - removable.length,
                  })
                }
              >
                {t("Remove")}
              </Button>
            )}
          </ToolbarItem>
          <ToolbarItem>
            <Dropdown
              isOpen={moreOpen}
              onOpenChange={setMoreOpen}
              onSelect={() => setMoreOpen(false)}
              popperProps={{ position: "right" }}
              toggle={(ref) => (
                <MenuToggle
                  ref={ref}
                  variant="plain"
                  aria-label={t("More actions")}
                  isExpanded={moreOpen}
                  isDisabled={selection.length === 0}
                  onClick={() => setMoreOpen(!moreOpen)}
                  icon={<EllipsisVIcon />}
                />
              )}
            >
              <DropdownList>
                {FINISH_ACTIONS.map((action) => (
                  <DropdownItem
                    key={action}
                    icon={FINISH_ICON[action]}
                    onClick={() => requestFinish(selection, action)}
                  >
                    {FINISH_LABEL[action]()}…
                  </DropdownItem>
                ))}
              </DropdownList>
            </Dropdown>
          </ToolbarItem>
          <ToolbarItem>
            <SearchInput
              aria-label={t("Filter instances")}
              placeholder={t("Filter by name or address")}
              value={filter}
              onChange={(_event, value) => setFilter(value)}
              onClear={() => setFilter("")}
            />
          </ToolbarItem>
          {filter.trim() !== "" && (
            <ToolbarItem alignSelf="center">
              <Content component="small" role="status" aria-label={t("Filter results")}>
                {t("Displaying %s of %s instances", shown.length, instances.length)}
              </Content>
            </ToolbarItem>
          )}
          {summary && (
            <ToolbarItem align={{ default: "alignEnd" }}>
              <Content component="small" role="status" aria-label={t("Summary")}>
                {summary}
              </Content>
            </ToolbarItem>
          )}
          {hasProfiles && (
            <ToolbarItem {...(summary ? {} : { align: { default: "alignEnd" as const } })}>
              <Button
                variant="link"
                aria-pressed={showProfiles}
                onClick={() => setShowProfiles(!showProfiles)}
              >
                {showProfiles ? t("Hide profiles") : t("Show profiles")}
              </Button>
            </ToolbarItem>
          )}
        </ToolbarContent>
      </Toolbar>
      <Table aria-label={t("Instances")} variant="compact">
        <Thead>
          <Tr>
            <Th
              select={{
                onSelect: (_event, on) =>
                  setSelected((current) => {
                    // "Select all" applies to the rows shown by the filter.
                    const next = new Set(current);
                    for (const instance of shown) {
                      if (on) next.add(instance.id);
                      else next.delete(instance.id);
                    }
                    return next;
                  }),
                isSelected: allSelected,
              }}
              aria-label={t("Select all")}
            />
            <Th>{t("Instance")}</Th>
            <Th>{t("Status")}</Th>
            <Th>{t("Hardware")}</Th>
            <Th screenReaderText={t("Actions")} />
          </Tr>
        </Thead>
        <Tbody>
          {shown.map((instance, rowIndex) => (
            <InstanceRow
              key={instance.id}
              instance={instance}
              rowIndex={rowIndex}
              selected={selected.has(instance.id)}
              onSelect={(on) => toggle(instance.id, on)}
              onDialog={setDialog}
              onDetails={() => setDetailsId(instance.id)}
              isDetailsOpen={instance.id === detailsId}
              isDiscovered={discoveredIds.has(instance.id)}
              isDragging={dragging || draggingFiles}
              isDropTarget={instance.id === dropTargetId}
              onDropTarget={(on) =>
                setDropTargetId((current) =>
                  on ? instance.id : current === instance.id ? undefined : current,
                )
              }
              onDropProfile={(profileId, x, y) => {
                setDragging(false);
                const profile = services.profiles
                  .getState()
                  .profiles.find((p) => p.id === profileId);
                if (profile) openDropped(instance, profile, x, y);
                else setDialog({ kind: "load", targets: [instance], profileId });
              }}
              onDropFiles={(files, x, y) => dropFiles(instance, files, x, y)}
              onFinish={requestFinish}
            />
          ))}
        </Tbody>
      </Table>
      {shown.length === 0 && (
        <Content component="p" className="pf-v6-u-p-md">
          {t("No instance matches “%s”.", filter.trim())}
        </Content>
      )}
    </>
  );

  return (
    <>
      <Sidebar isPanelRight hasGutter className="instances-sidebar">
        <SidebarContent>
          <Drawer isExpanded={details !== undefined} isInline>
            <DrawerContent
              panelContent={
                details && (
                  <InstanceDetails instance={details} onClose={() => setDetailsId(undefined)} />
                )
              }
            >
              <DrawerContentBody>{table}</DrawerContentBody>
            </DrawerContent>
          </Drawer>
        </SidebarContent>
        {hasProfiles && showProfiles && (
          <SidebarPanel variant="sticky" width={{ default: "width_25" }}>
            <ProfilesQuickList
              onDragChange={(on) => {
                setDragging(on);
                if (!on) setDropTargetId(undefined);
              }}
            />
          </SidebarPanel>
        )}
      </Sidebar>
      {dialog?.kind === "rename" && (
        <RenameDialog instance={dialog.instance} onClose={closeDialog} />
      )}
      {dialog?.kind === "editAddress" && (
        <EditAddressDialog instance={dialog.instance} onClose={closeDialog} />
      )}
      {dialog?.kind === "login" && <LoginDialog instance={dialog.instance} onClose={closeDialog} />}
      {dialog?.kind === "install" && (
        <InstallDialog targets={dialog.targets} onClose={closeDialog} />
      )}
      {dialog?.kind === "finish" && (
        <FinishDialog targets={dialog.targets} action={dialog.action} onClose={closeDialog} />
      )}
      {dialog?.kind === "load" && (
        <LoadProfileDialog
          profileId={dialog.profileId}
          file={dialog.file}
          targetIds={dialog.targets.map((i) => i.id)}
          edit={dialog.edit}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "dropMenu" && (
        <DropLoadMenu
          profile={dialog.profile}
          instanceName={displayName(dialog.instance)}
          x={dialog.x}
          y={dialog.y}
          onChoose={(choice) => {
            const { instance, profile } = dialog;
            if (choice === "edit") {
              setDialog({ kind: "load", targets: [instance], ...source(profile), edit: true });
            } else {
              closeDialog();
              quickLoad(instance, profile, choice);
            }
          }}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "terminal" && (
        <Suspense fallback={null}>
          <TerminalDialog instance={dialog.instance} onClose={closeDialog} />
        </Suspense>
      )}
      {dialog?.kind === "resetConfig" && (
        <ResetConfigDialog instance={dialog.instance} onClose={closeDialog} />
      )}
      {dialog?.kind === "remove" && (
        <RemoveDialog
          targets={dialog.targets}
          kept={dialog.kept}
          onClose={(removed) => {
            if (removed) setSelected(new Set());
            closeDialog();
          }}
        />
      )}
    </>
  );
}
