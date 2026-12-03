import { Button, InputGroup, InputGroupItem, TextInput } from "@patternfly/react-core";
import EyeIcon from "@patternfly/react-icons/dist/esm/icons/eye-icon";
import EyeSlashIcon from "@patternfly/react-icons/dist/esm/icons/eye-slash-icon";
import { useState, type Ref } from "react";
import { t } from "../../utils/i18n";

interface Props {
  id: string;
  inputRef: Ref<HTMLInputElement>;
  /** Called with whether the field is empty, never with the value */
  onEmptyChange: (empty: boolean) => void;
  onEnter?: () => void;
  isDisabled?: boolean;
  /** Changing it hides the password again, e.g. after a submit (§7.3.1) */
  resetKey?: number;
  validated?: "default" | "error";
  "aria-describedby"?: string;
}

/**
 * A password field with a reveal toggle (SPECIFICATION.md §7.3.1, §9.2).
 *
 * The input is **uncontrolled**: React would otherwise mirror the value into the `value`
 * attribute, putting the password into the DOM. The value is read through `inputRef` on submit.
 */
export function PasswordInput({
  id,
  inputRef,
  onEmptyChange,
  onEnter,
  isDisabled = false,
  resetKey = 0,
  validated = "default",
  ...rest
}: Props) {
  const [revealed, setRevealed] = useState<{ key: number; on: boolean }>({
    key: resetKey,
    on: false,
  });
  const shown = revealed.key === resetKey && revealed.on;
  return (
    <InputGroup>
      <InputGroupItem isFill>
        <TextInput
          id={id}
          ref={inputRef}
          type={shown ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          isDisabled={isDisabled}
          validated={validated}
          onChange={(_event, value) => onEmptyChange(value === "")}
          onKeyDown={(event) => {
            if (event.key === "Enter" && onEnter) {
              event.preventDefault();
              onEnter();
            }
          }}
          {...(rest["aria-describedby"] ? { "aria-describedby": rest["aria-describedby"] } : {})}
        />
      </InputGroupItem>
      <InputGroupItem>
        <Button
          variant="control"
          aria-label={shown ? t("Hide password") : t("Show password")}
          aria-pressed={shown}
          isDisabled={isDisabled}
          onClick={() => setRevealed({ key: resetKey, on: !shown })}
          icon={shown ? <EyeSlashIcon /> : <EyeIcon />}
        />
      </InputGroupItem>
    </InputGroup>
  );
}
