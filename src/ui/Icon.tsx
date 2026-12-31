import { Image, token, View, type Tokens } from "nsh";
import { LUCIDE_SVGS, resolveProjectIcon, type IconName } from "./icons";

export { LUCIDE_SVGS, resolveProjectIcon, type IconName };

/** Standard icon size scale aligned with control heights. */
export type IconSize = "xs" | "sm" | "md" | "lg" | "xl";

/** Semantic color tones supported by Dayfold icons. */
export type IconTone =
  | "foreground"
  | "secondary"
  | "muted"
  | "tertiary"
  | "disabled"
  | "primary"
  | "primary-foreground"
  | "action"
  | "success"
  | "warning"
  | "destructive"
  | "project-1"
  | "project-2"
  | "project-3"
  | "project-4"
  | "tooltip-foreground";

const SIZE_PX: Record<IconSize, number> = {
  xs: 13,
  sm: 15,
  md: 16,
  lg: 19,
  xl: 24,
};

const TONE_TOKEN: Record<IconTone, keyof Tokens> = {
  foreground: "foreground",
  secondary: "text-secondary",
  muted: "muted-foreground",
  tertiary: "text-tertiary",
  disabled: "text-disabled",
  primary: "primary",
  "primary-foreground": "primary-foreground",
  action: "action",
  success: "success",
  warning: "warning",
  destructive: "destructive",
  "project-1": "project-1",
  "project-2": "project-2",
  "project-3": "project-3",
  "project-4": "project-4",
  "tooltip-foreground": "tooltip-foreground",
};

const URI_CACHE = new Map<IconName, string>();

/** Returns a cached SVG `data:` URI for `name`. */
export function iconDataUri(name: IconName): string {
  const hit = URI_CACHE.get(name);
  if (hit) return hit;
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(LUCIDE_SVGS[name])}`;
  URI_CACHE.set(name, uri);
  return uri;
}

/** Maps a 0..=3 project color index to its semantic icon tone. */
export function projectTone(colorIndex: number): IconTone {
  const slot = ((colorIndex % 4) + 4) % 4;
  return (["project-1", "project-2", "project-3", "project-4"] as const)[slot];
}

/** Resolves a project's display color (user-selected hex when set, else theme slot token). */
export function resolveProjectColor(
  colorHex: string | undefined | null,
  colorIndex: number,
): string {
  const trimmed = colorHex?.trim() ?? "";
  if (trimmed.length >= 4 && trimmed.startsWith("#")) {
    return trimmed;
  }
  return token(TONE_TOKEN[projectTone(colorIndex)]) as string;
}

const LABEL_COLOR_TOKENS: ReadonlyArray<keyof Tokens> = [
  "project-1",
  "project-2",
  "project-3",
  "project-4",
  "project-5",
  "project-6",
  "project-7",
  "project-8",
];

/** Resolves a label `colorIndex` (`0..=7`) to its semantic theme token (`6` -> red for `Bug`, `0` -> iris purple for `Feature`). */
export function resolveLabelColor(colorIndex: number): string {
  const idx = Math.abs(colorIndex) % LABEL_COLOR_TOKENS.length;
  return token(LABEL_COLOR_TOKENS[idx]) as string;
}

/** Clean colored dot identifying a project across sidebar, lists, cards, and headers. */
export function ProjectDot(props: {
  colorHex?: string | null;
  colorIndex: number;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const px = () => {
    if (props.size === "xs") return 7;
    if (props.size === "lg") return 12;
    if (props.size === "md") return 10;
    return 8;
  };
  return (
    <View
      accessibilityElementsHidden
      class="shrink-0 rounded-(--radius-full)"
      style={{
        width: px(),
        height: px(),
        backgroundColor: resolveProjectColor(props.colorHex, props.colorIndex),
      }}
    />
  );
}

export interface IconProps {
  /** Lucide icon identifier. */
  name: IconName;
  /** Size tier (`xs` 13pt, `sm` 15pt, `md` 16pt, `lg` 19pt, `xl` 24pt). */
  size?: IconSize;
  /** Semantic color token tone. */
  tone?: IconTone;
  /** Accessible label for standalone meaningful icons; decorative icons omit it. */
  accessibilityLabel?: string;
  /** Optional layout classes. */
  class?: string;
}

/** Vector Lucide icon rendered with reactive theme-token tinting. */
export function Icon(props: IconProps) {
  const px = () => SIZE_PX[props.size ?? "md"];
  const tint = () => token(TONE_TOKEN[props.tone ?? "muted"]) as string;

  return (
    <Image
      src={iconDataUri(props.name)}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityElementsHidden={!props.accessibilityLabel}
      class={props.class}
      style={{
        width: px(),
        height: px(),
        tintColor: tint(),
      }}
    />
  );
}

/** Workflow status icon (`"in_progress"`, `"todo"`, `"done"`). */
export function StatusGlyph(props: { status: string; size?: IconSize }) {
  const iconName = (): IconName => {
    if (props.status === "in_progress") return "circle-dot";
    if (props.status === "done") return "circle-check";
    return "circle";
  };
  const tone = (): IconTone => {
    if (props.status === "in_progress") return "warning";
    if (props.status === "done") return "success";
    return "muted";
  };
  return <Icon name={iconName()} size={props.size ?? "md"} tone={tone()} />;
}

/** Linear-style 3-bar priority signal indicator (`1` = 低, `2` = 中, `3` = 高). */
export function PriorityBars(props: { priority: number; label?: string }) {
  const label = () =>
    props.label ??
    (props.priority >= 3 ? "高优先级" : props.priority === 2 ? "中优先级" : "低优先级");
  return (
    <View
      accessibilityLabel={label()}
      class="h-3.5 w-4 flex-row items-end justify-center gap-0.5"
    >
      <View
        class={`w-0.5 h-1.5 rounded-xs ${props.priority >= 1 ? "bg-muted-foreground" : "bg-meter-empty"}`}
      />
      <View
        class={`w-0.5 h-2.5 rounded-xs ${props.priority >= 2 ? "bg-muted-foreground" : "bg-meter-empty"}`}
      />
      <View
        class={`w-0.5 h-3.5 rounded-xs ${props.priority >= 3 ? "bg-muted-foreground" : "bg-meter-empty"}`}
      />
    </View>
  );
}

/** Project emblem in inline (`sm`/`md`) or soft-tinted tile (`large`) form. */
export function ProjectGlyph(props: {
  icon: string;
  colorIndex: number;
  large?: boolean;
  size?: IconSize;
}) {
  const slot = () => ((props.colorIndex % 4) + 4) % 4;
  const softBg = () =>
    (["bg-project-1-soft", "bg-project-2-soft", "bg-project-3-soft", "bg-project-4-soft"] as const)[
      slot()
    ];

  return (
    <If
      when={props.large}
      else={
        <Icon
          name={resolveProjectIcon(props.icon)}
          size={props.size ?? "sm"}
          tone={projectTone(props.colorIndex)}
        />
      }
    >
      <View class={`size-9 items-center justify-center rounded-(--radius) ${softBg()}`}>
        <Icon
          name={resolveProjectIcon(props.icon)}
          size="lg"
          tone={projectTone(props.colorIndex)}
        />
      </View>
    </If>
  );
}
