import { Text, View, type JSX } from "nsh";
import {
  Menu as BaseMenu,
  MenuItem as BaseMenuItem,
  MenuSeparator as BaseMenuSeparator,
  Submenu as BaseSubmenu,
  type Align,
  type Placement,
} from "nsh/base";
import { Icon, type IconName } from "./Icon";
import {
  colorMotion,
  focusRing,
  popupEnding,
  popupStarting,
  popupSurface,
} from "./motion";
import { adaptivePresentation, isMobileUI } from "./platform";

export interface DropdownMenuProps {
  /** Trigger element opening the menu. */
  trigger: JSX.Element;
  /** Placement relative to trigger (default `"bottom"`). */
  placement?: Placement;
  /** Edge alignment (default `"end"`). */
  align?: Align;
  /** Menu items and separators. */
  children: JSX.Element;
}

/** Styled Dropdown Menu wrapping `nsh/base` `Menu`. */
export function DropdownMenu(props: DropdownMenuProps) {
  const presentation = () => adaptivePresentation();

  return (
    <BaseMenu
      presentation={presentation()}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "end"}
      offset={4}
      trigger={props.trigger}
      popupClass={
        presentation() === "sheet"
          ? "w-full rounded-t-(--radius-xl) border-t border-border bg-popover py-2 shadow-xl"
          : `min-w-48 max-w-80 py-1.5 ${popupSurface}`
      }
      popupStartingClass={popupStarting}
      popupEndingClass={popupEnding}
      backdropClass={presentation() === "sheet" ? "bg-scrim" : "bg-transparent"}
    >
      {props.children}
    </BaseMenu>
  );
}

export interface DropdownItemProps {
  /** Item label. */
  label: string;
  /** Optional leading icon. */
  icon?: IconName;
  /** Optional shortcut hint. */
  shortcut?: string;
  /** Checkable active mark. */
  checked?: boolean;
  /** Destructive red emphasis. */
  destructive?: boolean;
  /** Disables item. */
  disabled?: boolean;
  /** Selection handler. */
  onSelect: () => void;
}

/** Styled MenuItem wrapping `nsh/base` `MenuItem`. */
export function DropdownItem(props: DropdownItemProps) {
  return (
    <BaseMenuItem
      disabled={props.disabled}
      destructive={props.destructive}
      checked={props.checked}
      onSelect={props.onSelect}
      class={`mx-1 flex-row items-center justify-between gap-3 rounded-(--radius-sm) ${
        isMobileUI() ? "min-h-11 px-4 py-2.5" : "px-2.5 py-1.5"
      } hover:bg-surface-hover focus:bg-surface-hover active:bg-surface-active ${colorMotion} ${focusRing}`}
    >
      <View class="flex-row items-center gap-2 min-w-0 flex-1">
        <If when={props.checked !== undefined}>
          <View class="w-4 items-center justify-center">
            <If when={props.checked}>
              <Icon name="check" size="xs" tone="action" />
            </If>
          </View>
        </If>
        <If when={props.icon}>
          {(name) => (
            <Icon
              name={name()}
              size="sm"
              tone={
                props.disabled
                  ? "disabled"
                  : props.destructive
                    ? "destructive"
                    : "secondary"
              }
            />
          )}
        </If>
        <Text
          class={`flex-1 truncate ${isMobileUI() ? "text-base" : "text-sm"} leading-5 ${
            props.disabled
              ? "text-text-disabled"
              : props.destructive
                ? "text-destructive"
                : "text-popover-foreground"
          }`}
        >
          {props.label}
        </Text>
      </View>
      <If when={props.shortcut !== undefined}>
        <Text class="font-mono text-xs text-muted-foreground">{props.shortcut}</Text>
      </If>
    </BaseMenuItem>
  );
}

/** Hairline separator inside a `DropdownMenu`. */
export function DropdownSeparator() {
  return <BaseMenuSeparator class="mx-2 my-1 h-px bg-border-line" />;
}

export interface DropdownSubmenuProps {
  /** Parent row label (`"外观"`, `"语言"`). */
  label: string;
  /** Optional leading icon. */
  icon?: IconName;
  /** Optional current summary value beside chevron (`"深色"`, `"简体中文"`). */
  summary?: string;
  /** Cascading menu items. */
  children: JSX.Element;
}

/**
 * Cascading submenu wrapping `nsh/base` `Submenu`.
 * Cascades beside its row on desktop and transitions in place inside a mobile sheet.
 */
export function DropdownSubmenu(props: DropdownSubmenuProps) {
  return (
    <BaseSubmenu
      offset={4}
      trigger={
        <View
          class={`mx-1 flex-row items-center justify-between gap-3 rounded-(--radius-sm) ${
            isMobileUI() ? "min-h-11 px-4 py-2.5" : "px-2.5 py-1.5"
          } hover:bg-surface-hover focus:bg-surface-hover ${colorMotion}`}
        >
          <View class="flex-row items-center gap-2 min-w-0 flex-1">
            <If when={props.icon}>
              {(name) => <Icon name={name()} size="sm" tone="secondary" />}
            </If>
            <Text
              class={`flex-1 truncate ${
                isMobileUI() ? "text-base" : "text-sm"
              } leading-5 text-popover-foreground`}
            >
              {props.label}
            </Text>
          </View>
          <View class="flex-row items-center gap-1.5">
            <If when={props.summary !== undefined}>
              <Text class="text-xs text-muted-foreground">{props.summary}</Text>
            </If>
            <Icon name="chevron-right" size="xs" tone="muted" />
          </View>
        </View>
      }
      back={
        <View class="mx-1 flex-row items-center gap-2 rounded-(--radius-sm) px-3 py-2 hover:bg-surface-hover">
          <Icon name="chevron-left" size="sm" tone="secondary" />
          <Text class="text-sm font-medium text-popover-foreground">
            {props.label}
          </Text>
        </View>
      }
    >
      {props.children}
    </BaseSubmenu>
  );
}
