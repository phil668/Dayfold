import { Text, View } from "nsh";
import {
  Tab as BaseTab,
  Tabs as BaseTabs,
  Toggle as BaseToggle,
  ToggleGroup as BaseToggleGroup,
} from "nsh/base";
import { Icon as MobileTabIcon, TabBar as BaseMobileTabBar, isAvailable as hasNativeTabBar } from "nsh/mobile";
import { Icon, LUCIDE_SVGS, type IconName } from "./Icon";
import { colorMotion, focusRing } from "./motion";
import { isMobileUI, selectionHaptic } from "./platform";

export interface SegmentOption {
  /** Option identifier. */
  value: string;
  /** Visible label. */
  label: string;
  /** Optional leading icon. */
  icon?: IconName;
}

export interface SegmentedControlProps {
  /** Options in order. */
  options: SegmentOption[];
  /** Selected option value. */
  value: string;
  /** Accessible group label. */
  accessibilityLabel: string;
  /** Change handler. */
  onChange: (value: string) => void;
  /** Layout classes from caller. */
  class?: string;
}

/**
 * Dayfold SegmentedControl wrapping `nsh/base` `Tabs` + `Tab` with a native sliding pill indicator.
 */
export function SegmentedControl(props: SegmentedControlProps) {
  return (
    <BaseTabs
      accessibilityLabel={props.accessibilityLabel}
      class={`self-start flex-row items-center gap-0.5 rounded-(--radius) border border-border-line bg-segment-track p-0.5 ${
        props.class ?? ""
      }`}
      indicatorClass="top-0.5 bottom-0.5 rounded-(--radius-sm) border border-border bg-segment-active shadow-xs transition-all duration-200 ease-in-out motion-reduce:transition-none"
    >
      <Each of={props.options} key={(o) => o.value}>
        {(opt) => {
          const active = () => props.value === opt().value;
          return (
            <BaseTab
              selected={active()}
              accessibilityLabel={opt().label}
              onPress={() => {
                if (!active()) {
                  selectionHaptic();
                  props.onChange(opt().value);
                }
              }}
              class={`group flex-row items-center justify-center gap-1.5 rounded-(--radius-sm) ${
                isMobileUI() ? "min-h-11 px-3" : "min-h-7 px-3"
              } ${active() ? "" : "hover:bg-segment-hover"} ${colorMotion} ${focusRing}`}
            >
              <If when={opt().icon}>
                {(name) => (
                  <Icon name={name()} size="xs" tone={active() ? "action" : "muted"} />
                )}
              </If>
              <Text
                class={`${isMobileUI() ? "text-sm" : "text-xs"} leading-4 ${
                  active()
                    ? "font-semibold text-foreground"
                    : "font-medium text-text-secondary group-hover:text-foreground"
                }`}
              >
                {opt().label}
              </Text>
            </BaseTab>
          );
        }}
      </Each>
    </BaseTabs>
  );
}

export interface QuickDurationGroupProps {
  /**Preset duration options in integer minutes (`[30, 60, 90, 120, 240]`). */
  presets: Array<{ minutes: number; label: string }>;
  /** Currently entered integer minutes (or `null` when custom/invalid). */
  selectedMinutes: number | null;
  /** Called when a preset duration chip is pressed. */
  onSelect: (minutes: number) => void;
}

/** Preset duration chips (`0.5 h` .. `4 h`) wrapping `nsh/base` `ToggleGroup` + `Toggle`. */
export function QuickDurationGroup(props: QuickDurationGroupProps) {
  return (
    <BaseToggleGroup
      axis="horizontal"
      accessibilityLabel="常用工时"
      class="flex-row flex-wrap items-center gap-1.5"
    >
      <Each of={props.presets} key={(p) => p.minutes}>
        {(preset) => {
          const active = () => props.selectedMinutes === preset().minutes;
          return (
            <BaseToggle
              pressed={active()}
              accessibilityLabel={preset().label}
              onChange={() => {
                selectionHaptic();
                props.onSelect(preset().minutes);
              }}
              class={`items-center justify-center rounded-(--radius) border ${
                isMobileUI() ? "min-h-11 min-w-12 px-2.5" : "min-h-8 min-w-12 px-2.5"
              } ${
                active()
                  ? "border-ring bg-surface-selected"
                  : "border-border-subtle bg-surface-subtle hover:bg-surface-hover active:bg-surface-active"
              } ${colorMotion} ${focusRing}`}
            >
              <Text
                class={`text-xs leading-4 tabular-nums ${
                  active() ? "font-medium text-action" : "text-text-secondary"
                }`}
              >
                {preset().label}
              </Text>
            </BaseToggle>
          );
        }}
      </Each>
    </BaseToggleGroup>
  );
}

export interface MobileNavTabItem {
  key: string;
  label: string;
  icon: IconName;
  symbol?: string;
  selectedSymbol?: string;
  badgeCount?: number;
}

/** Adaptive bottom navigation bar for iOS / compact mobile viewport. */
export function MobileBottomTabs(props: {
  items: MobileNavTabItem[];
  activeKey: string;
  onSelect: (key: string) => void;
}) {
  const activeIndex = () =>
    Math.max(
      0,
      props.items.findIndex((item) => item.key === props.activeKey),
    );

  return (
    <If
      when={hasNativeTabBar}
      else={
        <BaseTabs
          accessibilityLabel="工作区导航"
          class="w-full flex-row items-center border-t border-border-line bg-rail px-2 pt-1.5 pb-[env(safe-area-inset-bottom)]"
          indicatorClass="top-0 h-0.5 bg-action transition-all duration-200 ease-in-out motion-reduce:transition-none"
        >
          <Each of={props.items} key={(it) => it.key}>
            {(item) => {
              const selected = () => props.activeKey === item().key;
              return (
                <BaseTab
                  selected={selected()}
                  accessibilityLabel={item().label}
                  onPress={() => {
                    selectionHaptic();
                    props.onSelect(item().key);
                  }}
                  class={`flex-1 min-h-13 flex-col items-center justify-center gap-1 rounded-(--radius) py-1 ${colorMotion} ${focusRing}`}
                >
                  <View class="relative items-center justify-center">
                    <Icon
                      name={item().icon}
                      size="lg"
                      tone={selected() ? "action" : "muted"}
                    />
                    <If when={(item().badgeCount ?? 0) > 0}>
                      <View class="ml-4 -mt-2 rounded-(--radius-full) bg-warning-light px-1.5">
                        <Text class="text-xs font-semibold text-warning tabular-nums">
                          {String(item().badgeCount)}
                        </Text>
                      </View>
                    </If>
                  </View>
                  <Text
                    class={`text-xs leading-3.5 ${
                      selected() ? "font-medium text-action" : "text-muted-foreground"
                    }`}
                  >
                    {item().label}
                  </Text>
                </BaseTab>
              );
            }}
          </Each>
        </BaseTabs>
      }
    >
      <BaseMobileTabBar
        testID="ios-tabbar"
        class="min-h-1"
        selectedIndex={activeIndex()}
        items={props.items.map((item) => ({
          title: item.label,
          icon: item.symbol ? (
            <MobileTabIcon symbol={item.symbol} />
          ) : (
            <MobileTabIcon svg={LUCIDE_SVGS[item.icon]} />
          ),
          selectedIcon: item.selectedSymbol ? (
            <MobileTabIcon symbol={item.selectedSymbol} />
          ) : undefined,
          badge: item.badgeCount && item.badgeCount > 0 ? String(item.badgeCount) : null,
        }))}
        onChange={({ index }) => {
          const hit = props.items[index];
          if (hit) props.onSelect(hit.key);
        }}
      />
    </If>
  );
}
