import {
  Button,
  Content,
  Drawer,
  DrawerContent,
  DrawerContentBody,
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
import { Fragment, useMemo, useState, type DragEvent } from "react";
import type { Status } from "../../api/types";
import { addressLabel } from "../../model/addresses";
import { formatBytes, formatDisks } from "../../model/hardware";
import { displayName, rowAddresses, type Instance } from "../../model/instance";
import { loadBlocker } from "../../model/status";
import { useConnection, useInstances, useProfiles, useServices, useSession } from "../../services";
import { t } from "../../utils/i18n";
import { EditAddressDialog, RemoveDialog, RenameDialog } from "./InstanceDialogs";
import { AddressList, InstanceDetails, IpHint } from "./InstanceDetails";
import { InstanceStatusCell, STALE_STYLE, useOpenUi } from "./InstanceStatusCell";
import { LoadProfileDialog } from "../profiles/LoadProfileDialog";
import { LoginDialog } from "./LoginDialog";
import { PROFILE_DRAG_TYPE, ProfilesQuickList } from "./ProfilesQuickList";
import { useInstanceQuery, useInstanceView } from "./useInstanceData";

type Dialog =
  | { kind: "rename"; instance: Instance }
  | { kind: "editAddress"; instance: Instance }
  | { kind: "remove"; targets: Instance[] }
  | { kind: "login"; targets: Instance[] }
  | { kind: "load"; targets: Instance[]; profileId?: string };

const DASH = "–";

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
      <Tooltip content={<AddressList instance={instance} />}>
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
}

const dropStyle = (active: boolean) => ({
  outline: `2px ${active ? "solid" : "dashed"} var(--pf-t--global--border--color--clicked)`,
  outlineOffset: "-2px",
});

function InstanceRow(props: RowProps) {
  const { instance, rowIndex, selected, onSelect, onDialog, onDetails, isDetailsOpen } = props;
  const { isDragging, isDropTarget, onDropTarget, onDropProfile } = props;
  const { scheduler, manager } = useServices();
  const { state } = useConnection(instance.id);
  const session = useSession(instance.id);
  const view = useInstanceView(instance);
  const blocker = loadBlocker(state, useInstanceQuery<Status>(instance.id, "status"));
  // The handlers do not wait for `isDragging`: the first dragover may come before the re-render.
  const droppable = blocker === undefined;
  const openUi = useOpenUi();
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
    { title: t("Details"), onClick: onDetails },
    { title: t("Retry"), onClick: () => void scheduler.probe(instance.id) },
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
              {DASH}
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

  // Selection of instances that no longer exist is dropped.
  const selection = useMemo(
    () => instances.filter((instance) => selected.has(instance.id)),
    [instances, selected],
  );
  const allSelected = instances.length > 0 && selection.length === instances.length;
  const details = instances.find((i) => i.id === detailsId);

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const closeDialog = () => setDialog(undefined);

  const table = (
    <>
      <Toolbar>
        <ToolbarContent>
          <ToolbarItem>
            <Button onClick={onAdd}>{t("Add instance")}</Button>
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              isDisabled={selection.length === 0}
              onClick={() => setDialog({ kind: "login", targets: selection })}
            >
              {t("Log in…")}
            </Button>
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              isDisabled={selection.length === 0}
              onClick={() => setDialog({ kind: "load", targets: selection })}
            >
              {t("Load profile…")}
            </Button>
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="secondary"
              isDisabled={selection.length === 0}
              onClick={() => setDialog({ kind: "remove", targets: selection })}
            >
              {t("Remove")}
            </Button>
          </ToolbarItem>
          {hasProfiles && (
            <ToolbarItem align={{ default: "alignEnd" }}>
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
                  setSelected(on ? new Set(instances.map((i) => i.id)) : new Set()),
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
          {instances.map((instance, rowIndex) => (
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
            />
          ))}
        </Tbody>
      </Table>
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
