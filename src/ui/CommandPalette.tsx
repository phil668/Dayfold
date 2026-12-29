import { Text, View } from "nsh";
import {
  Command as BaseCommand,
  Dialog as BaseDialog,
  type CommandItem,
} from "nsh/base";
import { Icon } from "./Icon";
import { colorMotion } from "./motion";
import { isMobileUI } from "./platform";

export type { CommandItem };

export interface CommandPaletteProps {
  /** Controlled open state. */
  open: boolean;
  /** Syncs open state on Escape, backdrop press, or command selection. */
  onOpenChange: (open: boolean) => void;
  /** Searchable items (issues, projects, navigation, actions). */
  items: CommandItem[];
  /** Called when an item is selected. */
  onSelect: (id: string) => void;
  /** Accessible label for dialog and search field. */
  accessibilityLabel?: string;
  /** Search input placeholder. */
  placeholder?: string;
  /** Empty-state caption. */
  emptyLabel?: string;
  /** Bottom navigation hint. */
  footerHint?: string;
}

/** Global `⌘K` search & command palette wrapping `nsh/base` `Dialog` + `Command`. */
export function CommandPalette(props: CommandPaletteProps) {
  const aria = () => props.accessibilityLabel ?? "搜索任务与命令";

  return (
    <BaseDialog
      open={props.open}
      onOpenChange={(e) => props.onOpenChange(e.open)}
      autoFocus={false}
      closeOnEscape
      closeOnBackdropPress
      accessibilityLabel={aria()}
      animation="fade"
      testID="command-palette"
      backdropClass="bg-scrim"
      class={`mx-auto ${
        isMobileUI() ? "mt-12 w-[92%]" : "mt-20 w-[560px] max-w-[94%]"
      } overflow-hidden rounded-(--radius-xl) border border-border bg-popover shadow-2xl`}
    >
      <BaseCommand
        items={props.items}
        placeholder={props.placeholder ?? "输入任务编号、标题、项目或命令…"}
        autoFocus
        separator
        accessibilityLabel={aria()}
        onSelect={({ id }) => {
          props.onOpenChange(false);
          props.onSelect(id);
        }}
        onCancel={() => props.onOpenChange(false)}
        class="w-full bg-popover"
        searchPrefix={<Icon name="search" size="md" tone="muted" />}
        searchBarClass="flex-row items-center gap-2.5 border-b border-border-line px-4 py-3 bg-popover"
        searchClass="flex-1 bg-transparent text-sm leading-5 text-popover-foreground placeholder:text-text-tertiary"
        listClass="max-h-80 py-1.5"
        groupClass="px-4 pt-2 pb-1 text-xs leading-4 font-medium text-muted-foreground"
        separatorClass="mx-3 my-1 h-px bg-border-subtle"
        itemClass={`group mx-2 flex-row items-center justify-between gap-3 rounded-(--radius) px-3 ${
          isMobileUI() ? "min-h-11 py-2.5" : "py-2"
        } hover:bg-surface-hover focus:bg-surface-selected active:bg-surface-active ${colorMotion}`}
        empty={
          <View class="items-center gap-2 py-8">
            <Icon name="search" size="xl" tone="muted" />
            <Text class="text-sm text-muted-foreground">
              {props.emptyLabel ?? "No matching items"}
            </Text>
          </View>
        }
        renderItem={(entry) => (
          <View class="w-full flex-row items-center justify-between gap-3">
            <Text class="flex-1 truncate text-sm leading-5 text-popover-foreground">
              {entry.label}
            </Text>
          </View>
        )}
      />
    </BaseDialog>
  );
}
