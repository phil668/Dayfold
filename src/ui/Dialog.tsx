import { Scroll, Text, View, type JSX } from "nsh";
import { AlertDialog, Dialog as BaseDialog, Sheet as BaseSheet } from "nsh/base";
import { IconButton } from "./Button";
import { isMobileUI } from "./platform";

export type DialogSize = "sm" | "md" | "lg" | "xl";

export interface DialogProps {
  /** Controlled open flag. */
  open: boolean;
  /** Syncs controlled state on Escape, backdrop press, or swipe. */
  onOpenChange: (open: boolean) => void;
  /** Accessible title of the dialog/sheet. */
  title: string;
  /** Optional description for screen readers and header subtitle. */
  description?: string;
  /** Width tier on desktop (`sm` 480pt, `md` 640pt, `lg` 760pt, `xl` 940pt). */
  size?: DialogSize;
  /** Omit standard titled header when rendering a custom Linear composer header. */
  customHeader?: boolean;
  /** Give focus to the dialog's first control on open (default true). Set false when an inner input sets `autoFocus`. */
  autoFocus?: boolean;
  /** Called once the dialog finishes appearing. */
  onOpen?: () => void;
  /** Body content. */
  children?: JSX.Element;
  /** Footer action buttons (Cancel first, primary verb last). */
  footer?: JSX.Element;
  /** Stable test identifier. */
  testID?: string;
}

const WIDTH_CLASS: Record<DialogSize, string> = {
  sm: "w-[488px] max-w-[94%]",
  md: "w-[640px] max-w-[94%]",
  lg: "w-[740px] max-w-[95%]",
  xl: "w-[940px] max-w-[96%]",
};

/**
 * Adaptive Modal Surface: centered `Dialog` on desktop, swipeable bottom `Sheet` on mobile.
 */
export function Dialog(props: DialogProps) {
  const size = () => props.size ?? "sm";

  return (
    <If
      when={isMobileUI()}
      else={
        <BaseDialog
          open={props.open}
          onOpenChange={(e) => props.onOpenChange(e.open)}
          onOpen={props.onOpen}
          autoFocus={props.autoFocus ?? true}
          closeOnEscape
          closeOnBackdropPress
          accessibilityLabel={props.title}
          accessibilityDescription={props.description}
          animation="fade"
          testID={props.testID}
          backdropClass="bg-scrim"
          class={`m-auto ${WIDTH_CLASS[size()]} max-h-[88%] overflow-hidden rounded-(--radius-xl) border border-border bg-popover shadow-2xl`}
        >
          <If when={!props.customHeader}>
            <View class="flex-row items-center justify-between gap-3 px-6 pt-4 pb-3">
              <View class="flex-1 gap-0.5">
                <Text role="header" class="text-base leading-6 font-semibold text-popover-foreground">
                  {props.title}
                </Text>
                <If when={props.description !== undefined}>
                  <Text class="text-xs leading-4 text-muted-foreground">{props.description}</Text>
                </If>
              </View>
              <IconButton
                icon="close"
                size="sm"
                accessibilityLabel="关闭"
                onPress={() => props.onOpenChange(false)}
              />
            </View>
          </If>
          <Scroll
            class="max-h-144"
            contentClass={props.customHeader ? "px-6 pt-3 pb-5 gap-4" : "px-6 pt-1 pb-5 gap-4"}
          >
            {props.children}
          </Scroll>
          <If when={props.footer !== undefined}>
            <View class="flex-row items-center justify-end gap-2 border-t border-border-line px-6 py-3.5">
              {props.footer}
            </View>
          </If>
        </BaseDialog>
      }
    >
      <BaseSheet
        open={props.open}
        onOpenChange={(e) => props.onOpenChange(e.open)}
        autoFocus={props.autoFocus ?? true}
        side="bottom"
        closeOnEscape
        closeOnBackdropPress
        closeOnSwipe
        grabber
        grabberClass="items-center pt-2 pb-1"
        grabberContent={<View class="h-1 w-10 rounded-(--radius-full) bg-border" />}
        accessibilityLabel={props.title}
        testID={props.testID}
        backdropClass="bg-scrim"
        popupClass="w-full max-h-[92%] overflow-hidden rounded-t-(--radius-xl) border-t border-border bg-popover pb-[env(safe-area-inset-bottom)] shadow-2xl"
        footerClass={
          props.footer
            ? "flex-row items-center justify-end gap-2 border-t border-border-line px-4 py-3 bg-popover"
            : undefined
        }
        footer={props.footer}
      >
        <View class="flex-1 min-h-0">
          <If when={!props.customHeader}>
            <View class="flex-row items-center justify-between gap-2 px-4 pt-2 pb-2">
              <Text role="header" class="flex-1 text-base font-semibold text-popover-foreground">
                {props.title}
              </Text>
              <IconButton
                icon="close"
                size="sm"
                accessibilityLabel="关闭"
                onPress={() => props.onOpenChange(false)}
              />
            </View>
          </If>
          <Scroll
            class="max-h-144"
            contentClass={props.customHeader ? "px-4 pt-2 pb-4 gap-3.5" : "px-4 pt-1 pb-4 gap-3.5"}
          >
            {props.children}
          </Scroll>
        </View>
      </BaseSheet>
    </If>
  );
}

/** Platform-native confirmation alert wrapping `nsh/base` `AlertDialog.show`. */
export async function confirmAction(options: {
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
}): Promise<boolean> {
  const { action } = await AlertDialog.show({
    title: options.title,
    description: options.description,
    actions: [
      { id: "cancel", label: options.cancelLabel ?? "取消", role: "cancel" },
      {
        id: "confirm",
        label: options.confirmLabel,
        role: options.destructive ? "destructive" : "default",
      },
    ],
  });
  return action === "confirm";
}
