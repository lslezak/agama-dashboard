import {
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Content,
  Label,
  List,
  ListItem,
  Tooltip,
} from "@patternfly/react-core";
import GripVerticalIcon from "@patternfly/react-icons/dist/esm/icons/grip-vertical-icon";
import { useRef, useState } from "react";
import type { Profile } from "../../model/profile";
import { useProfiles } from "../../services";
import { t } from "../../utils/i18n";
import { FORMAT_LABEL } from "../profiles/ProfileDialogs";

/** The drag data type of a profile dragged onto an instance row (SPECIFICATION.md §7.8.5). */
export const PROFILE_DRAG_TYPE = "application/x-agama-dashboard-profile";

/** A draggable profile; its description, if any, is shown on hover. */
function QuickListEntry({
  profile,
  onDragChange,
}: {
  profile: Profile;
  onDragChange: (dragging: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // A tooltip does not see the mouse leave while dragging: a new one replaces it, hidden.
  const [tooltipKey, setTooltipKey] = useState(0);
  return (
    <>
      {profile.description && (
        <Tooltip key={tooltipKey} triggerRef={ref} content={profile.description} position="left" />
      )}
      <div
        ref={ref}
        draggable
        data-testid="draggable-profile"
        style={{ cursor: "grab" }}
        onDragStart={(event) => {
          event.dataTransfer.setData(PROFILE_DRAG_TYPE, profile.id);
          event.dataTransfer.effectAllowed = "copy";
          setTooltipKey((key) => key + 1);
          onDragChange(true);
        }}
        onDragEnd={() => onDragChange(false)}
      >
        <GripVerticalIcon aria-hidden /> {profile.name}{" "}
        <Label isCompact>{FORMAT_LABEL[profile.format]}</Label>
      </div>
    </>
  );
}

/**
 * The "Profiles" quick list next to the instance table (§8.2). Hovering a profile shows its
 * description. A profile is loaded by dragging it onto an instance row; without a mouse, "Load profile…" in the toolbar or the row menu does it.
 */
export function ProfilesQuickList({ onDragChange }: { onDragChange: (dragging: boolean) => void }) {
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
              <QuickListEntry profile={profile} onDragChange={onDragChange} />
            </ListItem>
          ))}
        </List>
      </CardBody>
    </Card>
  );
}
