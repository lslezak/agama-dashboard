import { Label, List, ListItem } from "@patternfly/react-core";
import { t } from "../../../utils/i18n";
import type { EditorMarker } from "./ProfileCodeEditor";

const COLOR = { error: "red", warning: "orange", info: "blue" } as const;

/** The editor's inline markers list (SPECIFICATION.md §7.8.3), at most 50 entries. */
export function MarkerList({ markers }: { markers: EditorMarker[] }) {
  if (markers.length === 0) return null;
  return (
    <List isPlain aria-label={t("Problems")} className="pf-v6-u-mt-sm">
      {markers.slice(0, 50).map((marker, index) => (
        <ListItem key={index}>
          <Label color={COLOR[marker.severity]} isCompact>
            {t("Line %s", marker.line)}
          </Label>{" "}
          {marker.message}
        </ListItem>
      ))}
    </List>
  );
}
