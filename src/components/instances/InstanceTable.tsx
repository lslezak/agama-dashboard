import { Button, Content, Toolbar, ToolbarContent, ToolbarItem } from "@patternfly/react-core";
import { ActionsColumn, Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { Fragment, useMemo, useState } from "react";
import { addressLabel } from "../../model/addresses";
import { displayName, type Instance } from "../../model/instance";
import { useInstances, useServices } from "../../services";
import { t } from "../../utils/i18n";
import { ConnectionStatusCell } from "./ConnectionStatus";
import { EditAddressDialog, RemoveDialog, RenameDialog } from "./InstanceDialogs";

type Dialog =
  | { kind: "rename"; instance: Instance }
  | { kind: "editAddress"; instance: Instance }
  | { kind: "remove"; targets: Instance[] };

/** Primary line: label or host name; secondary line: all addresses, the active one in bold. */
function InstanceName({ instance }: { instance: Instance }) {
  return (
    <>
      <div>{displayName(instance)}</div>
      <Content component="small">
        {instance.addresses.map((address, index) => (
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
    </>
  );
}

/** The instance list (SPECIFICATION.md §8.2). Hardware and status columns follow in M2. */
export function InstanceTable({ onAdd }: { onAdd: () => void }) {
  const { scheduler } = useServices();
  const instances = useInstances((state) => state.instances);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>();

  // Selection of instances that no longer exist is dropped.
  const selection = useMemo(
    () => instances.filter((instance) => selected.has(instance.id)),
    [instances, selected],
  );
  const allSelected = instances.length > 0 && selection.length === instances.length;

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const closeDialog = () => setDialog(undefined);

  return (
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
              onClick={() => setDialog({ kind: "remove", targets: selection })}
            >
              {t("Remove")}
            </Button>
          </ToolbarItem>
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
            <Th screenReaderText={t("Actions")} />
          </Tr>
        </Thead>
        <Tbody>
          {instances.map((instance, rowIndex) => (
            <Tr key={instance.id} aria-label={displayName(instance)}>
              <Td
                select={{
                  rowIndex,
                  onSelect: (_event, on) => toggle(instance.id, on),
                  isSelected: selected.has(instance.id),
                }}
              />
              <Td dataLabel={t("Instance")}>
                <InstanceName instance={instance} />
              </Td>
              <Td dataLabel={t("Status")}>
                <ConnectionStatusCell
                  instance={instance}
                  onEditAddress={(target) => setDialog({ kind: "editAddress", instance: target })}
                />
              </Td>
              <Td isActionCell>
                <ActionsColumn
                  popperProps={{ position: "right" }}
                  items={[
                    { title: t("Retry"), onClick: () => void scheduler.probe(instance.id) },
                    { title: t("Rename"), onClick: () => setDialog({ kind: "rename", instance }) },
                    {
                      title: t("Edit address"),
                      onClick: () => setDialog({ kind: "editAddress", instance }),
                    },
                    { isSeparator: true },
                    {
                      title: t("Remove"),
                      onClick: () => setDialog({ kind: "remove", targets: [instance] }),
                    },
                  ]}
                />
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
      {dialog?.kind === "rename" && (
        <RenameDialog instance={dialog.instance} onClose={closeDialog} />
      )}
      {dialog?.kind === "editAddress" && (
        <EditAddressDialog instance={dialog.instance} onClose={closeDialog} />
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
