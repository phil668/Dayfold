import { Text, View } from "nsh";
import {
  AlertDialog,
  Button as BaseButton,
  Tab as BaseTab,
  Tabs as BaseTabs,
} from "nsh/base";
import { Icon } from "../Icon";
import { colorMotion } from "../motion";
import { isLargeTextScale, selectionHaptic } from "../platform";

export interface IOSSegmentOption {
  value: string;
  label: string;
}

export interface IOSSegmentedControlProps {
  /** Options in order. */
  options: IOSSegmentOption[];
  /** Controlled active value. */
  value: string;
  /** Accessible label for VoiceOver. */
  accessibilityLabel: string;
  /** Cancel label when falling back to Action Sheet under Accessibility Dynamic Type. */
  cancelLabel?: string;
  /** Change handler. */
  onChange: (value: string) => void;
  /** Optional testID for automated layout/accessibility verification. */
  testID?: string;
  /** Optional layout classes. */
  class?: string;
}

/**
 * Apple HIG UISegmentedControl:
 * - Equal-width segments in a `bg-ios-fill` pill track with an elevated sliding thumb
 *   and >= 44pt touch target via `hitSlop`.
 * - Automatically degrades to a native iOS Action Sheet selector when Accessibility Large
 *   Dynamic Type (`fontScale() >= 1.35`) is active, preventing any text clipping.
 */
export function IOSSegmentedControl(props: IOSSegmentedControlProps) {
  const activeOption = () =>
    props.options.find((o) => o.value === props.value) ?? props.options[0];

  const openMenuFallback = async () => {
    const { action } = await AlertDialog.show({
      title: props.accessibilityLabel,
      presentation: "actionSheet",
      actions: [
        ...props.options.map((opt) => ({
          id: opt.value,
          label: opt.value === props.value ? `${opt.label} ✓` : opt.label,
          role: "default" as const,
        })),
        {
          id: "__cancel__",
          label: props.cancelLabel ?? "Cancel",
          role: "cancel" as const,
        },
      ],
    });
    if (action && action !== "__cancel__" && action !== props.value) {
      selectionHaptic();
      props.onChange(action);
    }
  };

  return (
    <If
      when={!isLargeTextScale()}
      else={
        <BaseButton
          accessibilityLabel={props.accessibilityLabel}
          testID={props.testID}
          onPress={() => {
            void openMenuFallback();
          }}
          class={`w-full min-h-[44px] flex-row items-center justify-between gap-2 rounded-(--radius-ios-group) bg-ios-fill px-3.5 py-2 active:bg-ios-fill-secondary ${colorMotion} ${
            props.class ?? ""
          }`}
          style={{ borderCurve: "continuous" }}
        >
          <Text class="flex-1 text-[15px] leading-[20px] font-semibold text-ios-label">
            {activeOption()?.label ?? ""}
          </Text>
          <Icon name="chevron-down" size="sm" tone="secondary" />
        </BaseButton>
      }
    >
      <BaseTabs
        accessibilityLabel={props.accessibilityLabel}
        class={`w-full flex-row items-center rounded-[10px] bg-ios-fill p-[2px] ${
          props.class ?? ""
        }`}
        style={{ borderCurve: "continuous" }}
        indicatorClass="top-[2px] bottom-[2px] rounded-[8px] bg-ios-grouped-elevated shadow-xs transition-all duration-200 ease-out motion-reduce:transition-none"
      >
        <Each of={props.options} key={(o) => o.value}>
          {(opt) => {
            const selected = () => props.value === opt().value;
            return (
              <BaseTab
                selected={selected()}
                accessibilityLabel={opt().label}
                hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
                onPress={() => {
                  if (!selected()) {
                    selectionHaptic();
                    props.onChange(opt().value);
                  }
                }}
                class={`flex-1 min-h-[32px] items-center justify-center rounded-[8px] px-2 py-1 ${
                  selected() ? "bg-ios-grouped-elevated shadow-xs" : ""
                }`}
              >
                <Text
                  class={`truncate text-[13px] leading-[18px] ${
                    selected()
                      ? "font-semibold text-ios-label"
                      : "font-medium text-ios-label-secondary"
                  }`}
                >
                  {opt().label}
                </Text>
              </BaseTab>
            );
          }}
        </Each>
      </BaseTabs>
    </If>
  );
}
