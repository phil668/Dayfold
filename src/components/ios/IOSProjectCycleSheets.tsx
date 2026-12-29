import { signal, Text, token, View, type Tokens } from "nsh";
import { Button as BaseButton, Input as BaseInput } from "nsh/base";
import {
  activeTemplate,
  cycleById,
  cycleModal,
  cycles,
  deleteProjectCommand,
  issues,
  projectById,
  projectModal,
  projects,
  saveCycleCommand,
  saveProjectCommand,
  setCycleModalOpen,
  setProjectModalOpen,
  shiftIsoDate,
  t,
} from "../../store";
import { confirmAction, Icon, resolveProjectColor } from "../../ui";
import { notifyHaptic, selectionHaptic } from "../../ui/platform";
import {
  IOSDatePickerSheet,
  IOSGroupedRow,
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSModalSheet,
} from "../../ui/ios";

const IOS_COLOR_TOKENS: ReadonlyArray<keyof Tokens> = [
  "project-1",
  "project-2",
  "project-3",
  "project-4",
  "project-5",
  "project-6",
  "project-7",
  "project-8",
];

function IOSProjectFormBody(props: {
  onBind: (actions: { submit: () => void; isDirty: () => boolean }) => void;
}) {
  const editing = projectModal().editingId
    ? projectById(projectModal().editingId)
    : undefined;
  const nextIndex = projects().length + 1;
  const tpl = activeTemplate();

  const defaultSlot = editing?.colorIndex ?? (nextIndex - 1) % 4;
  const initialColor = resolveProjectColor(editing?.colorHex, defaultSlot);
  const initialName = editing?.name ?? "";

  const name = signal<string>(initialName);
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
      notifyHaptic("error");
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
      notifyHaptic("success");
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
      notifyHaptic("error");
    }
  };

  props.onBind({
    submit,
    isDirty: () => name() !== initialName,
  });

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
    if (ok) {
      notifyHaptic("warning");
      deleteProjectCommand(editing.id);
    }
  };

  return (
    <View class="gap-5">
      <IOSGroupedSection elevated>
        <View class="px-4 py-3 gap-1">
          <Text class="text-[13px] font-medium text-ios-label-secondary">
            {t("projectModal.name")}
          </Text>
          <BaseInput
            value={name()}
            onChange={({ value }) => {
              name.set(value);
              error.set(null);
            }}
            autoFocus={!editing}
            maxLength={60}
            placeholder={t("projectModal.namePlaceholder")}
            accessibilityLabel={t("projectModal.name")}
            testID="project-name-input"
            class="min-h-[36px] w-full bg-transparent p-0 text-[17px] leading-[22px] text-ios-label placeholder:text-ios-label-tertiary"
          />
          <If when={error() !== null}>
            <Text class="pt-1 text-[13px] text-destructive">{error()}</Text>
          </If>
        </View>

        <IOSInsetSeparator insetLeft={16} />

        <View class="flex-row items-center justify-between gap-3 px-4 py-3 min-h-[44px]">
          <Text class="text-[17px] text-ios-label">
            {t("projectModal.prefix")}
          </Text>
          <BaseInput
            value={code()}
            onChange={({ value }) => code.set(value.toUpperCase())}
            maxLength={8}
            placeholder="PAY"
            accessibilityLabel={t("projectModal.prefix")}
            testID="project-code-input"
            class="w-28 bg-transparent p-0 text-right font-mono text-[17px] text-ios-label placeholder:text-ios-label-tertiary"
          />
        </View>

        <IOSInsetSeparator insetLeft={16} />

        <View class="px-4 py-3 gap-1">
          <Text class="text-[13px] font-medium text-ios-label-secondary">
            {t("projectModal.defaultResource")}
          </Text>
          <BaseInput
            value={resourceCode()}
            onChange={({ value }) => resourceCode.set(value)}
            maxLength={40}
            placeholder={t("projectModal.resourcePlaceholder")}
            accessibilityLabel={t("projectModal.defaultResource")}
            testID="project-resource-input"
            class="min-h-[36px] w-full bg-transparent p-0 font-mono text-[16px] text-ios-label placeholder:text-ios-label-tertiary"
          />
        </View>
      </IOSGroupedSection>

      {/* Curated Color Swatches */}
      <IOSGroupedSection
        header={t("projectModal.color")}
        footer={
          tpl && tpl.allocations.length > 0
            ? t("projectModal.resourceHelpTpl", {
                list: tpl.allocations.map((a) => a.id).join(", "),
              })
            : undefined
        }
        elevated
      >
        <View class="flex-row flex-wrap items-center justify-between gap-3 px-4 py-4">
          <Each of={[...IOS_COLOR_TOKENS]} key={(k) => k}>
            {(tok) => {
              const hex = () => token(tok()) as string;
              const selected = () =>
                colorHex().toLowerCase() === hex().toLowerCase();
              return (
                <BaseButton
                  accessibilityLabel={tok()}
                  onPress={() => {
                    selectionHaptic();
                    colorHex.set(hex());
                  }}
                  class="size-[44px] items-center justify-center rounded-(--radius-full)"
                >
                  <View
                    class="size-[32px] items-center justify-center rounded-(--radius-full)"
                    style={{ backgroundColor: hex() }}
                  >
                    <If when={selected()}>
                      <Icon name="check" size="sm" tone="primary-foreground" />
                    </If>
                  </View>
                </BaseButton>
              );
            }}
          </Each>
        </View>
      </IOSGroupedSection>

      <If when={editing !== undefined && projects().length > 1}>
        <IOSGroupedSection elevated>
          <IOSGroupedRow
            label={t("common.delete")}
            labelTone="destructive"
            leading={<Icon name="trash" size="sm" tone="destructive" />}
            onPress={() => {
              void handleDelete();
            }}
          />
        </IOSGroupedSection>
      </If>
    </View>
  );
}

/** Native iOS pageSheet / formSheet for creating or editing a Project. */
export function IOSProjectSheet() {
  const open = () => projectModal().open;
  const isEdit = () => Boolean(projectModal().editingId);

  const actionsRef = signal<{ submit: () => void; isDirty: () => boolean } | null>(
    null,
  );

  return (
    <IOSModalSheet
      open={open()}
      onOpenChange={(next) => {
        if (!next) actionsRef.set(null);
        setProjectModalOpen(next);
      }}
      title={isEdit() ? t("projects.edit") : t("projects.new")}
      cancelLabel={t("common.cancel")}
      primaryLabel={isEdit() ? t("ios.save") : t("ios.create")}
      primaryTestID="project-submit-btn"
      onPrimary={() => actionsRef()?.submit()}
      isDirty={open() ? (actionsRef()?.isDirty() ?? false) : false}
      discardTitle={t("ios.discardTitle")}
      discardLabel={t("ios.discardBtn")}
      keepEditingLabel={t("ios.keepEditing")}
      detents={["large"]}
      testID="project-modal"
    >
      <If when={open()}>
        <IOSProjectFormBody onBind={(actions) => actionsRef.set(actions)} />
      </If>
    </IOSModalSheet>
  );
}

function IOSCycleFormBody(props: {
  onBind: (actions: { submit: () => void; isDirty: () => boolean }) => void;
}) {
  const editing = cycleModal().editingId
    ? cycleById(cycleModal().editingId)
    : undefined;
  const all = cycles();
  const nextNum = all.reduce((max, c) => Math.max(max, c.number), 0) + 1;
  const latestEnd =
    all
      .map((c) => c.endDate)
      .sort()
      .at(-1) ?? "2026-12-20";
  const defaultStart = editing?.startDate ?? shiftIsoDate(latestEnd, 1);
  const defaultEnd = editing?.endDate ?? shiftIsoDate(defaultStart, 13);

  const initialName = editing?.name ?? `Cycle ${nextNum}`;
  const name = signal<string>(initialName);
  const startDate = signal<string>(defaultStart);
  const endDate = signal<string>(defaultEnd);
  const error = signal<string | null>(null);
  const pickingField = signal<"start" | "end" | null>(null);

  const submit = () => {
    try {
      saveCycleCommand({
        id: editing?.id ?? null,
        name: name().trim(),
        startDate: startDate().trim(),
        endDate: endDate().trim(),
      });
      notifyHaptic("success");
    } catch (err) {
      error.set(err instanceof Error ? err.message : String(err));
      notifyHaptic("error");
    }
  };

  props.onBind({
    submit,
    isDirty: () =>
      name() !== initialName ||
      startDate() !== defaultStart ||
      endDate() !== defaultEnd,
  });

  return (
    <View class="gap-5">
      <IOSGroupedSection elevated>
        <View class="px-4 py-3 gap-1">
          <Text class="text-[13px] font-medium text-ios-label-secondary">
            {t("cycleModal.name")}
          </Text>
          <BaseInput
            value={name()}
            onChange={({ value }) => {
              name.set(value);
              error.set(null);
            }}
            autoFocus={!editing}
            maxLength={40}
            accessibilityLabel={t("cycleModal.name")}
            testID="cycle-name-input"
            class="min-h-[36px] w-full bg-transparent p-0 text-[17px] text-ios-label"
          />
        </View>
      </IOSGroupedSection>

      <IOSGroupedSection elevated>
        <IOSGroupedRow
          label={t("cycleModal.startDate")}
          value={startDate()}
          leading={<Icon name="calendar-days" size="sm" tone="action" />}
          chevron
          separator
          testID="cycle-start-date-picker"
          onPress={() => pickingField.set("start")}
        />
        <IOSGroupedRow
          label={t("cycleModal.endDate")}
          value={endDate()}
          leading={<Icon name="calendar-days" size="sm" tone="action" />}
          chevron
          testID="cycle-end-date-picker"
          onPress={() => pickingField.set("end")}
        />
      </IOSGroupedSection>

      <If when={error() !== null}>
        <Text class="px-5 text-[13px] text-destructive">{error()}</Text>
      </If>

      <IOSDatePickerSheet
        open={pickingField() !== null}
        onOpenChange={(next) => {
          if (!next) pickingField.set(null);
        }}
        title={
          pickingField() === "start"
            ? t("cycleModal.startDate")
            : t("cycleModal.endDate")
        }
        value={pickingField() === "start" ? startDate() : endDate()}
        minDate={pickingField() === "end" ? startDate() : null}
        onSelect={(iso) => {
          if (pickingField() === "start") {
            startDate.set(iso);
            if (endDate() && iso > endDate()) {
              endDate.set(shiftIsoDate(iso, 13));
            }
          } else {
            endDate.set(iso);
          }
          error.set(null);
        }}
      />
    </View>
  );
}

/** Native iOS pageSheet / formSheet for creating or editing a Cycle. */
export function IOSCycleSheet() {
  const open = () => cycleModal().open;
  const isEdit = () => Boolean(cycleModal().editingId);

  const actionsRef = signal<{ submit: () => void; isDirty: () => boolean } | null>(
    null,
  );

  return (
    <IOSModalSheet
      open={open()}
      onOpenChange={(next) => {
        if (!next) actionsRef.set(null);
        setCycleModalOpen(next);
      }}
      title={isEdit() ? t("cycles.edit") : t("cycles.new")}
      cancelLabel={t("common.cancel")}
      primaryLabel={isEdit() ? t("ios.save") : t("ios.create")}
      onPrimary={() => actionsRef()?.submit()}
      isDirty={open() ? (actionsRef()?.isDirty() ?? false) : false}
      discardTitle={t("ios.discardTitle")}
      discardLabel={t("ios.discardBtn")}
      keepEditingLabel={t("ios.keepEditing")}
      detents={["medium", "large"]}
      defaultDetent="medium"
    >
      <If when={open()}>
        <IOSCycleFormBody onBind={(actions) => actionsRef.set(actions)} />
      </If>
    </IOSModalSheet>
  );
}
