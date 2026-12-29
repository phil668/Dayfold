import { Text, View, type JSX } from "nsh";
import { Toggle as BaseToggle, ToggleGroup as BaseToggleGroup } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { colorMotion, focusRing } from "./motion";
import { isMobileUI, selectionHaptic } from "./platform";

export interface ChoiceCardOption {
  /** Option key (`"system"`, `"light"`, `"dark"`). */
  value: string;
  /** Primary title. */
  label: string;
  /** Optional secondary caption. */
  subtitle?: string;
  /** Leading or badge icon. */
  icon: IconName;
  /** Optional preview illustration rendered above the label. */
  preview?: JSX.Element;
}

/**
 * Horizontal visual choice cards built on `nsh/base` `ToggleGroup` + `Toggle`
 * (supports Left/Right keyboard arrows, Space/Enter activation, and screen reader pressed state).
 */
export function ChoiceCardGroup(props: {
  accessibilityLabel: string;
  value: string;
  options: ChoiceCardOption[];
  onChange: (value: string) => void;
}) {
  return (
    <BaseToggleGroup
      axis="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      class="w-full flex-row gap-2.5"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(opt) => {
          const active = () => props.value === opt().value;
          return (
            <BaseToggle
              pressed={active()}
              accessibilityLabel={opt().label}
              testID={`choice-card-${opt().value}`}
              onChange={() => {
                if (!active()) {
                  selectionHaptic();
                  props.onChange(opt().value);
                }
              }}
              class={`flex-1 min-w-0 flex-col items-stretch gap-2.5 rounded-(--radius-lg) border p-2.5 ${
                active()
                  ? "border-ring bg-surface-selected"
                  : "border-border-line bg-card hover:bg-surface-hover active:bg-surface-active"
              } ${colorMotion} ${focusRing}`}
            >
              {opt().preview}
              <View class="flex-row items-center justify-between gap-1.5">
                <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                  <Icon
                    name={opt().icon}
                    size="sm"
                    tone={active() ? "action" : "secondary"}
                  />
                  <Text
                    class={`truncate ${isMobileUI() ? "text-sm" : "text-xs"} font-medium ${
                      active() ? "text-foreground" : "text-text-secondary"
                    }`}
                  >
                    {opt().label}
                  </Text>
                </View>
                <If when={active()}>
                  <Icon name="check" size="xs" tone="action" />
                </If>
              </View>
            </BaseToggle>
          );
        }}
      </Each>
    </BaseToggleGroup>
  );
}

export interface ChoiceListOption {
  /** Option identifier (`"system"`, `"zh-CN"`, `"zh-TW"`, `"en"`). */
  value: string;
  /** Primary label. */
  label: string;
  /** Secondary description or native endonym. */
  description?: string;
}

/**
 * Inset-grouped vertical single-select list built on `nsh/base` `ToggleGroup` + `Toggle`
 * (supports Up/Down keyboard arrows, Space/Enter activation, and visible checkmark).
 */
export function ChoiceListGroup(props: {
  accessibilityLabel: string;
  value: string;
  options: ChoiceListOption[];
  onChange: (value: string) => void;
}) {
  return (
    <BaseToggleGroup
      axis="vertical"
      accessibilityLabel={props.accessibilityLabel}
      class="w-full overflow-hidden rounded-(--radius-lg) border border-border-line bg-card"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(opt, idx) => {
          const active = () => props.value === opt().value;
          return (
            <BaseToggle
              pressed={active()}
              accessibilityLabel={opt().label}
              testID={`choice-row-${opt().value}`}
              onChange={() => {
                if (!active()) {
                  selectionHaptic();
                  props.onChange(opt().value);
                }
              }}
              class={`w-full flex-row items-center justify-between gap-3 px-3.5 ${
                isMobileUI() ? "min-h-12 py-3" : "min-h-10 py-2.5"
              } ${idx() > 0 ? "border-t border-border-subtle" : ""} ${
                active()
                  ? "bg-surface-selected/60"
                  : "bg-transparent hover:bg-surface-hover active:bg-surface-active"
              } ${colorMotion} ${focusRing}`}
            >
              <View class="flex-1 min-w-0 flex-row items-baseline gap-2">
                <Text
                  class={`text-sm ${
                    active() ? "font-semibold text-foreground" : "text-foreground"
                  }`}
                >
                  {opt().label}
                </Text>
                <If when={opt().description !== undefined}>
                  <Text class="truncate text-xs text-muted-foreground">
                    {opt().description}
                  </Text>
                </If>
              </View>
              <View class="w-5 items-center justify-center">
                <If when={active()}>
                  <Icon name="check" size="sm" tone="action" />
                </If>
              </View>
            </BaseToggle>
          );
        }}
      </Each>
    </BaseToggleGroup>
  );
}
