import { Text } from "nsh";
import { Checkbox as BaseCheckbox } from "nsh/base";
import { Icon } from "./Icon";
import { colorMotion, focusRing } from "./motion";
import { isMobileUI } from "./platform";

export interface CheckboxProps {
  /** Controlled checked flag. */
  checked: boolean;
  /** Visible label text. */
  label: string;
  /** Disables interaction. */
  disabled?: boolean;
  /** Stable test identifier. */
  testID?: string;
  /** Layout classes from caller. */
  class?: string;
  /** Called when toggled. */
  onChange: (checked: boolean) => void;
}

/** Styled Checkbox wrapping `nsh/base` `Checkbox`. */
export function Checkbox(props: CheckboxProps) {
  return (
    <BaseCheckbox
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.label}
      testID={props.testID}
      onChange={(e) => props.onChange(e.checked)}
      class={`self-start flex-row items-center gap-2 ${
        isMobileUI() ? "min-h-11" : "min-h-7"
      } ${colorMotion} ${focusRing} ${props.class ?? ""}`}
      indicatorClass={`size-4 items-center justify-center rounded-(--radius-micro) border border-input bg-field hover:border-ring checked:border-primary checked:bg-primary disabled:opacity-40 ${colorMotion}`}
      indicator={
        <If when={props.checked}>
          <Icon name="check" size="xs" tone="primary-foreground" />
        </If>
      }
    >
      <Text
        class={`${isMobileUI() ? "text-base" : "text-sm"} leading-5 ${
          props.disabled ? "text-text-disabled" : "text-text-secondary"
        }`}
      >
        {props.label}
      </Text>
    </BaseCheckbox>
  );
}
