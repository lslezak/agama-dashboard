import {
  Alert,
  Button,
  CodeBlock,
  CodeBlockCode,
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  DrawerActions,
  DrawerCloseButton,
  DrawerHead,
  DrawerPanelBody,
  DrawerPanelContent,
  Label,
  List,
  ListItem,
  Spinner,
  Stack,
  StackItem,
  Tab,
  Tabs,
  TabTitleText,
  Title,
  Tooltip,
} from "@patternfly/react-core";
import { Table, Tbody, Td, Th, Thead, Tr } from "@patternfly/react-table";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { instanceQueryKey } from "../../api/instanceManager";
import { pendingQuestions } from "../../model/status";
import { addressLabel } from "../../model/addresses";
import { formatBytes, nicTypeLabel, type HardwareSummary } from "../../model/hardware";
import {
  displayName,
  shownAddresses,
  type Instance,
  type InstanceAddress,
} from "../../model/instance";
import { useInstanceNames } from "./Discovery";
import { formatJson } from "../../model/profile";
import { SaveAsProfileDialog } from "../profiles/ProfileDialogs";
import { useConnection, useServices } from "../../services";
import { errorMessage } from "../../utils/errors";
import { t } from "../../utils/i18n";
import { openCertificatePage, whenBack } from "./ConnectionStatus";
import { connectionStateInfo } from "./connectionStates";
import { InstanceStatusBadge, STALE_STYLE } from "./InstanceStatusCell";
import { useInstanceView } from "./useInstanceData";

const DASH = "–";

function addressNotes(address: InstanceAddress, active: boolean): string[] {
  const notes: string[] = [];
  if (active) notes.push(t("active"));
  if (address.source === "system-info") notes.push(t("from the instance"));
  if (address.source === "discovery") notes.push(t("found by the discovery server"));
  if (address.stale) notes.push(t("no longer reported"));
  if (address.certTrusted === true) notes.push(t("certificate trusted"));
  if (address.certTrusted === false) notes.push(t("certificate not trusted"));
  if (address.lastOkAt) notes.push(t("last seen %s", new Date(address.lastOkAt).toLocaleString()));
  return notes;
}

/**
 * The shown addresses with their trust and last-seen state (§7.2.4): `.local` names only while the
 * discovery server announces them (§7.9.2).
 */
export function AddressList({ instance }: { instance: Instance }) {
  const names = useInstanceNames(instance.id);
  return (
    <List isPlain>
      {shownAddresses(instance, names).map((address) => {
        const active = address.url === instance.activeAddress;
        const label = addressLabel(address.url);
        return (
          <ListItem key={address.url}>
            {active ? <strong>{label}</strong> : label}
            <Content component="small"> ({addressNotes(address, active).join(", ")})</Content>
          </ListItem>
        );
      })}
    </List>
  );
}

/**
 * "Trust IP address X" (§7.2.4), with the reason "… to keep working if the name changes" as the
 * tooltip and accessible description. It opens the certificate page; back in the dashboard, the IP
 * is tested again and becomes the active address if it answers.
 */
export function IpHint({ instance }: { instance: Instance }) {
  const { manager } = useServices();
  const { ipHint } = useConnection(instance.id);
  if (!ipHint) return null;
  const address = addressLabel(ipHint);
  return (
    <Tooltip
      position="bottom"
      content={t("Trust IP address %s to keep working if the name changes", address)}
    >
      <Button
        variant="link"
        isInline
        size="sm"
        onClick={() => {
          openCertificatePage(ipHint);
          // Back from accepting the certificate: test the IP again and switch to it (§7.2.4).
          whenBack(() => void manager.recheckAddresses(instance.id));
        }}
      >
        {t("Trust IP address %s", address)}
      </Button>
    </Tooltip>
  );
}

function Overview({ instance }: { instance: Instance }) {
  const { state, finishAction } = useConnection(instance.id);
  const view = useInstanceView(instance);
  const info = connectionStateInfo(state, finishAction);
  const questions = view.questions ? pendingQuestions(view.questions).length : undefined;
  return (
    <DescriptionList isCompact>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Addresses")}</DescriptionListTerm>
        <DescriptionListDescription>
          <AddressList instance={instance} />
          <IpHint instance={instance} />
        </DescriptionListDescription>
      </DescriptionListGroup>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Connection")}</DescriptionListTerm>
        <DescriptionListDescription>
          <Label color={info.color} icon={info.icon}>
            {info.title}
          </Label>
        </DescriptionListDescription>
      </DescriptionListGroup>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Status")}</DescriptionListTerm>
        <DescriptionListDescription style={view.live ? undefined : STALE_STYLE}>
          {view.status ? <InstanceStatusBadge instance={instance} status={view.status} /> : DASH}
        </DescriptionListDescription>
      </DescriptionListGroup>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Issues")}</DescriptionListTerm>
        <DescriptionListDescription>
          {view.issues && view.issues.length > 0 ? (
            <List>
              {view.issues.map((issue, index) => (
                <ListItem key={index}>
                  {issue.description} <Content component="small">({issue.scope})</Content>
                </ListItem>
              ))}
            </List>
          ) : view.issues ? (
            t("None")
          ) : (
            DASH
          )}
        </DescriptionListDescription>
      </DescriptionListGroup>
      <DescriptionListGroup>
        <DescriptionListTerm>{t("Pending questions")}</DescriptionListTerm>
        <DescriptionListDescription>
          {questions === undefined ? DASH : questions === 0 ? t("None") : questions}
        </DescriptionListDescription>
      </DescriptionListGroup>
    </DescriptionList>
  );
}

function Hardware({ hardware, live }: { hardware: HardwareSummary | undefined; live: boolean }) {
  if (!hardware) return <Content component="p">{t("Not known yet: log in to read it.")}</Content>;
  return (
    <div style={live ? undefined : STALE_STYLE}>
      <DescriptionList isCompact>
        <DescriptionListGroup>
          <DescriptionListTerm>{t("Model")}</DescriptionListTerm>
          <DescriptionListDescription>{hardware.model ?? DASH}</DescriptionListDescription>
        </DescriptionListGroup>
        <DescriptionListGroup>
          <DescriptionListTerm>{t("CPU")}</DescriptionListTerm>
          <DescriptionListDescription>{hardware.cpu ?? DASH}</DescriptionListDescription>
        </DescriptionListGroup>
        <DescriptionListGroup>
          <DescriptionListTerm>{t("RAM")}</DescriptionListTerm>
          <DescriptionListDescription>
            {hardware.memoryBytes === undefined ? DASH : formatBytes(hardware.memoryBytes)}
          </DescriptionListDescription>
        </DescriptionListGroup>
      </DescriptionList>
      <Title headingLevel="h3" size="md" className="pf-v6-u-mt-md">
        {t("Disks")}
      </Title>
      {hardware.disks === undefined ? (
        <Content component="p">{t("Disks are detected after a product is selected")}</Content>
      ) : (
        <Table aria-label={t("Disks")} variant="compact">
          <Thead>
            <Tr>
              <Th>{t("Name")}</Th>
              <Th>{t("Size")}</Th>
              <Th>{t("Vendor / model")}</Th>
              <Th>{t("Bus")}</Th>
            </Tr>
          </Thead>
          <Tbody>
            {hardware.disks.map((disk) => (
              <Tr key={disk.name}>
                <Td dataLabel={t("Name")}>{disk.name}</Td>
                <Td dataLabel={t("Size")}>
                  {disk.sizeBytes === undefined ? DASH : formatBytes(disk.sizeBytes)}
                </Td>
                <Td dataLabel={t("Vendor / model")}>
                  {[disk.vendor, disk.model].filter(Boolean).join(" ") || DASH}
                </Td>
                <Td dataLabel={t("Bus")}>{disk.bus ?? DASH}</Td>
              </Tr>
            ))}
          </Tbody>
        </Table>
      )}
      <Title headingLevel="h3" size="md" className="pf-v6-u-mt-md">
        {t("Network interfaces")}
      </Title>
      <Table aria-label={t("Network interfaces")} variant="compact">
        <Thead>
          <Tr>
            <Th>{t("Name")}</Th>
            <Th>{t("Type")}</Th>
            <Th>{t("MAC")}</Th>
            <Th>{t("IP addresses")}</Th>
            <Th>{t("State")}</Th>
          </Tr>
        </Thead>
        <Tbody>
          {hardware.nics.map((nic) => (
            <Tr key={nic.name}>
              <Td dataLabel={t("Name")}>{nic.name}</Td>
              <Td dataLabel={t("Type")}>{nicTypeLabel(nic.type)}</Td>
              <Td dataLabel={t("MAC")}>{nic.mac ?? DASH}</Td>
              <Td dataLabel={t("IP addresses")}>
                {nic.addresses.length > 0 ? nic.addresses.join(", ") : DASH}
              </Td>
              <Td dataLabel={t("State")}>{nic.state ?? DASH}</Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    </div>
  );
}

/**
 * The Configuration tab (§8.2): the instance's `GET /api/config`, read-only, and "Save as
 * profile". It contains configured passwords as entered, which is configuration content (§9.2.1).
 */
function InstanceConfiguration({ instance }: { instance: Instance }) {
  const { manager } = useServices();
  // The configuration shown when "Save as profile" was clicked
  const [saving, setSaving] = useState<string>();
  const { state } = useConnection(instance.id);
  const connected = state === "connected";
  const config = useQuery({
    queryKey: instanceQueryKey(instance.id, "config"),
    queryFn: () => manager.fetchConfig(instance.id),
    enabled: connected,
    retry: false,
  });
  if (!connected) {
    return <Content component="p">{t("Log in to see the configuration.")}</Content>;
  }
  if (config.isPending) return <Spinner size="lg" aria-label={t("Loading…")} />;
  if (config.isError) {
    return (
      <Alert isInline variant="danger" title={t("Cannot load the configuration")}>
        {errorMessage(config.error)}
      </Alert>
    );
  }
  const json = formatJson(JSON.stringify(config.data));
  return (
    <Stack hasGutter>
      <StackItem>
        <Button variant="secondary" onClick={() => setSaving(json)}>
          {t("Save as profile…")}
        </Button>
        {saving !== undefined && (
          <SaveAsProfileDialog
            instance={instance}
            content={saving}
            onClose={() => setSaving(undefined)}
          />
        )}
      </StackItem>
      <StackItem>
        <CodeBlock aria-label={t("Configuration")}>
          <CodeBlockCode>{json}</CodeBlockCode>
        </CodeBlock>
      </StackItem>
    </Stack>
  );
}

/**
 * The details drawer (§8.2): Overview, Hardware and Configuration. The installation progress is in
 * the table's Status column.
 */
export function InstanceDetails({
  instance,
  onClose,
}: {
  instance: Instance;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<string | number>("overview");
  const view = useInstanceView(instance);
  return (
    <DrawerPanelContent widths={{ default: "width_50" }} isResizable minSize="24rem">
      <DrawerHead>
        <Title headingLevel="h2" size="xl">
          {displayName(instance)}
        </Title>
        <DrawerActions>
          <DrawerCloseButton onClick={onClose} aria-label={t("Close details")} />
        </DrawerActions>
      </DrawerHead>
      <DrawerPanelBody>
        <Tabs
          activeKey={tab}
          onSelect={(_event, key) => setTab(key)}
          aria-label={t("Instance details")}
        >
          <Tab eventKey="overview" title={<TabTitleText>{t("Overview")}</TabTitleText>}>
            <div className="pf-v6-u-pt-md">
              <Overview instance={instance} />
            </div>
          </Tab>
          <Tab eventKey="hardware" title={<TabTitleText>{t("Hardware")}</TabTitleText>}>
            <div className="pf-v6-u-pt-md">
              <Hardware hardware={view.hardware} live={view.live} />
            </div>
          </Tab>
          <Tab eventKey="configuration" title={<TabTitleText>{t("Configuration")}</TabTitleText>}>
            <div className="pf-v6-u-pt-md">
              {tab === "configuration" && <InstanceConfiguration instance={instance} />}
            </div>
          </Tab>
        </Tabs>
      </DrawerPanelBody>
    </DrawerPanelContent>
  );
}
