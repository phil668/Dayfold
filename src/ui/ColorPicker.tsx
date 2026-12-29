import { token, View, type Tokens } from "nsh";
import {
  ColorArea as BaseColorArea,
  ColorEyeDropper as BaseColorEyeDropper,
  ColorField as BaseColorField,
  ColorPicker as BaseColorPicker,
  ColorSlider as BaseColorSlider,
  ColorSwatch as BaseColorSwatch,
} from "nsh/base";
import { Icon } from "./Icon";
import { colorMotion, focusRing } from "./motion";

const PRESET_COLOR_TOKENS: ReadonlyArray<keyof Tokens> = [
  "project-1",
  "project-2",
  "project-3",
  "project-4",
  "project-5",
  "project-6",
  "project-7",
  "project-8",
];

/**
 * Interactive project color picker wrapping `nsh/base` `ColorPicker`,
 * `ColorSwatch`, `ColorArea`, `ColorSlider`, `ColorField`, and `ColorEyeDropper`.
 */
export function ProjectColorPicker(props: {
  /** Controlled hex color value (e.g. `"#676fdd"`). */
  value: string;
  /** Called with formatted hex string when color changes. */
  onChange: (hex: string) => void;
  /** Accessible label for the picker group. */
  accessibilityLabel: string;
  /** Stable test identifier. */
  testID?: string;
}) {
  const presetColors = () =>
    PRESET_COLOR_TOKENS.map((key) => ({
      key,
      color: token(key) as string,
    }));

  return (
    <BaseColorPicker
      value={props.value}
      format="hex"
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      onChange={({ formatted }) => props.onChange(formatted)}
      class="w-full gap-3"
    >
      {/* Curated quick color swatches (no color names, pure visual selection) */}
      <View class="flex-row flex-wrap items-center gap-2">
        <Each of={presetColors()} key={(it) => it.key}>
          {(swatch) => (
            <BaseColorSwatch
              color={swatch().color}
              testID={`color-swatch-${swatch().key}`}
              class={`group size-6 items-center justify-center rounded-(--radius-full) border border-border-line selected:ring-2 selected:ring-ring ${colorMotion} ${focusRing}`}
            >
              <View class="hidden group-selected:flex">
                <Icon name="check" size="xs" tone="primary-foreground" />
              </View>
            </BaseColorSwatch>
          )}
        </Each>
      </View>

      {/* 2D Saturation / Brightness panel */}
      <BaseColorArea
        accessibilityLabel="Saturation and brightness"
        class="h-28 w-full"
        panelClass="rounded-(--radius) border border-border-line"
        thumbClass={`size-4 rounded-(--radius-full) border-2 border-primary-foreground shadow-md ${focusRing}`}
        fillThumb
      />

      {/* Hue spectrum slider */}
      <BaseColorSlider
        colorSpace="hsb"
        channel="hue"
        accessibilityLabel="Hue"
        class="h-6 w-full justify-center px-2"
        trackClass="h-2.5 rounded-(--radius-full)"
        thumbClass={`size-4 rounded-(--radius-full) border-2 border-primary-foreground shadow-md ${focusRing}`}
        fillThumb
      />

      {/* Preview swatch + Hex field + native macOS Eyedropper */}
      <View class="flex-row items-center gap-2">
        <BaseColorSwatch class="size-8 shrink-0 rounded-(--radius) border border-border-line" />
        <BaseColorField
          format="hex"
          accessibilityLabel="Hex color"
          testID="project-color-hex-field"
          class={`min-h-8 w-28 rounded-(--radius) border border-input bg-field px-2.5 font-mono text-xs text-foreground ${colorMotion} ${focusRing}`}
        />
        <BaseColorEyeDropper
          accessibilityLabel="Eyedropper"
          class={`size-8 items-center justify-center rounded-(--radius) border border-input bg-control hover:bg-surface-hover active:bg-surface-active disabled:hidden ${colorMotion} ${focusRing}`}
        >
          <Icon name="pipette" size="sm" tone="secondary" />
        </BaseColorEyeDropper>
      </View>
    </BaseColorPicker>
  );
}
