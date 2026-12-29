import type { JSX } from "nsh";
import {
  ResizablePanel as BaseResizablePanel,
  ResizablePanelGroup as BaseResizablePanelGroup,
  type Axis,
} from "nsh/base";

export interface ResizablePanelGroupProps {
  /** Layout and resize axis (`"horizontal"` side by side, `"vertical"` stacked). */
  axis?: Axis;
  /** Disables dragging on all handles (locked layout). */
  disabled?: boolean;
  /** Accessible name announced for each resize handle. */
  handleAccessibilityLabel?: string;
  /** Fires when a drag, keyboard step, or accessibility action updates visible panel sizes. */
  onResize?: (event: { sizes: number[] }) => void;
  /** Layout classes on the outer group container. */
  class?: string;
  testID?: string;
  /** Direct `ResizablePanel` children. */
  children?: JSX.Element;
}

export interface ResizablePanelProps {
  /** Preferred size along the group's axis in points (within `minSize..maxSize`). */
  size?: number | null;
  /** Minimum size in points. */
  minSize?: number;
  /** Maximum size in points. */
  maxSize?: number | null;
  /** Keeps its size when the group shrinks below the sum of panel sizes. */
  fixed?: boolean;
  /** When `false`, collapses the panel to 0 and hides its adjacent handle. */
  visible?: boolean;
  /** Fires when a user action changes this panel's size. */
  onResize?: (event: { size: number }) => void;
  /** Layout classes on the panel surface. */
  class?: string;
  testID?: string;
  children?: JSX.Element;
}

const HANDLE_INDICATOR_CLASS =
  "bg-border-line transition-colors duration-150 ease-out group-hover:bg-ring group-focus-visible:bg-ring group-active:bg-primary motion-reduce:transition-none";

const HANDLE_THUMB_CLASS =
  "h-9 w-[3px] rounded-(--radius-full) bg-ring opacity-0 scale-y-50 transition-all duration-150 ease-out group-hover:opacity-60 group-hover:scale-y-75 group-focus-visible:opacity-60 group-focus-visible:scale-y-75 group-active:bg-primary group-active:opacity-100 group-active:scale-y-100 motion-reduce:transition-none motion-reduce:scale-y-100";

/**
 * Resizable split-pane container built on `nsh/base` `ResizablePanelGroup`.
 * Draws a 1pt semantic hairline at rest that highlights with a centered grip on hover, focus, and drag.
 */
export function ResizablePanelGroup(props: ResizablePanelGroupProps) {
  return (
    <BaseResizablePanelGroup
      axis={props.axis ?? "horizontal"}
      disabled={props.disabled}
      handleAccessibilityLabel={props.handleAccessibilityLabel}
      handleClass={HANDLE_INDICATOR_CLASS}
      handleThumbClass={HANDLE_THUMB_CLASS}
      onResize={props.onResize}
      testID={props.testID}
      class={props.class}
    >
      {props.children}
    </BaseResizablePanelGroup>
  );
}

/** Direct child panel of `ResizablePanelGroup` built on `nsh/base` `ResizablePanel`. */
export function ResizablePanel(props: ResizablePanelProps) {
  return (
    <BaseResizablePanel
      size={props.size}
      minSize={props.minSize}
      maxSize={props.maxSize}
      fixed={props.fixed}
      visible={props.visible}
      onResize={props.onResize}
      testID={props.testID}
      class={props.class}
    >
      {props.children}
    </BaseResizablePanel>
  );
}
