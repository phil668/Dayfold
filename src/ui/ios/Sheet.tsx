import { Scroll, Text, View, type JSX } from "nsh";
import {
  AlertDialog,
  Button as BaseButton,
  Dialog as BaseDialog,
  type SheetDetent,
} from "nsh/base";
import { colorMotion } from "../motion";
import { isTabletDevice } from "../platform";

export interface IOSModalSheetProps {
  /** Controlled open flag. */
  open: boolean;
  /** Syncs controlled state on cancel/swipe/save. */
  onOpenChange: (open: boolean) => void;
  /** Centered modal sheet title. */
  title: string;
  /** Leading cancel button label (default `"Cancel"`). */
  cancelLabel?: string;
  /** Optional trailing primary action label (e.g. `"Save"`, `"Create"`, `"Done"`). */
  primaryLabel?: string;
  /** Disables the trailing primary button (e.g. while submitting). */
  primaryDisabled?: boolean;
  /** Test ID for the primary button. */
  primaryTestID?: string;
  /** Trailing primary action handler. */
  onPrimary?: () => void;
  /** Optional custom trailing content when not using `primaryLabel`. */
  headerTrailing?: JSX.Element;
  /** Whether the form has unsaved edits; prompts native discard Action Sheet before closing. */
  isDirty?: boolean;
  /** Discard confirmation title. */
  discardTitle?: string;
  /** Discard action label. */
  discardLabel?: string;
  /** Keep editing action label. */
  keepEditingLabel?: string;
  /** Sheet resting heights (defaults to `["large"]`). */
  detents?: SheetDetent[];
  /** Initial detent. */
  defaultDetent?: SheetDetent;
  /** Whether to show native system grabber (default true). */
  grabber?: boolean;
  /** When true, children manage their own scrolling (e.g. Search list). */
  disableScroll?: boolean;
  /** Background style: `"grouped"` (`ios-grouped-bg`) or `"plain"` (`ios-bg`). */
  surface?: "grouped" | "plain";
  /** Stable test identifier. */
  testID?: string;
  /** Body content. */
  children?: JSX.Element;
}

/**
 * Native iOS Modal Sheet using UIKit `presentation="pageSheet"` (iPhone) / `"formSheet"` (iPad),
 * native `grabber`, `detents`, `closeOnSwipe`, and a fixed iOS navigation header
 * (`Cancel` | Centered Title | Primary Verb) that never scrolls away when the keyboard opens.
 */
export function IOSModalSheet(props: IOSModalSheetProps) {
  const presentation = () => (isTabletDevice() ? "formSheet" : "pageSheet");
  const surfaceBg = () =>
    props.surface === "plain" ? "bg-ios-bg" : "bg-ios-grouped-bg";

  const requestDismiss = async () => {
    if (!props.isDirty) {
      props.onOpenChange(false);
      return;
    }
    const { action } = await AlertDialog.show({
      title: props.discardTitle ?? "Discard unsaved changes?",
      presentation: "actionSheet",
      actions: [
        {
          id: "discard",
          label: props.discardLabel ?? "Discard Changes",
          role: "destructive",
        },
        {
          id: "keep",
          label: props.keepEditingLabel ?? "Keep Editing",
          role: "cancel",
        },
      ],
    });
    if (action === "discard") {
      props.onOpenChange(false);
    }
  };

  return (
    <BaseDialog
      open={props.open}
      presentation={presentation()}
      detents={props.detents ?? ["large"]}
      defaultDetent={props.defaultDetent}
      grabber={props.grabber ?? true}
      closeOnEscape={!props.isDirty}
      closeOnBackdropPress={!props.isDirty}
      closeOnSwipe={!props.isDirty}
      autoFocus={false}
      accessibilityLabel={props.title}
      testID={props.testID}
      onCancel={() => {
        if (props.isDirty) {
          void requestDismiss();
        }
      }}
      onOpenChange={(e) => {
        if (!e.open) {
          props.onOpenChange(false);
        }
      }}
      class={`flex-1 w-full h-full ${surfaceBg()}`}
    >
      <View class={`flex-1 min-h-0 ${surfaceBg()}`}>
        {/* Fixed iOS Modal Navigation Header */}
        <View
          class={`min-h-[56px] flex-row items-center justify-between gap-2 border-b border-ios-separator px-2 pt-2 pb-1.5 ${surfaceBg()}`}
        >
          <BaseButton
            accessibilityLabel={props.cancelLabel ?? "Cancel"}
            onPress={() => {
              void requestDismiss();
            }}
            class={`min-h-[44px] min-w-[64px] items-start justify-center rounded-(--radius) px-3 active:opacity-60 ${colorMotion}`}
          >
            <Text class="text-[17px] leading-[22px] text-action">
              {props.cancelLabel ?? "Cancel"}
            </Text>
          </BaseButton>

          <Text
            role="header"
            class="flex-1 truncate text-center text-[17px] leading-[22px] font-semibold text-ios-label"
          >
            {props.title}
          </Text>

          <If
            when={props.primaryLabel !== undefined && props.onPrimary !== undefined}
            else={
              <If
                when={props.headerTrailing !== undefined}
                else={<View class="min-w-[64px]" />}
              >
                <View class="min-w-[64px] items-end">{props.headerTrailing}</View>
              </If>
            }
          >
            <BaseButton
              disabled={props.primaryDisabled}
              accessibilityLabel={props.primaryLabel}
              testID={props.primaryTestID}
              onPress={props.onPrimary}
              class={`min-h-[44px] min-w-[64px] items-end justify-center rounded-(--radius) px-3 active:opacity-60 disabled:opacity-35 ${colorMotion}`}
            >
              <Text class="text-[17px] leading-[22px] font-semibold text-action">
                {props.primaryLabel}
              </Text>
            </BaseButton>
          </If>
        </View>

        {/* Keyboard-aware scrollable form content or custom full-height body */}
        <If
          when={!props.disableScroll}
          else={<View class="flex-1 min-h-0">{props.children}</View>}
        >
          <Scroll
            class="flex-1 min-h-0"
            keyboardDismissMode="interactive"
            contentClass="pt-4 pb-[calc(env(safe-area-inset-bottom)+28px)] gap-5"
          >
            {props.children}
          </Scroll>
        </If>
      </View>
    </BaseDialog>
  );
}
