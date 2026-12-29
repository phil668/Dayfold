import { View, Text, type ContextMenuEvent, type JSX, type KeyEvent } from "nsh";
import { colorMotion } from "./motion";
import { isMobileUI } from "./platform";

export type DropEdge = "before" | "after" | null;

/**
 * Crisp horizontal insertion indicator rendered during drag-and-drop.
 * Uses absolute positioning on top/bottom edges so hovering across cards never causes layout jitter.
 */
export function DropInsertionLine(props: {
  position: "top" | "bottom" | "inline";
  testID?: string;
}) {
  const posClass = () => {
    if (props.position === "top") return "absolute -top-1.5 left-0 right-0 z-10";
    if (props.position === "bottom") return "absolute -bottom-1.5 left-0 right-0 z-10";
    return "w-full py-0.5";
  };

  return (
    <View
      testID={props.testID}
      accessibilityElementsHidden
      class={`flex-row items-center ${posClass()}`}
      style={{ pointerEvents: "none" }}
    >
      <View class="size-1.5 rounded-(--radius-full) bg-ring" />
      <View class="h-0.5 flex-1 rounded-(--radius-full) bg-ring" />
    </View>
  );
}

/** Floating lifted card preview that follows the pointer natively while dragging. */
export function DragPreviewCard(props: { testID?: string; children: JSX.Element }) {
  return (
    <View
      testID={props.testID}
      accessibilityElementsHidden
      class="w-72 gap-2 rounded-(--radius) border border-ring bg-popover p-3 opacity-95 shadow-lg"
      style={{ pointerEvents: "none" }}
    >
      {props.children}
    </View>
  );
}

/** Draggable & droppable Kanban card surface with native `data-dragging:` ghosting and insertion line. */
export function DragCardSurface(props: {
  dragValue: unknown;
  dragPreview?: JSX.Element;
  dropEdge?: DropEdge;
  testID?: string;
  indicatorTestID?: string;
  onDragEnter?: (e: { value: unknown }) => void;
  onDragOver?: (e: { value: unknown; x: number; y: number; width: number; height: number }) => void;
  onDragLeave?: (e: { value: unknown }) => void;
  onDrop?: (e: { value: unknown; x: number; y: number; width: number; height: number }) => void;
  onContextMenu?: (e: ContextMenuEvent) => void;
  onKeyDown?: (e: KeyEvent) => void;
  children: JSX.Element;
}) {
  return (
    <View
      testID={props.testID}
      dragValue={props.dragValue}
      dragPreview={props.dragPreview}
      onDragEnter={props.onDragEnter}
      onDragOver={props.onDragOver}
      onDragLeave={props.onDragLeave}
      onDrop={props.onDrop}
      onContextMenu={props.onContextMenu}
      onKeyDown={props.onKeyDown}
      class={`group relative rounded-(--radius) border border-border-line bg-card ${colorMotion} data-dragging:opacity-40 data-dragging:border-dashed data-dragging:border-ring/70`}
      style={!isMobileUI() ? { cursor: "grab" } : undefined}
    >
      <If when={props.dropEdge === "before"}>
        <DropInsertionLine position="top" testID={props.indicatorTestID} />
      </If>
      {props.children}
      <If when={props.dropEdge === "after"}>
        <DropInsertionLine position="bottom" testID={props.indicatorTestID} />
      </If>
    </View>
  );
}

/**
 * Kanban column drop container.
 * Uses concentric outer radius (`--radius-lg` = 12pt) around `p-1` (4pt) and inner `--radius` (8pt) cards.
 */
export function BoardColumnSurface(props: {
  activeDrop?: boolean;
  testID?: string;
  onDragEnter?: (e: { value: unknown }) => void;
  onDragOver?: (e: { value: unknown; x: number; y: number; width: number; height: number }) => void;
  onDragLeave?: (e: { value: unknown }) => void;
  onDrop?: (e: { value: unknown; x: number; y: number; width: number; height: number }) => void;
  children: JSX.Element;
}) {
  return (
    <View
      testID={props.testID}
      onDragEnter={props.onDragEnter}
      onDragOver={props.onDragOver}
      onDragLeave={props.onDragLeave}
      onDrop={props.onDrop}
      class={`flex-1 min-w-0 min-h-48 gap-2 rounded-(--radius-lg) border p-1 ${colorMotion} ${
        props.activeDrop
          ? "border-ring/50 bg-primary-light/35"
          : "border-transparent bg-transparent"
      }`}
    >
      {props.children}
    </View>
  );
}

/** Dashed drop target placeholder displayed inside empty Kanban columns. */
export function EmptyColumnDropZone(props: {
  label: string;
  activeLabel: string;
  activeDrop: boolean;
}) {
  return (
    <View
      class={`min-h-24 items-center justify-center rounded-(--radius) border border-dashed px-3 py-6 ${colorMotion} ${
        props.activeDrop
          ? "border-ring/60 bg-card/80"
          : "border-border-subtle bg-transparent"
      }`}
    >
      <Text
        class={`text-xs ${
          props.activeDrop ? "font-medium text-action" : "text-text-tertiary"
        }`}
      >
        {props.activeDrop ? props.activeLabel : props.label}
      </Text>
    </View>
  );
}
