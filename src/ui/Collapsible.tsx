import { Text, type JSX } from "nsh";
import { Button as BaseButton, Collapsible as BaseCollapsible } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { colorMotion, focusRing } from "./motion";
import { isMobileUI } from "./platform";

export interface CollapsibleSectionProps {
  /** Controlled open flag. */
  open: boolean;
  /** Flips `open` when trigger is pressed. */
  onOpenChange: (open: boolean) => void;
  /** Trigger label (`"更多选项"`). */
  label: string;
  /** Optional leading icon on trigger. */
  icon?: IconName;
  /** Expandable content (kept mounted across open/close cycles, animated with spring `reveal`). */
  content: JSX.Element;
  /** Layout classes on container. */
  class?: string;
}

/** Spring-animated disclosure section wrapping `nsh/base` `Collapsible`. */
export function CollapsibleSection(props: CollapsibleSectionProps) {
  return (
    <BaseCollapsible
      open={props.open}
      reveal
      class={`w-full gap-3 ${props.class ?? ""}`}
      content={props.content}
    >
      <BaseButton
        accessibilityLabel={props.label}
        accessibilityState={{ expanded: props.open }}
        onPress={() => props.onOpenChange(!props.open)}
        class={`self-start flex-row items-center gap-2 rounded-(--radius) px-2.5 ${
          isMobileUI() ? "min-h-11" : "min-h-8"
        } hover:bg-surface-hover active:bg-surface-active ${colorMotion} ${focusRing}`}
      >
        <If when={props.icon}>
          {(name) => <Icon name={name()} size="sm" tone="muted" />}
        </If>
        <Text class={`${isMobileUI() ? "text-base" : "text-sm"} leading-5 text-text-secondary`}>
          {props.label}
        </Text>
        <Icon
          name={props.open ? "chevron-up" : "chevron-down"}
          size="xs"
          tone="muted"
        />
      </BaseButton>
    </BaseCollapsible>
  );
}
