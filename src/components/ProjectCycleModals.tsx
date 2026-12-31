import { platform, signal, Text, View } from "nsh";
import {
  activeLocale,
  activeTemplate,
  currentGlobalShortcut,
  cycleById,
  cycleModal,
  cycles,
  deleteProjectCommand,
  isShortcutsModalOpen,
  issues,
  projectById,
  projectModal,
  projects,
  saveCycleCommand,
  saveProjectCommand,
  setCycleModalOpen,
  setProjectModalOpen,
  setShortcutsModalOpen,
  shiftIsoDate,
  t,
} from "../store";
import {
  Button,
  confirmAction,
  DatePicker,
  Dialog,
  Field,
  Input,
  isMobileUI,
  Kbd,
  ProjectColorPicker,
  resolveProjectColor,
} from "../ui";
import type { MessageKey } from "../i18n";

function ProjectModalBody() {
  const editing = projectModal().editingId
    ? projectById(projectModal().editingId)
    : undefined;
  const nextIndex = projects().length + 1;
  const tpl = activeTemplate();

  const defaultSlot = editing?.colorIndex ?? (nextIndex - 1) % 4;
  const initialColor = resolveProjectColor(editing?.colorHex, defaultSlot);

  const name = signal<string>(editing?.name ?? "");
  const code = signal<string>(editing?.code ?? `P${nextIndex}`);
  const resourceCode = signal<string>(
    editing?.defaultResourceCode ??
      tpl?.allocations[0]?.id ??
      `DEMO-0${nextIndex}`,
  );
  const colorHex = signal<string>(initialColor);
  const error = signal<string | null>(null);

  const submit = () => {
    if (!name().trim()) {
      error.set(t("projectModal.errName"));
      return;
    }
    try {
      saveProjectCommand({
        id: editing?.id ?? null,
        name: name().trim(),
        code: code().trim() || null,
        icon: null,
        colorIndex: defaultSlot,
        colorHex: colorHex().trim(),
        defaultResourceCode: resourceCode().trim(),
        defaultSystem: null,
        budgetMinutes: null,
      });
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async () => {
    if (!editing) return;
    const count = issues().filter((i) => i.projectId === editing.id).length;
    const ok = await confirmAction({
      title: t("projectModal.deleteConfirmTitle", { name: editing.name }),
      description:
        count > 0
          ? t("projects.deleteWithIssuesDesc", { count })
          : t("projects.deleteEmptyDesc"),
      confirmLabel: t("projectModal.deleteConfirmBtn"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) deleteProjectCommand(editing.id);
  };

  return (
    <View class="gap-4">
      <View class={isMobileUI() ? "gap-3.5" : "flex-row gap-3.5"}>
        <Field label={t("projectModal.name")} class="flex-1">
          <Input
            autoFocus
            accessibilityLabel={t("projectModal.name")}
            value={name()}
            maxLength={60}
            testID="project-name-input"
            onChange={(val) => {
              name.set(val);
              error.set(null);
            }}
            onSubmit={submit}
          />
        </Field>
        <Field label={t("projectModal.prefix")} class="w-28">
          <Input
            accessibilityLabel={t("projectModal.prefix")}
            placeholder="PAY"
            value={code()}
            maxLength={8}
            testID="project-code-input"
            onChange={(val) => code.set(val.toUpperCase())}
          />
        </Field>
      </View>

      <Field
        label={t("projectModal.defaultResource")}
        help={
          tpl && tpl.allocations.length > 0
            ? t("projectModal.resourceHelpTpl", {
                list: tpl.allocations.map((a) => a.id).join(", "),
              })
            : undefined
        }
      >
        <Input
          accessibilityLabel={t("projectModal.defaultResource")}
          placeholder={t("projectModal.resourcePlaceholder")}
          value={resourceCode()}
          maxLength={40}
          testID="project-resource-input"
          onChange={(val) => resourceCode.set(val)}
        />
      </Field>

      <Field label={t("projectModal.color")}>
        <ProjectColorPicker
          accessibilityLabel={t("projectModal.color")}
          testID="project-color-picker"
          value={colorHex()}
          onChange={(hex) => colorHex.set(hex)}
        />
      </Field>

      <If when={error()}>
        <Text class="text-xs text-destructive">{error()}</Text>
      </If>

      <View class="flex-row items-center justify-end gap-2 border-t border-border-line pt-3.5">
        <If when={editing !== undefined && projects().length > 1}>
          <Button
            variant="danger"
            size="sm"
            icon="trash"
            label={t("common.delete")}
            class="mr-auto"
            onPress={handleDelete}
          />
        </If>
        <Button
          variant="ghost"
          size="sm"
          label={t("common.cancel")}
          onPress={() => setProjectModalOpen(false)}
        />
        <Button
          variant="primary"
          size="sm"
          label={editing ? t("common.saveChanges") : t("projectModal.createBtn")}
          testID="project-submit-btn"
          onPress={submit}
        />
      </View>
    </View>
  );
}

/** Create / Edit Project Dialog. */
export function ProjectModal() {
  const open = () => projectModal().open;
  const isEdit = () => Boolean(projectModal().editingId);

  return (
    <Dialog
      open={open()}
      onOpenChange={setProjectModalOpen}
      title={isEdit() ? t("projects.edit") : t("projects.new")}
      autoFocus={false}
      testID="project-modal"
    >
      <If when={open()}>
        <ProjectModalBody />
      </If>
    </Dialog>
  );
}

function CycleModalBody() {
  const editing = cycleModal().editingId
    ? cycleById(cycleModal().editingId)
    : undefined;
  const all = cycles();
  const nextNum =
    all.reduce((max, c) => Math.max(max, c.number), 0) + 1;
  const latestEnd =
    all
      .map((c) => c.endDate)
      .sort()
      .at(-1) ?? "2026-12-20";
  const defaultStart = editing?.startDate ?? shiftIsoDate(latestEnd, 1);
  const defaultEnd = editing?.endDate ?? shiftIsoDate(defaultStart, 13);

  const name = signal<string>(editing?.name ?? `Cycle ${nextNum}`);
  const startDate = signal<string>(defaultStart);
  const endDate = signal<string>(defaultEnd);
  const error = signal<string | null>(null);

  const submit = () => {
    try {
      saveCycleCommand({
        id: editing?.id ?? null,
        name: name().trim(),
        startDate: startDate().trim(),
        endDate: endDate().trim(),
      });
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <View class="gap-4">
      <Field label={t("cycleModal.name")}>
        <Input
          autoFocus
          accessibilityLabel={t("cycleModal.name")}
          value={name()}
          maxLength={40}
          testID="cycle-name-input"
          onChange={(val) => {
            name.set(val);
            error.set(null);
          }}
          onSubmit={submit}
        />
      </Field>

      <View class={isMobileUI() ? "gap-3.5" : "flex-row gap-3.5"}>
        <Field label={t("cycleModal.startDate")} class="flex-1 min-w-0">
          <DatePicker
            accessibilityLabel={t("cycleModal.startDate")}
            placeholder="YYYY-MM-DD"
            locale={activeLocale()}
            value={startDate()}
            testID="cycle-start-date-picker"
            onChange={(val) => {
              startDate.set(val);
              if (endDate() && val > endDate()) {
                endDate.set(shiftIsoDate(val, 13));
              }
              error.set(null);
            }}
          />
        </Field>
        <Field label={t("cycleModal.endDate")} class="flex-1 min-w-0">
          <DatePicker
            accessibilityLabel={t("cycleModal.endDate")}
            placeholder="YYYY-MM-DD"
            locale={activeLocale()}
            value={endDate()}
            disabledMatcher={startDate() ? { before: startDate() } : null}
            testID="cycle-end-date-picker"
            onChange={(val) => {
              endDate.set(val);
              error.set(null);
            }}
          />
        </Field>
      </View>

      <If when={error()}>
        <Text class="text-xs text-destructive">{error()}</Text>
      </If>

      <View class="flex-row items-center justify-end gap-2 border-t border-border-line pt-3.5">
        <Button
          variant="ghost"
          size="sm"
          label={t("common.cancel")}
          onPress={() => setCycleModalOpen(false)}
        />
        <Button
          variant="primary"
          size="sm"
          label={editing ? t("common.saveChanges") : t("cycleModal.createBtn")}
          onPress={submit}
        />
      </View>
    </View>
  );
}

/** Create / Edit Iteration Cycle Dialog. */
export function CycleModal() {
  const open = () => cycleModal().open;
  const isEdit = () => Boolean(cycleModal().editingId);

  return (
    <Dialog
      open={open()}
      onOpenChange={setCycleModalOpen}
      title={isEdit() ? t("cycles.edit") : t("cycles.new")}
      autoFocus={false}
    >
      <If when={open()}>
        <CycleModalBody />
      </If>
    </Dialog>
  );
}

function formatGlobalShortcutDisplay(): string {
  const sc = currentGlobalShortcut();
  const mac = platform.os === "macos";
  if (sc === "mod+shift+l") return mac ? "⇧ ⌘ L" : "Ctrl+Shift+L";
  if (sc === "alt+space") return mac ? "⌥ Space" : "Alt+Space";
  if (sc === "ctrl+alt+l") return mac ? "⌃ ⌥ L" : "Ctrl+Alt+L";
  return t("prefs.globalShortcutOff");
}

const SHORTCUT_ROW_KEYS: Array<[MessageKey, string]> = [
  ["shortcuts.search", "⌘ K"],
  ["shortcuts.newIssue", "C"],
  ["shortcuts.newIdea", "N"],
  ["shortcuts.newLog", "L"],
  ["shortcuts.timesheet", "T"],
  ["shortcuts.switchViews", "⌘ 1–5"],
  ["shortcuts.toggleSidebar", "⌘ B"],
  ["shortcuts.moveCard", "⌥ ↑↓←→"],
  ["shortcuts.preferences", "⌘ ,"],
  ["shortcuts.templateStorage", "⇧ ⌘ ,"],
  ["shortcuts.submit", "⌘ ↵"],
  ["shortcuts.close", "Esc"],
];

/** Centralized keyboard shortcuts reference dialog opened from the sidebar Command icon. */
export function ShortcutsModal() {
  const rows = (): Array<[MessageKey, string]> => [
    ["shortcuts.globalQuickLog", formatGlobalShortcutDisplay()],
    ...SHORTCUT_ROW_KEYS,
  ];

  return (
    <Dialog
      open={isShortcutsModalOpen()}
      onOpenChange={setShortcutsModalOpen}
      title={t("shortcuts.title")}
      testID="shortcuts-modal"
      footer={
        isMobileUI() ? undefined : (
          <Button
            variant="outline"
            size="sm"
            label={t("common.close")}
            testID="shortcuts-close-btn"
            onPress={() => setShortcutsModalOpen(false)}
          />
        )
      }
    >
      <View class="overflow-hidden rounded-(--radius-lg) border border-border-line bg-card">
        <Each of={rows()} key={(row) => row[0]}>
          {(row, idx) => (
            <View
              class={`flex-row items-center justify-between px-3.5 py-2.5 ${
                idx() > 0 ? "border-t border-border-subtle" : ""
              }`}
            >
              <Text class="text-sm text-foreground">{t(row()[0])}</Text>
              <Kbd keys={row()[1]} />
            </View>
          )}
        </Each>
      </View>
    </Dialog>
  );
}
