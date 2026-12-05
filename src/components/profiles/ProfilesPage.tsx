import {
  Button,
  Content,
  EmptyState,
  EmptyStateActions,
  EmptyStateBody,
  EmptyStateFooter,
  PageSection,
  SearchInput,
  Title,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
} from "@patternfly/react-core";
import CloneIcon from "@patternfly/react-icons/dist/esm/icons/clone-icon";
import FileCodeIcon from "@patternfly/react-icons/dist/esm/icons/file-code-icon";
import FileExportIcon from "@patternfly/react-icons/dist/esm/icons/file-export-icon";
import FileImportIcon from "@patternfly/react-icons/dist/esm/icons/file-import-icon";
import PencilAltIcon from "@patternfly/react-icons/dist/esm/icons/pencil-alt-icon";
import PlusCircleIcon from "@patternfly/react-icons/dist/esm/icons/plus-circle-icon";
import TrashIcon from "@patternfly/react-icons/dist/esm/icons/trash-icon";
import UploadIcon from "@patternfly/react-icons/dist/esm/icons/upload-icon";
import {
  ActionsColumn,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  type ThProps,
} from "@patternfly/react-table";
import { useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { formatBytes } from "../../model/hardware";
import {
  BUNDLE_FILE_NAME,
  createBundle,
  exportFileName,
  profileSize,
  type Profile,
} from "../../model/profile";
import { useProfiles, useServices } from "../../services";
import { downloadJson, downloadText } from "../../utils/download";
import { t } from "../../utils/i18n";
import {
  DeleteProfilesDialog,
  FORMAT_LABEL,
  ImportConflictsDialog,
  NewProfileDialog,
} from "./ProfileDialogs";
import { LoadProfileDialog } from "./LoadProfileDialog";
import { useProfileFiles } from "./useProfileFiles";
import { useStorageSpace } from "./useStorageSpace";

/** The sortable columns, in table order; the index is the column's (after the checkbox). */
const SORT_KEYS = ["name", "format", "size", "description", "updatedAt"] as const;
type SortKey = (typeof SORT_KEYS)[number];

const byName = (a: Profile, b: Profile) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** Compares two profiles by a column; the size in bytes, not the formatted text (§7.8.1). */
function compareBy(key: SortKey, a: Profile, b: Profile): number {
  switch (key) {
    case "name":
      return byName(a, b);
    case "format":
      return FORMAT_LABEL[a.format].localeCompare(FORMAT_LABEL[b.format]);
    case "size":
      return profileSize(a.content) - profileSize(b.content);
    case "description":
      return (a.description ?? "").localeCompare(b.description ?? "", undefined, {
        sensitivity: "base",
      });
    case "updatedAt":
      return a.updatedAt.localeCompare(b.updatedAt);
  }
}

/** Downloads one profile's raw content with the matching extension (§7.8.2). */
export function exportProfile(profile: Profile): void {
  downloadText(
    exportFileName(profile),
    profile.content,
    profile.format === "json" ? "application/json" : "text/plain",
  );
}

/** A hidden file input opened by a button */
function FilePicker({
  label,
  accept,
  multiple = false,
  onFiles,
  variant = "secondary",
  icon = <UploadIcon />,
}: {
  label: string;
  icon?: ReactNode;
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  variant?: "secondary" | "primary";
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button variant={variant} icon={icon} onClick={() => input.current?.click()}>
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        aria-label={label}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
    </>
  );
}

/** The profile library (SPECIFICATION.md §7.8.1, §8.3). */
export function ProfilesPage() {
  const navigate = useNavigate();
  const profiles = useProfiles((state) => state.profiles);
  const { profiles: store } = useServices();
  const files = useProfileFiles();
  const space = useStorageSpace(profiles);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; direction: "asc" | "desc" }>({
    key: "name",
    direction: "asc",
  });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Profile[]>();
  const [dragging, setDragging] = useState(false);
  const [loadingId, setLoadingId] = useState<string>();

  const shown = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const list = profiles.filter((p) => p.name.toLocaleLowerCase().includes(query));
    const factor = sort.direction === "asc" ? 1 : -1;
    // Equal values keep the name order.
    return list.sort((a, b) => factor * compareBy(sort.key, a, b) || byName(a, b));
  }, [profiles, search, sort]);
  const selection = profiles.filter((p) => selected.has(p.id));
  const allShownSelected = shown.length > 0 && shown.every((p) => selected.has(p.id));

  const sortBy = (key: SortKey): NonNullable<ThProps["sort"]> => ({
    sortBy: { index: SORT_KEYS.indexOf(sort.key) + 1, direction: sort.direction },
    onSort: (_event, _index, direction) => setSort({ key, direction }),
    columnIndex: SORT_KEYS.indexOf(key) + 1,
  });

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  // Files dropped anywhere on the page are uploaded (§7.8.2).
  const dropHandlers = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (event.currentTarget === event.target) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      if (event.dataTransfer.files.length === 0) return;
      event.preventDefault();
      setDragging(false);
      void files.uploadFiles([...event.dataTransfer.files]);
    },
  };

  const upload = (
    <FilePicker
      label={t("Upload")}
      accept=".json,.jsonnet,.libsonnet,application/json"
      multiple
      onFiles={(list) => void files.uploadFiles(list)}
    />
  );

  return (
    <div
      {...dropHandlers}
      data-testid="profiles-drop-zone"
      style={
        dragging ? { outline: "2px dashed var(--pf-t--global--border--color--clicked)" } : undefined
      }
    >
      <PageSection>
        <Title headingLevel="h1">{t("Installation profiles")}</Title>
        <Content component="p">
          {t(
            "Auto-installation profiles (JSON or Jsonnet), stored in this browser. Drop files here to upload them.",
          )}
        </Content>
      </PageSection>
      <PageSection>
        {profiles.length === 0 ? (
          <EmptyState titleText={t("No profiles yet")} headingLevel="h2">
            <EmptyStateBody>
              {t("Create a profile, upload JSON or Jsonnet files, or import a profile bundle.")}
            </EmptyStateBody>
            <EmptyStateFooter>
              <EmptyStateActions>
                <Button icon={<PlusCircleIcon />} onClick={() => setCreating(true)}>
                  {t("New profile")}
                </Button>
                {upload}
                <FilePicker
                  label={t("Import bundle")}
                  icon={<FileImportIcon />}
                  accept=".json,application/json"
                  onFiles={([file]) => file && void files.importFile(file)}
                />
              </EmptyStateActions>
            </EmptyStateFooter>
          </EmptyState>
        ) : (
          <>
            <Toolbar>
              <ToolbarContent>
                <ToolbarItem>
                  <Button icon={<PlusCircleIcon />} onClick={() => setCreating(true)}>
                    {t("New profile")}
                  </Button>
                </ToolbarItem>
                <ToolbarItem>{upload}</ToolbarItem>
                <ToolbarItem>
                  <FilePicker
                    label={t("Import bundle")}
                    icon={<FileImportIcon />}
                    accept=".json,application/json"
                    onFiles={([file]) => file && void files.importFile(file)}
                  />
                </ToolbarItem>
                <ToolbarItem>
                  <Button
                    variant="secondary"
                    icon={<FileExportIcon />}
                    onClick={() =>
                      downloadJson(
                        BUNDLE_FILE_NAME,
                        createBundle(selection.length > 0 ? selection : profiles),
                      )
                    }
                  >
                    {selection.length > 0 ? t("Export selected") : t("Export all")}
                  </Button>
                </ToolbarItem>
                <ToolbarItem>
                  <Button
                    variant="secondary"
                    icon={<TrashIcon />}
                    isDisabled={selection.length === 0}
                    onClick={() => setDeleting(selection)}
                  >
                    {t("Delete")}
                  </Button>
                </ToolbarItem>
                <ToolbarItem>
                  <SearchInput
                    aria-label={t("Search by name")}
                    placeholder={t("Search by name")}
                    value={search}
                    onChange={(_event, value) => setSearch(value)}
                    onClear={() => setSearch("")}
                  />
                </ToolbarItem>
                {search.trim() !== "" && (
                  <ToolbarItem alignSelf="center">
                    <Content component="small" role="status" aria-label={t("Filter results")}>
                      {t("Displaying %s of %s profiles", shown.length, profiles.length)}
                    </Content>
                  </ToolbarItem>
                )}
                <ToolbarItem align={{ default: "alignEnd" }} alignSelf="center">
                  <Content component="small" data-testid="profiles-storage">
                    {space.quota
                      ? t(
                          "Used %s (%s%), free %s",
                          formatBytes(space.used),
                          space.quota.usedPercent,
                          formatBytes(space.quota.free),
                        )
                      : t("Used %s", formatBytes(space.used))}
                  </Content>
                </ToolbarItem>
              </ToolbarContent>
            </Toolbar>
            <Table aria-label={t("Profiles")} variant="compact">
              <Thead>
                <Tr>
                  <Th
                    select={{
                      onSelect: (_event, on) =>
                        setSelected(on ? new Set(shown.map((p) => p.id)) : new Set()),
                      isSelected: allShownSelected,
                    }}
                    aria-label={t("Select all")}
                  />
                  <Th sort={sortBy("name")}>{t("Name")}</Th>
                  <Th sort={sortBy("format")}>{t("Format")}</Th>
                  <Th sort={sortBy("size")}>{t("Size")}</Th>
                  <Th sort={sortBy("description")} modifier="nowrap">
                    {t("Description")}
                  </Th>
                  <Th sort={sortBy("updatedAt")}>{t("Last modified")}</Th>
                  <Th screenReaderText={t("Actions")} />
                </Tr>
              </Thead>
              <Tbody>
                {shown.map((profile, rowIndex) => (
                  <Tr key={profile.id}>
                    <Td
                      select={{
                        rowIndex,
                        onSelect: (_event, on) => toggle(profile.id, on),
                        isSelected: selected.has(profile.id),
                      }}
                    />
                    <Td dataLabel={t("Name")}>
                      <Link to={`/profiles/${profile.id}`}>{profile.name}</Link>
                    </Td>
                    <Td dataLabel={t("Format")}>{FORMAT_LABEL[profile.format]}</Td>
                    <Td dataLabel={t("Size")} modifier="nowrap">
                      {formatBytes(profileSize(profile.content))}
                    </Td>
                    <Td dataLabel={t("Description")} modifier="truncate">
                      {profile.description ?? ""}
                    </Td>
                    <Td dataLabel={t("Last modified")} modifier="nowrap">
                      {new Date(profile.updatedAt).toLocaleString()}
                    </Td>
                    <Td isActionCell>
                      <ActionsColumn
                        popperProps={{ position: "right" }}
                        items={[
                          {
                            title: t("Edit"),
                            icon: <PencilAltIcon />,
                            onClick: () => void navigate(`/profiles/${profile.id}`),
                          },
                          {
                            title: t("Load into…"),
                            icon: <FileCodeIcon />,
                            onClick: () => setLoadingId(profile.id),
                          },
                          {
                            title: t("Duplicate"),
                            icon: <CloneIcon />,
                            onClick: () => store.getState().duplicate(profile.id),
                          },
                          {
                            title: t("Export"),
                            icon: <FileExportIcon />,
                            onClick: () => exportProfile(profile),
                          },
                          { isSeparator: true },
                          {
                            title: t("Delete"),
                            icon: <TrashIcon />,
                            onClick: () => setDeleting([profile]),
                          },
                        ]}
                      />
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
            {shown.length === 0 && (
              <Content component="p" className="pf-v6-u-p-md">
                {t("No profile matches “%s”.", search)}
              </Content>
            )}
          </>
        )}
      </PageSection>
      {creating && <NewProfileDialog onClose={() => setCreating(false)} />}
      {loadingId && (
        <LoadProfileDialog profileId={loadingId} onClose={() => setLoadingId(undefined)} />
      )}
      {deleting && (
        <DeleteProfilesDialog
          targets={deleting}
          onClose={(deleted) => {
            if (deleted) setSelected(new Set());
            setDeleting(undefined);
          }}
        />
      )}
      {files.pendingImport && (
        <ImportConflictsDialog
          fileName={files.pendingImport.fileName}
          conflicts={files.pendingImport.conflicts}
          total={files.pendingImport.profiles.length}
          onClose={files.resolveImport}
        />
      )}
    </div>
  );
}
