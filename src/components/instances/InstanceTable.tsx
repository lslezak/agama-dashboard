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
import EllipsisVIcon from "@patternfly/react-icons/dist/esm/icons/ellipsis-v-icon";
import FileCodeIcon from "@patternfly/react-icons/dist/esm/icons/file-code-icon";
import InfoCircleIcon from "@patternfly/react-icons/dist/esm/icons/info-circle-icon";
import MinusCircleIcon from "@patternfly/react-icons/dist/esm/icons/minus-circle-icon";
import PlayIcon from "@patternfly/react-icons/dist/esm/icons/play-icon";
import PlusCircleIcon from "@patternfly/react-icons/dist/esm/icons/plus-circle-icon";
import SignInAltIcon from "@patternfly/react-icons/dist/esm/icons/sign-in-alt-icon";
import { Fragment, useMemo, useState, type CSSProperties, type DragEvent } from "react";
import type { FinishAction, Status } from "../../api/types";
import { addressLabel } from "../../model/addresses";
import { formatBytes, formatDisks } from "../../model/hardware";
import {
  countStatuses,
  FINISH_ACTIONS,
  FINISH_LABEL,
  finishBlocker,
  installBlocker,
  statusSummaryText,
} from "../../model/installation";
import { displayName, matchesFilter, rowAddresses, type Instance } from "../../model/instance";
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
import { FinishDialog, finishInstances } from "./FinishDialog";
import { InstallDialog } from "./InstallDialog";
import { EditAddressDialog, RemoveDialog, RenameDialog } from "./InstanceDialogs";
import { AddressList, InstanceDetails, IpHint } from "./InstanceDetails";
import { InstanceStatusCell, STALE_STYLE, useDownloadLogs, useOpenUi } from "./InstanceStatusCell";
import { LoadProfileDialog } from "../profiles/LoadProfileDialog";
import { LoginDialog } from "./LoginDialog";
import { PROFILE_DRAG_TYPE, ProfilesQuickList } from "./ProfilesQuickList";
import {
  situationNow,
  useInstanceQuery,
  useInstanceSituations,
  useInstanceView,
} from "./useInstanceData";

type Dialog =
  | { kind: "rename"; instance: Instance }
  | { kind: "editAddress"; instance: Instance }
  | { kind: "remove"; targets: Instance[] }
  | { kind: "login"; targets: Instance[] }
  | { kind: "load"; targets: Instance[]; profileId?: string }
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

/**
 * Primary line: label or host name, opening the details; secondary line: the row addresses, the
 * active one in bold, with a tooltip listing all addresses and their state (§7.2.4).
 */
function InstanceName({ instance, onDetails }: { instance: Instance; onDetails: () => void }) {
  return (
    <>
      <Button variant="link" isInline onClick={onDetails}>
        {displayName(instance)}
      </Button>
      <Tooltip
        content={
          <div style={ON_TOOLTIP}>
            <AddressList instance={instance} />
          </div>
        }
      >
        <Content component="small" tabIndex={0} data-testid="instance-addresses">
          {rowAddresses(instance).map((address, index) => (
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
  /** A profile is being dragged (§7.8.5): rows that can take it are highlighted */
  isDragging: boolean;
  isDropTarget: boolean;
  onDropTarget: (on: boolean) => void;
  onDropProfile: (profileId: string) => void;
  onFinish: (targets: Instance[], action: FinishAction) => void;
}

const dropStyle = (active: boolean) => ({
  outline: `2px ${active ? "solid" : "dashed"} var(--pf-t--global--border--color--clicked)`,
  outlineOffset: "-2px",
});

function InstanceRow(props: RowProps) {
  const { instance, rowIndex, selected, onSelect, onDialog, onDetails, isDetailsOpen } = props;
  const { isDragging, isDropTarget, onDropTarget, onDropProfile, onFinish } = props;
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
    { title: t("Open UI"), onClick: () => openUi(instance.id) },
    session
      ? { title: t("Log out"), onClick: () => void manager.logout(instance.id) }
      : { title: t("Log in"), onClick: () => onDialog({ kind: "login", targets: [instance] }) },
    {
      title: t("Refresh"),
      isDisabled: state !== "connected",
      onClick: () => void manager.refresh(instance.id),
    },
    {
      title: t("Load profile…"),
      isAriaDisabled: blocker !== undefined,
      ...(blocker === undefined ? {} : { tooltipProps: { content: blocker } }),
      onClick: () => onDialog({ kind: "load", targets: [instance] }),
    },
    {
      title: t("Install…"),
      isAriaDisabled: cannotInstall !== undefined,
      ...(cannotInstall === undefined ? {} : { tooltipProps: { content: cannotInstall } }),
      onClick: () => onDialog({ kind: "install", targets: [instance] }),
    },
    ...(finishing
      ? FINISH_ACTIONS.map((action) => ({
          title: `${FINISH_LABEL[action]()}…`,
          onClick: () => onFinish([instance], action),
        }))
      : []),
    {
      title: t("Download logs"),
      isDisabled: state !== "connected",
      onClick: () => void downloadLogs(instance),
    },
    { title: t("Details"), onClick: onDetails },
    { title: t("Retry"), onClick: () => void manager.retry(instance.id) },
    { isSeparator: true },
    { title: t("Rename"), onClick: () => onDialog({ kind: "rename", instance }) },
    { title: t("Edit address"), onClick: () => onDialog({ kind: "editAddress", instance }) },
    { isSeparator: true },
    { title: t("Remove"), onClick: () => onDialog({ kind: "remove", targets: [instance] }) },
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
          if (!event.dataTransfer.types.includes(PROFILE_DRAG_TYPE)) return;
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
          if (profileId) onDropProfile(profileId);
        },
      })}
    >
      <Td select={{ rowIndex, onSelect: (_event, on) => onSelect(on), isSelected: selected }} />
      <Td dataLabel={t("Instance")}>
        <InstanceName instance={instance} onDetails={onDetails} />
      </Td>
      <Td dataLabel={t("Status")}>
        <InstanceStatusCell
          instance={instance}
          onEditAddress={(target) => onDialog({ kind: "editAddress", instance: target })}
          onLogin={(target) => onDialog({ kind: "login", targets: [target] })}
          onInstall={(target) => onDialog({ kind: "install", targets: [target] })}
          onFinish={(target, action) => onFinish([target], action)}
        />
      </Td>
      <Td dataLabel={t("Model")} style={hardwareStyle}>
        {hardware?.model ?? DASH}
      </Td>
      <Td dataLabel={t("CPU")} style={hardwareStyle} modifier="truncate">
        {hardware?.cpu ? <span title={hardware.cpu}>{hardware.cpu}</span> : DASH}
      </Td>
      <Td dataLabel={t("RAM")} style={hardwareStyle} modifier="nowrap">
        {hardware?.memoryBytes === undefined ? DASH : formatBytes(hardware.memoryBytes)}
      </Td>
      <Td dataLabel={t("Disks")} style={hardwareStyle}>
        {!hardware ? (
          DASH
        ) : hardware.disks === undefined ? (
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
        ) : (
          formatDisks(hardware.disks)
        )}
      </Td>
      <Td dataLabel={t("NICs")} style={hardwareStyle}>
        {hardware ? hardware.nics.length : DASH}
      </Td>
      <Td isActionCell>
        <ActionsColumn popperProps={{ position: "right" }} items={actions} />
      </Td>
    </Tr>
  );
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
  const [dropTargetId, setDropTargetId] = useState<string>();
  const [moreOpen, setMoreOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const shown = instances.filter((instance) => matchesFilter(instance, filter));
  const services = useServices();
  const confirmBulk = useSettings((state) => state.settings.confirmBulkActions);
  const situations = useInstanceSituations(instances);
  const summary = statusSummaryText(countStatuses(instances.map((i) => situations[i.id]?.status)));

  // Bulk actions apply to the selected rows that are shown; removed instances drop out.
  const selection = useMemo(
    () => instances.filter((i) => selected.has(i.id) && matchesFilter(i, filter)),
    [instances, selected, filter],
  );
  // Bulk login skips the selected instances that are connected or cannot be reached (§7.3.1).
  const loginTargets = selection.filter((i) => {
    const state = situations[i.id]?.state;
    return state === "needsLogin" || state === "loginFailed";
  });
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
              {t("Add instance")}
            </Button>
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              icon={<SignInAltIcon />}
              isDisabled={loginTargets.length === 0}
              onClick={() => setDialog({ kind: "login", targets: loginTargets })}
            >
              {t("Log in…")}
            </Button>
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              icon={<FileCodeIcon />}
              isDisabled={selection.length === 0}
              onClick={() => setDialog({ kind: "load", targets: selection })}
            >
              {t("Load profile…")}
            </Button>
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
            <Button
              variant="secondary"
              icon={<MinusCircleIcon />}
              isDisabled={selection.length === 0}
              onClick={() => setDialog({ kind: "remove", targets: selection })}
            >
              {t("Remove")}
            </Button>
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
                  <DropdownItem key={action} onClick={() => requestFinish(selection, action)}>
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
            <Th>{t("Model")}</Th>
            <Th>{t("CPU")}</Th>
            <Th>{t("RAM")}</Th>
            <Th>{t("Disks")}</Th>
            <Th>{t("NICs")}</Th>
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
              isDragging={dragging}
              isDropTarget={instance.id === dropTargetId}
              onDropTarget={(on) =>
                setDropTargetId((current) =>
                  on ? instance.id : current === instance.id ? undefined : current,
                )
              }
              onDropProfile={(profileId) => {
                setDragging(false);
                // Dropped onto a selected row: load into the whole selection (§7.8.5).
                const targets = selected.has(instance.id) ? selection : [instance];
                setDialog({ kind: "load", targets, profileId });
              }}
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
      <Sidebar isPanelRight hasGutter>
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
              onLoad={(profileId) => setDialog({ kind: "load", targets: selection, profileId })}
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
      {dialog?.kind === "login" && <LoginDialog targets={dialog.targets} onClose={closeDialog} />}
      {dialog?.kind === "install" && (
        <InstallDialog targets={dialog.targets} onClose={closeDialog} />
      )}
      {dialog?.kind === "finish" && (
        <FinishDialog targets={dialog.targets} action={dialog.action} onClose={closeDialog} />
      )}
      {dialog?.kind === "load" && (
        <LoadProfileDialog
          profileId={dialog.profileId}
          targetIds={dialog.targets.map((i) => i.id)}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "remove" && (
        <RemoveDialog
          targets={dialog.targets}
          onClose={(removed) => {
            if (removed) setSelected(new Set());
            closeDialog();
          }}
        />
      )}
    </>
  );
}
