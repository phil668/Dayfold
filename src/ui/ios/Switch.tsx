import { Switch as BaseSwitch } from "nsh/base";
import { selectionHaptic } from "../platform";

export interface IOSSwitchProps {
  /** Controlled on/off state. */
  checked: boolean;
  /** Accessible name for VoiceOver. */
  accessibilityLabel: string;
  /** Disables interaction. */
  disabled?: boolean;
  /** Stable test identifier. */
  testID?: string;
  /** Toggle handler. */
  onChange: (checked: boolean) => void;
}

/**
 * Native-proportioned iOS Switch (51 × 31 pt pill track, 27 pt thumb) wrapping `nsh/base` `Switch`.
 */
export function IOSSwitch(props: IOSSwitchProps) {
  return (
    <BaseSwitch
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      hitSlop={8}
      onChange={({ checked }) => {
        selectionHaptic();
        props.onChange(checked);
      }}
      trackClass="h-[31px] w-[51px] justify-center rounded-(--radius-full) bg-ios-switch-off p-0.5 checked:bg-ios-switch-on disabled:opacity-40 transition-colors duration-150 ease-out motion-reduce:transition-none"
      thumbClass="size-[27px] rounded-(--radius-full) bg-primary-foreground shadow-sm checked:translate-x-[20px] transition-transform duration-150 ease-out motion-reduce:transition-none"
    />
  );
}
