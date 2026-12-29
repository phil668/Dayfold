import { Scroll, signal, Text, View, type JSX } from "nsh";
import { AlertDialog, Input as BaseInput } from "nsh/base";
import { Icon } from "../Icon";
import { selectionHaptic } from "../platform";
import { IOSGroupedRow, IOSGroupedSection } from "./GroupedList";
import { IOSModalSheet } from "./Sheet";

export interface IOSPickerOption {
  value: string;
  title: string;
  subtitle?: string;
  keywords?: string[];
  leading?: JSX.Element;
  disabled?: boolean;
}

export interface IOSPickerSheetProps {
  /** Controlled open flag. */
  open: boolean;
  /** Close handler. */
  onOpenChange: (open: boolean) => void;
  /** Sheet title. */
  title: string;
  /** Cancel button text. */
  cancelLabel: string;
  /** Currently selected value. */
  value: string | null;
  /** Selectable options. */
  options: IOSPickerOption[];
  /** Enables a top search bar for long lists (tasks, work types, resources). */
  searchable?: boolean;
  /** Search placeholder. */
  searchPlaceholder?: string;
  /** Empty search label. */
  emptyLabel?: string;
  /** Selection handler. */
  onSelect: (value: string) => void;
}

/**
 * Native iOS searchable single-selection sheet using `IOSModalSheet` + Inset Grouped checkmark rows.
 */
export function IOSPickerSheet(props: IOSPickerSheetProps) {
  const query = signal("");

  const filtered = () => {
    const q = query().trim().toLowerCase();
    if (!q) return props.options;
    return props.options.filter((opt) => {
      if (opt.title.toLowerCase().includes(q)) return true;
      if (opt.subtitle?.toLowerCase().includes(q)) return true;
      if (opt.keywords?.some((k) => k.toLowerCase().includes(q))) return true;
      return false;
    });
  };

  return (
    <IOSModalSheet
      open={props.open}
      onOpenChange={(next) => {
        if (!next) query.set("");
        props.onOpenChange(next);
      }}
      title={props.title}
      cancelLabel={props.cancelLabel}
      detents={props.searchable ? ["large"] : ["medium", "large"]}
      disableScroll
    >
      <View class="flex-1 min-h-0">
        <If when={props.searchable}>
          <View class="px-4 pt-3 pb-2">
            <View
              class="min-h-[38px] flex-row items-center gap-2 rounded-[10px] bg-ios-fill px-3"
              style={{ borderCurve: "continuous" }}
            >
              <Icon name="search" size="sm" tone="muted" />
              <BaseInput
                value={query()}
                onChange={({ value }) => query.set(value)}
                placeholder={props.searchPlaceholder ?? "Search"}
                accessibilityLabel={props.searchPlaceholder ?? props.title}
                returnKeyType="search"
                class="flex-1 bg-transparent py-1.5 text-[16px] leading-[21px] text-ios-label placeholder:text-ios-label-tertiary"
              />
            </View>
          </View>
        </If>

        <Scroll
          class="flex-1 min-h-0"
          keyboardDismissMode="on-drag"
          contentClass="pt-2 pb-[calc(env(safe-area-inset-bottom)+24px)]"
        >
          <If
            when={filtered().length > 0}
            else={
              <View class="items-center justify-center py-12 px-6">
                <Text class="text-[15px] text-ios-label-secondary">
                  {props.emptyLabel ?? "No matching results"}
                </Text>
              </View>
            }
          >
            <IOSGroupedSection elevated>
              <Each of={filtered()} key={(o) => o.value}>
                {(opt, idx) => (
                  <IOSGroupedRow
                    label={opt().title}
                    subtitle={opt().subtitle}
                    leading={opt().leading}
                    checked={props.value === opt().value}
                    disabled={opt().disabled}
                    separator={idx() < filtered().length - 1}
                    onPress={() => {
                      selectionHaptic();
                      props.onSelect(opt().value);
                      query.set("");
                      props.onOpenChange(false);
                    }}
                  />
                )}
              </Each>
            </IOSGroupedSection>
          </If>
        </Scroll>
      </View>
    </IOSModalSheet>
  );
}

/** Native iOS Action Sheet helper for short option lists (Status, Priority, Row Actions). */
export async function showIOSActionSheet(options: {
  title?: string;
  description?: string;
  cancelLabel: string;
  items: Array<{
    id: string;
    label: string;
    destructive?: boolean;
  }>;
}): Promise<string | null> {
  const { action } = await AlertDialog.show({
    title: options.title ?? "",
    description: options.description,
    presentation: "actionSheet",
    actions: [
      ...options.items.map((it) => ({
        id: it.id,
        label: it.label,
        role: it.destructive ? ("destructive" as const) : ("default" as const),
      })),
      {
        id: "__cancel__",
        label: options.cancelLabel,
        role: "cancel" as const,
      },
    ],
  });
  if (!action || action === "__cancel__") return null;
  return action;
}
