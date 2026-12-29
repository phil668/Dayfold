import { signal, Text, View, type InputRef, type JSX, type KeyEvent, type ViewRef } from "nsh";
import { Input as BaseInput } from "nsh/base";
import { colorMotion, focusRing } from "./motion";
import { isMobileUI } from "./platform";

export type InputSize = "sm" | "md" | "lg";

export interface InputProps {
  /** Controlled text value. */
  value: string;
  /** Change handler reporting the new string. */
  onChange: (value: string) => void;
  /** Visible or screen-reader label. */
  accessibilityLabel: string;
  /** Example value shown while empty. */
  placeholder?: string;
  /** Size tier (`sm` 28pt, `md` 36pt default, `lg` 40pt; >=44pt on mobile). */
  size?: InputSize;
  /** Multi-line textarea mode. */
  multiline?: boolean;
  /** Masks entered characters (for API keys / passwords). */
  masked?: boolean;
  /** Marks input invalid and highlights destructive border. */
  invalid?: boolean;
  /** Disables editing. */
  disabled?: boolean;
  /** Maximum characters allowed. */
  maxLength?: number;
  /** Virtual keyboard layout on mobile. */
  keyboardType?: "default" | "decimal-pad" | "number-pad" | "email-address" | "url";
  /** Software return key label. */
  returnKeyType?: "next" | "done" | "search";
  /** Associated error/help line ref. */
  accessibilityDescribedBy?: ViewRef | null;
  /** Optional imperative input ref. */
  inputRef?: (ref: InputRef) => void;
  /** Focuses this input automatically when it mounts. */
  autoFocus?: boolean;
  /** Selects existing text automatically on focus. */
  selectTextOnFocus?: boolean;
  /** Stable test identifier. */
  testID?: string;
  /** Layout classes from caller. */
  class?: string;
  /** Submit handler on Return (single-line). */
  onSubmit?: () => void;
  /** Blur handler when focus leaves the input. */
  onBlur?: () => void;
  /** Hardware keydown handler (e.g. Escape to cancel inline rename). */
  onKeyDown?: (e: KeyEvent) => void;
}

const INPUT_DESKTOP: Record<InputSize, string> = {
  sm: "min-h-7 px-2.5 py-1 text-xs leading-4",
  md: "min-h-9 px-2.5 py-1.5 text-sm leading-5",
  lg: "min-h-10 px-3 py-2 text-base leading-6",
};

const INPUT_MOBILE: Record<InputSize, string> = {
  sm: "min-h-11 px-3 py-2 text-base leading-6",
  md: "min-h-11 px-3.5 py-2.5 text-base leading-6",
  lg: "min-h-12 px-4 py-3 text-base leading-6",
};

/** Styled text Input / Textarea wrapping `nsh/base` `Input`. */
export function Input(props: InputProps) {
  const size = () => props.size ?? "md";
  const boxSize = () => (isMobileUI() ? INPUT_MOBILE : INPUT_DESKTOP)[size()];
  const borderClass = () =>
    props.invalid
      ? "border-destructive focus:border-destructive"
      : "border-input hover:border-muted-foreground focus:border-ring";

  return (
    <BaseInput
      ref={props.inputRef}
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={() => props.onSubmit?.()}
      onBlur={() => props.onBlur?.()}
      onKeyDown={props.onKeyDown}
      placeholder={props.placeholder}
      multiline={props.multiline}
      masked={props.masked}
      disabled={props.disabled}
      autoFocus={props.autoFocus}
      selectTextOnFocus={props.selectTextOnFocus}
      maxLength={props.maxLength}
      keyboardType={props.keyboardType}
      returnKeyType={props.returnKeyType}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ invalid: Boolean(props.invalid) }}
      accessibilityDescribedBy={props.accessibilityDescribedBy ?? null}
      testID={props.testID}
      class={`w-full rounded-(--radius) border bg-field text-foreground placeholder:text-text-tertiary ${
        props.multiline ? "min-h-20 py-2" : ""
      } ${boxSize()} ${borderClass()} disabled:opacity-45 ${colorMotion} ${focusRing} ${
        props.class ?? ""
      }`}
    />
  );
}

export interface ComposerInputProps {
  /** Controlled text value. */
  value: string;
  /** Change handler. */
  onChange: (value: string) => void;
  /** Accessible name (`"任务标题"`, `"工作内容"`). */
  accessibilityLabel: string;
  /** Placeholder text. */
  placeholder?: string;
  /** Typography role: large bold `"title"`, medium `"activity"`, or regular `"body"`. */
  roleStyle?: "title" | "activity" | "body";
  /** Multi-line textarea mode. */
  multiline?: boolean;
  /** Invalid state flag. */
  invalid?: boolean;
  /** Max length. */
  maxLength?: number;
  /** Error description ref. */
  accessibilityDescribedBy?: ViewRef | null;
  /** Imperative focus ref. */
  inputRef?: (ref: InputRef) => void;
  /** Focuses this input automatically when it mounts. */
  autoFocus?: boolean;
  /** Stable test identifier. */
  testID?: string;
  /** Submit callback on Return for single-line title input. */
  onSubmit?: () => void;
}

/** Borderless Linear-style writing input for Issue and WorkLog composers. */
export function ComposerInput(props: ComposerInputProps) {
  const roleStyle = () => props.roleStyle ?? "body";
  const textStyle = () => {
    if (roleStyle() === "title") {
      return "min-h-9 text-xl leading-7 font-semibold";
    }
    if (roleStyle() === "activity") {
      return "min-h-16 text-base leading-6";
    }
    return "min-h-20 text-sm leading-6";
  };

  return (
    <BaseInput
      ref={props.inputRef}
      value={props.value}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={() => props.onSubmit?.()}
      placeholder={props.placeholder}
      multiline={props.multiline}
      autoFocus={props.autoFocus}
      maxLength={props.maxLength}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ invalid: Boolean(props.invalid) }}
      accessibilityDescribedBy={props.accessibilityDescribedBy ?? null}
      testID={props.testID}
      class={`w-full border-0 bg-transparent p-0 text-foreground placeholder:text-text-tertiary ${textStyle()}`}
    />
  );
}

export interface CompactHoursInputProps {
  /** Controlled numeric string (`"3.5"`, `"4"`). */
  value: string;
  /** Change handler. */
  onChange: (value: string) => void;
  /** Invalid flag. */
  invalid?: boolean;
  /** Localized unit suffix (`"小时"`, `"hrs"`). */
  unitLabel?: string;
  /** Imperative focus ref. */
  inputRef?: (ref: InputRef) => void;
  /** Submit callback on Return. */
  onSubmit?: () => void;
  /** Leading icon slot. */
  leading?: JSX.Element;
}

/** Dedicated tabular-numeral hours input pill used inside the Log Progress composer. */
export function CompactHoursInput(props: CompactHoursInputProps) {
  return (
    <View
      class={`flex-row items-center gap-2 rounded-(--radius) border bg-field px-3 ${
        isMobileUI() ? "min-h-11" : "min-h-9"
      } ${
        props.invalid ? "border-destructive" : "border-input focus-within:border-ring"
      } ${colorMotion}`}
    >
      {props.leading}
      <BaseInput
        ref={props.inputRef}
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        onSubmit={() => props.onSubmit?.()}
        placeholder="0.0"
        keyboardType="decimal-pad"
        returnKeyType="done"
        accessibilityLabel="工时（小时）"
        accessibilityState={{ invalid: Boolean(props.invalid) }}
        testID="log-hours-input"
        class={`w-14 border-0 bg-transparent p-0 text-base font-medium text-foreground tabular-nums placeholder:text-text-tertiary ${
          isMobileUI() ? "min-h-11" : "min-h-8"
        }`}
      />
      <Text class="text-xs text-muted-foreground">{props.unitLabel ?? "小时"}</Text>
    </View>
  );
}

export interface FieldProps {
  /** Visible field label above the control. */
  label: string;
  /** Optional subtle secondary note next to the label (`"沿用工作内容"`). */
  hintTag?: string;
  /** Validation error shown once checked. */
  error?: string | null;
  /** Supporting help text when there is no error. */
  help?: string;
  /** Layout classes from caller. */
  class?: string;
  /** Child control receiving `{ label, invalid, describedBy }` or plain JSX. */
  children:
    | JSX.Element
    | ((ctx: { label: string; invalid: boolean; describedBy: ViewRef | null }) => JSX.Element);
}

/** Accessible labeled form field container with inline error/help line. */
export function Field(props: FieldProps) {
  const lineRef = signal<ViewRef>();
  const message = () => props.error ?? props.help ?? null;

  return (
    <View class={`gap-1.5 ${props.class ?? ""}`}>
      <View class="flex-row items-center gap-2">
        <Text class={`${isMobileUI() ? "text-sm" : "text-xs"} font-medium text-text-secondary`}>
          {props.label}
        </Text>
        <If when={props.hintTag !== undefined}>
          <Text class="text-xs text-muted-foreground">{props.hintTag}</Text>
        </If>
      </View>
      {typeof props.children === "function"
        ? props.children({
            label: props.label,
            invalid: Boolean(props.error),
            describedBy: message() ? lineRef() ?? null : null,
          })
        : props.children}
      <If when={message()}>
        <Text
          ref={lineRef}
          class={`text-xs leading-4 ${
            props.error ? "text-destructive" : "text-muted-foreground"
          }`}
        >
          {message()}
        </Text>
      </If>
    </View>
  );
}
