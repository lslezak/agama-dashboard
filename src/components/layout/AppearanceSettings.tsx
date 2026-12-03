import {
  Button,
  Content,
  Divider,
  Popover,
  Stack,
  StackItem,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
} from "@patternfly/react-core";
import { useId, useRef } from "react";
import { useServices, useSettings } from "../../services";
import type { ColorScheme, Contrast } from "../../store/settings";
import { t } from "../../utils/i18n";

/**
 * The "routine" icon of Material Symbols (outlined, weight 400), as in the Agama web UI.
 * Copyright Google LLC, Apache License 2.0: https://github.com/google/material-design-icons
 */
function RoutineIcon() {
  return (
    <svg
      viewBox="0 -960 960 960"
      width="1.25em"
      height="1.25em"
      fill="currentColor"
      aria-hidden="true"
      style={{ verticalAlign: "middle" }}
    >
      <path d="M403-403q-35-35-64-74.5T287-562q-8 20-12 40.5t-4 41.5q0 87 61 148t148 61q21 0 41-4t40-12q-45-23-84-52t-74-64Zm43-42q50 50 109.5 86T684-303q-38 45-91 69t-112 24q-112 0-191-79t-79-191q0-59 24-112t69-91q20 69 56 128.5T446-445Zm274 90q-15-4-30-8.5T661-374q14-24 21.5-51t7.5-55q0-88-61-149t-149-61q-28 0-55 7.5T374-661q-5-14-9.5-28.5T356-719q29-15 60.5-23t64.5-8q112 0 191 79t79 191q0 33-8 64.5T720-355ZM450-840v-120h60v120h-60Zm0 840v-120h60V0h-60Zm306-713-43-43 85-84 43 42-85 85ZM162-120l-43-42 85-85 43 43-85 84Zm678-330v-60h120v60H840ZM0-450v-60h120v60H0Zm798 331-85-85 43-43 84 85-42 43ZM204-713l-84-85 42-43 85 85-43 43Zm199 310Z" />
    </svg>
  );
}

const COLOR_SCHEME_OPTIONS: { value: ColorScheme; text: () => string; label: () => string }[] = [
  { value: "system", text: () => t("Automatic"), label: () => t("Automatic color scheme") },
  { value: "light", text: () => t("Light"), label: () => t("Light color scheme") },
  { value: "dark", text: () => t("Dark"), label: () => t("Dark color scheme") },
];

const CONTRAST_OPTIONS: { value: Contrast; text: () => string; label: () => string }[] = [
  { value: "system", text: () => t("Automatic"), label: () => t("Automatic contrast") },
  { value: "standard", text: () => t("Standard"), label: () => t("Standard contrast") },
  { value: "high", text: () => t("High"), label: () => t("High contrast") },
];

/**
 * The appearance settings in the masthead (SPECIFICATION.md §8.1), like the Agama web UI: an icon
 * button that opens a popover with the color scheme and the contrast, each Automatic (the browser
 * and OS preference), or set explicitly. A popover rather than a menu, so the option groups are
 * reachable with Tab. The choice is stored with the settings.
 */
export function AppearanceSettings() {
  const { settings } = useServices();
  const colorScheme = useSettings((state) => state.settings.colorScheme);
  const contrast = useSettings((state) => state.settings.contrast);
  const colorSchemeId = useId();
  const contrastId = useId();
  // Shared by the popover (its trigger) and the tooltip.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const title = t("Appearance");

  const body = (
    <Stack hasGutter>
      <StackItem>
        <Content component="small" id={colorSchemeId}>
          {t("Color scheme")}
        </Content>
        <ToggleGroup aria-labelledby={colorSchemeId}>
          {COLOR_SCHEME_OPTIONS.map((option) => (
            <ToggleGroupItem
              key={option.value}
              text={option.text()}
              aria-label={option.label()}
              isSelected={colorScheme === option.value}
              onChange={() => settings.getState().update({ colorScheme: option.value })}
            />
          ))}
        </ToggleGroup>
      </StackItem>
      <StackItem>
        <Content component="small" id={contrastId}>
          {t("Contrast")}
        </Content>
        <ToggleGroup aria-labelledby={contrastId}>
          {CONTRAST_OPTIONS.map((option) => (
            <ToggleGroupItem
              key={option.value}
              text={option.text()}
              aria-label={option.label()}
              isSelected={contrast === option.value}
              onChange={() => settings.getState().update({ contrast: option.value })}
            />
          ))}
        </ToggleGroup>
      </StackItem>
      <StackItem>
        <Divider />
        <Content component="small">
          {t("“%s” honors the browser and system preferences", t("Automatic"))}
        </Content>
      </StackItem>
    </Stack>
  );

  return (
    <>
      {/* Visual only: the button's accessible name is the same text. */}
      <Tooltip content={title} triggerRef={triggerRef} aria="none" />
      <Button ref={triggerRef} variant="plain" aria-label={title} icon={<RoutineIcon />} />
      <Popover
        triggerRef={triggerRef}
        aria-label={title}
        headerContent={title}
        bodyContent={body}
        hasAutoWidth
        position="bottom-end"
        appendTo={() => document.body}
      />
    </>
  );
}
