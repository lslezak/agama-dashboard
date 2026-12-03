import {
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Content,
  Label,
  List,
  ListItem,
} from "@patternfly/react-core";
import GripVerticalIcon from "@patternfly/react-icons/dist/esm/icons/grip-vertical-icon";
import { useProfiles } from "../../services";
import { t } from "../../utils/i18n";
import { FORMAT_LABEL } from "../profiles/ProfileDialogs";

/** The drag data type of a profile dragged onto an instance row (SPECIFICATION.md §7.8.5). */
export const PROFILE_DRAG_TYPE = "application/x-agama-dashboard-profile";

/**
 * The "Profiles" quick list next to the instance table (§8.2). A profile is loaded by dragging it
 * onto an instance row, or with its "Load…" button (the keyboard alternative).
 */
export function ProfilesQuickList({
  onDragChange,
  onLoad,
}: {
  onDragChange: (dragging: boolean) => void;
  onLoad: (profileId: string) => void;
}) {
  const profiles = useProfiles((state) => state.profiles);
  const sorted = [...profiles].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Card isCompact isPlain>
      <CardHeader>
        <CardTitle component="h2">{t("Profiles")}</CardTitle>
      </CardHeader>
      <CardBody>
        <Content component="small">
          {t("Drag a profile onto an instance (or onto the selected ones) to load it.")}
        </Content>
        <List isPlain aria-label={t("Profiles to load")} className="pf-v6-u-mt-sm">
          {sorted.map((profile) => (
            <ListItem key={profile.id} aria-label={profile.name}>
              <div
                draggable
                data-testid="draggable-profile"
                style={{ cursor: "grab" }}
                onDragStart={(event) => {
                  event.dataTransfer.setData(PROFILE_DRAG_TYPE, profile.id);
                  event.dataTransfer.effectAllowed = "copy";
                  onDragChange(true);
                }}
                onDragEnd={() => onDragChange(false)}
              >
                <GripVerticalIcon aria-hidden /> {profile.name}{" "}
                <Label isCompact>{FORMAT_LABEL[profile.format]}</Label>{" "}
                <Button
                  variant="link"
                  isInline
                  aria-label={t("Load %s…", profile.name)}
                  onClick={() => onLoad(profile.id)}
                >
                  {t("Load…")}
                </Button>
              </div>
            </ListItem>
          ))}
        </List>
      </CardBody>
    </Card>
  );
}
