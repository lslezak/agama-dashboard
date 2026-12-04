import {
  Divider,
  Dropdown,
  DropdownGroup,
  DropdownItem,
  DropdownList,
} from "@patternfly/react-core";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { LoadMode } from "../../api/types";
import type { Profile } from "../../model/profile";
import { t } from "../../utils/i18n";

export type DropChoice = LoadMode | "edit";

/**
 * The menu shown where a profile is dropped onto an instance that is not selected (SPECIFICATION.md
 * §7.8.5): Merge or Replace load the profile at once, "Edit before loading…" opens the Load dialog
 * at its review step. Escape or a click elsewhere closes it without loading.
 */
export function DropLoadMenu({
  profile,
  instanceName,
  x,
  y,
  onChoose,
  onClose,
}: {
  profile: Profile;
  instanceName: string;
  /** The drop point, in viewport coordinates */
  x: number;
  y: number;
  onChoose: (choice: DropChoice) => void;
  onClose: () => void;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const titleId = useId();
  // PatternFly focuses the first item when the menu opens, not when it is mounted open: open it
  // just after mounting, so the keyboard works in it (arrows, Enter, Escape).
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setOpen(true));
    return () => clearTimeout(timer);
  }, []);
  return (
    <Dropdown
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onSelect={(_event, value) => onChoose(value as DropChoice)}
      shouldFocusFirstItemOnOpen
      popperProps={{ appendTo: () => document.body, position: "start" }}
      toggle={{
        // The menu opens at the drop point: an empty anchor there stands in for a toggle button.
        toggleNode: (
          <span
            ref={anchor}
            aria-hidden
            style={{ position: "fixed", left: x, top: y, width: 0, height: 0 }}
          />
        ),
        // Typed for a button, used only for positioning and focus, which a span also has.
        toggleRef: anchor as unknown as RefObject<HTMLButtonElement>,
      }}
    >
      <DropdownGroup
        label={t("Load %s into %s", profile.name, instanceName)}
        labelHeadingLevel="h2"
        titleId={titleId}
      >
        <DropdownList aria-labelledby={titleId}>
          <DropdownItem value="merge" description={t("Merges it into the current configuration")}>
            {t("Merge")}
          </DropdownItem>
          <DropdownItem value="replace" description={t("Replaces the whole configuration")}>
            {t("Replace")}
          </DropdownItem>
          <Divider component="li" />
          <DropdownItem value="edit">{t("Edit before loading…")}</DropdownItem>
        </DropdownList>
      </DropdownGroup>
    </Dropdown>
  );
}
