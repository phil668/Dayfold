import { signal, Text, View, type JSX, type ViewRef } from "nsh";
import { Select as BaseSelect, type MenuPresentation, type SelectItem } from "nsh/base";
import { Icon } from "./Icon";
import {
  colorMotion,
  focusRing,
  popupEnding,
  popupStarting,
  popupSurface,
} from "./motion";
import { adaptivePresentation, isMobileUI } from "./platform";

export type SelectOption = SelectItem;

export interface SelectProps {
  /** Selectable options. */
  items: SelectOption[];
  /** Controlled selected option value. */
  value: string | null;
  /** Change handler reporting `{ value }`. */
  onChange: (value: string) => void;
  /** Accessible name. */
  accessibilityLabel: string;
  /** Placeholder when no option is selected. */
  placeholder?: string;
  /** Visual variant: standard `"field"`, Linear pill `"pill"`, or quiet `"inline"`. */
  variant?: "field" | "pill" | "inline";
  /** Enables inline option search for long lists (e.g. issues, work types). */
  searchable?: boolean;
  /** Search field placeholder. */
  searchPlaceholder?: string;
  /** Optional leading icon/glyph inside the trigger. */
  leading?: JSX.Element;
  /** Hides trailing chevron on compact pill triggers when desired. */
  showChevron?: boolean;
  /** Invalid state flag. */
  invalid?: boolean;
  /** Disables interaction. */
  disabled?: boolean;
  /** Overlay mode override. */
  presentation?: MenuPresentation;
  /** Associated error/help ref. */
  accessibilityDescribedBy?: ViewRef | null;
  /** Stable test identifier. */
  testID?: string;
  /** Layout classes from caller. */
  class?: string;
}

/** Styled Select & Linear-style QuickSelect wrapping `nsh/base` `Select`. */
export function Select(props: SelectProps) {
  const open = signal(false);
  const variant = () => props.variant ?? "field";
  const showChevron = () => props.showChevron ?? variant() !== "pill";
  const presentation = () => adaptivePresentation(props.presentation);

  const selectedTitle = () => {
    const val = props.value;
    if (val === null || val === undefined) return null;
    return props.items.find((item) => item.value === val)?.title ?? null;
  };

  const triggerClass = () => {
    if (variant() === "pill") {
      return `${
        isMobileUI() ? "min-h-11 px-3" : "min-h-8 px-2.5"
      } rounded-(--radius) border ${
        open()
          ? "border-ring bg-surface-selected"
          : "border-border-subtle bg-surface-subtle hover:bg-surface-hover active:bg-surface-active"
      }`;
    }
    if (variant() === "inline") {
      return `max-w-full ${
        isMobileUI() ? "min-h-11 px-2.5" : "min-h-7 px-2"
      } rounded-(--radius) ${
        open()
          ? "bg-surface-selected"
          : "bg-transparent hover:bg-surface-hover active:bg-surface-active"
      }`;
    }
    return `w-full flex-1 min-w-0 ${
      isMobileUI() ? "min-h-11 px-3.5" : "min-h-9 px-2.5"
    } rounded-(--radius) border bg-field ${
      props.invalid
        ? "border-destructive"
        : open()
          ? "border-ring"
          : "border-input hover:border-muted-foreground"
    }`;
  };

  const itemPad = () =>
    isMobileUI()
      ? "min-h-11 px-4 py-2.5 text-base leading-6"
      : "px-2.5 py-1.5 text-sm leading-5";

  return (
    <BaseSelect
      items={props.items}
      value={props.value}
      placeholder={props.placeholder}
      searchable={props.searchable}
      searchPlaceholder={props.searchPlaceholder ?? "搜索选项…"}
      disabled={props.disabled}
      presentation={presentation()}
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      onChange={(e) => {
        if (e.value !== null && e.value !== undefined) {
          props.onChange(e.value);
        }
      }}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityDescribedBy={props.accessibilityDescribedBy ?? undefined}
      testID={props.testID}
      offset={4}
      class={`${variant() === "field" ? "w-full min-w-0" : "min-w-0"} flex-row items-center ${props.class ?? ""}`}
      trigger={
        <View
          class={`flex-row items-center justify-between gap-2 min-w-0 overflow-hidden ${triggerClass()} ${colorMotion} ${focusRing}`}
        >
          <View
            class={`flex-row items-center gap-2 min-w-0 ${
              variant() === "field" ? "flex-1" : "shrink"
            }`}
          >
            {props.leading}
            <Text
              class={`${variant() === "field" ? "flex-1" : "shrink"} min-w-0 truncate ${
                isMobileUI() ? "text-base" : "text-sm"
              } ${
                props.disabled
                  ? "text-text-disabled"
                  : selectedTitle()
                    ? variant() === "pill"
                      ? "font-medium text-text-secondary"
                      : "text-foreground"
                    : "text-text-tertiary"
              }`}
            >
              {selectedTitle() ?? props.placeholder ?? "请选择"}
            </Text>
          </View>
          <If when={showChevron()}>
            <View class="shrink-0">
              <Icon
                name={open() ? "chevron-up" : "chevron-down"}
                size="xs"
                tone={props.disabled ? "disabled" : "muted"}
              />
            </View>
          </If>
        </View>
      }
      popupClass={
        presentation() === "sheet"
          ? "w-full rounded-t-(--radius-xl) border-t border-border bg-popover py-2 shadow-xl"
          : `min-w-48 max-w-96 py-1.5 ${popupSurface}`
      }
      popupStartingClass={popupStarting}
      popupEndingClass={popupEnding}
      backdropClass={presentation() === "sheet" ? "bg-scrim" : "bg-transparent"}
      listClass="max-h-64"
      searchClass="mx-2 mb-1.5 min-h-8 rounded-(--radius) border border-input bg-field px-2.5 text-sm text-foreground placeholder:text-text-tertiary"
      groupClass="px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground"
      itemClass={`group mx-1 flex-row items-center justify-between gap-2 rounded-(--radius-sm) ${itemPad()} text-foreground hover:bg-surface-hover focus:bg-surface-hover selected:bg-surface-selected disabled:text-text-disabled ${colorMotion}`}
      empty={
        <View class="items-center py-4">
          <Text class="text-xs text-muted-foreground">没有匹配的选项</Text>
        </View>
      }
      renderItem={(entry) => (
        <View class="w-full min-w-0 flex-row items-center justify-between gap-2">
          <Text
            class={`flex-1 min-w-0 truncate ${
              entry.disabled
                ? "text-text-disabled"
                : props.value === entry.value
                  ? "font-medium text-action"
                  : "text-popover-foreground"
            }`}
          >
            {entry.title}
          </Text>
          <If when={props.value === entry.value}>
            <View class="shrink-0">
              <Icon name="check" size="sm" tone="action" />
            </View>
          </If>
        </View>
      )}
    />
  );
}
