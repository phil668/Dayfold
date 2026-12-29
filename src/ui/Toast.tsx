import { Overlay, signal, Text, View } from "nsh";
import {
  Button as BaseButton,
  Toast as BaseToast,
  ToastStack as BaseToastStack,
} from "nsh/base";
import { Icon, type IconName, type IconTone } from "./Icon";
import { colorMotion, focusRing, motionDuration } from "./motion";
import { isMobileUI } from "./platform";

export type ToastTone = "success" | "warning" | "danger" | "info";

interface ToastEntry {
  id: number;
  title: string;
  description?: string;
  tone: ToastTone;
}

const activeToasts = signal<ToastEntry[]>([]);
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let seq = 1;

function dismiss(id: number) {
  const t = timers.get(id);
  if (t !== undefined) {
    clearTimeout(t);
    timers.delete(id);
  }
  activeToasts.update((list) => list.filter((x) => x.id !== id));
}

function push(title: string, tone: ToastTone = "success", description?: string) {
  const id = seq++;
  activeToasts.update((list) => [...list.slice(-3), { id, title, description, tone }]);
  const timer = setTimeout(() => dismiss(id), 2600);
  timers.set(id, timer);
}

/** App-wide toast feedback controller. */
export const toast = {
  success: (title: string, description?: string) => push(title, "success", description),
  warning: (title: string, description?: string) => push(title, "warning", description),
  danger: (title: string, description?: string) => push(title, "danger", description),
  info: (title: string, description?: string) => push(title, "info", description),
  clear: () => {
    for (const id of Array.from(timers.keys())) dismiss(id);
  },
};

function iconFor(tone: ToastTone): { name: IconName; tone: IconTone } {
  switch (tone) {
    case "success":
      return { name: "circle-check", tone: "success" };
    case "warning":
      return { name: "triangle-alert", tone: "warning" };
    case "danger":
      return { name: "circle-alert", tone: "destructive" };
    case "info":
      return { name: "info", tone: "action" };
  }
}

/**
 * Floating toast viewport mounted once at the window root (`Overlay` + `nsh/base` `ToastStack`).
 * Rendered outside parent flex layout with `pointerEvents: "box-none"` so toasts never shift
 * page layout or leave an empty bottom bar when hidden.
 */
export function ToastViewport() {
  return (
    <If when={activeToasts().length > 0}>
      <Overlay
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: isMobileUI() ? 76 : 20,
          alignItems: "center",
          pointerEvents: "box-none",
        }}
      >
        <BaseToastStack
          placement="bottomCenter"
          motion={{
            duration: motionDuration.base,
            exitDuration: motionDuration.fast,
            expandedGap: 8,
          }}
          style={{
            width: isMobileUI() ? 340 : 360,
            pointerEvents: "box-none",
          }}
        >
          <Each of={activeToasts()} key={(t) => t.id}>
            {(item) => (
              <BaseToast
                accessibilityLabel={item().title}
                onDismissRequest={() => dismiss(item().id)}
                startingClass="opacity-0 translate-y-2 scale-97 motion-reduce:translate-y-0 motion-reduce:scale-100"
                endingClass="opacity-0 translate-y-1 motion-reduce:translate-y-0"
                class="w-full flex-row items-center gap-2.5 rounded-(--radius-lg) border border-border bg-popover px-4 py-3 shadow-xl transition-all duration-150 ease-out motion-reduce:transition-none"
              >
                <Icon
                  name={iconFor(item().tone).name}
                  size="md"
                  tone={iconFor(item().tone).tone}
                />
                <View class="flex-1 gap-0.5">
                  <Text class="text-sm leading-5 font-medium text-popover-foreground">
                    {item().title}
                  </Text>
                  <If when={item().description !== undefined}>
                    <Text class="text-xs leading-4 text-muted-foreground">
                      {item().description}
                    </Text>
                  </If>
                </View>
                <BaseButton
                  accessibilityLabel="Dismiss notification"
                  onPress={() => dismiss(item().id)}
                  class={`size-6 items-center justify-center rounded-(--radius-sm) hover:bg-surface-hover ${colorMotion} ${focusRing}`}
                >
                  <Icon name="close" size="xs" tone="muted" />
                </BaseButton>
              </BaseToast>
            )}
          </Each>
        </BaseToastStack>
      </Overlay>
    </If>
  );
}
