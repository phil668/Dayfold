import { signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import {
  activateTemplateCommand,
  activeTemplate,
  allTemplates,
  clearWorkspaceToEmpty,
  currentMonth,
  dismissTemplateAdvisory,
  executeMonthExport,
  exportHistory,
  formatHours,
  isPreviewModalOpen,
  isTemplateAdvisoryDismissed,
  isTemplateModalOpen,
  lastBackupDate,
  lastExport,
  mapAllProjectsToResourceCommand,
  mapProjectToResourceCommand,
  monthPreview,
  openEditLogModal,
  openTemplateModal,
  pickAndImportTemplate,
  projects,
  resetToDemoWorkspace,
  setPreviewModalOpen,
  setTemplateModalOpen,
  storageDir,
  t,
  tBackend,
  toggleProblemOnly,
} from "../../store";
import { Badge, Callout, colorMotion, confirmAction, Icon, ProjectDot } from "../../ui";
import { notifyHaptic, selectionHaptic } from "../../ui/platform";
import {
  IOSGroupedRow,
  IOSGroupedSection,
  IOSInsetSeparator,
  IOSModalSheet,
  IOSPickerSheet,
  IOSSegmentedControl,
  IOSSwitch,
} from "../../ui/ios";

/** Native iOS pageSheet for Previewing and Exporting the monthly `.xlsm` Timesheet. */
export function IOSPreviewExportSheet() {
  const preview = () => monthPreview();
  const group = signal<"result" | "info">("result");
  const exporting = signal<boolean>(false);

  const firstProblemRow = () =>
    preview().rows.find((r) => r.blockingErrors.length > 0);
  const firstSplitRow = () => preview().rows.find((r) => r.partCount > 1);

  const handlePrimary = () => {
    const p = preview();
    if (!activeTemplate()) {
      openTemplateModal();
      return;
    }
    if (p.blockingLogCount > 0) {
      setPreviewModalOpen(false);
      if (firstProblemRow()) {
        openEditLogModal(firstProblemRow()!.logId);
      } else {
        toggleProblemOnly();
      }
      return;
    }
    if (!p.canExport || exporting()) return;
    exporting.set(true);
    try {
      const rec = executeMonthExport(null);
      if (rec) notifyHaptic("success");
    } finally {
      exporting.set(false);
    }
  };

  const primaryLabel = () => {
    if (preview().rows.length === 0) return undefined;
    if (!activeTemplate()) return undefined;
    if (preview().blockingLogCount > 0) return t("preview.goFix");
    return exporting() ? t("preview.writing") : t("ios.export");
  };

  return (
    <IOSModalSheet
      open={isPreviewModalOpen()}
      onOpenChange={setPreviewModalOpen}
      title={t("preview.title")}
      cancelLabel={t("common.close")}
      primaryLabel={primaryLabel()}
      primaryDisabled={exporting()}
      primaryTestID="preview-export-commit-btn"
      onPrimary={handlePrimary}
      detents={["large"]}
      testID="preview-export-dialog"
    >
      <If when={isPreviewModalOpen()}>
        <View class="gap-5">
          <If
            when={preview().rows.length > 0}
            else={
              <View class="items-center justify-center gap-2 px-6 py-12">
                <Icon name="calendar-days" size="xl" tone="tertiary" />
                <Text class="text-[16px] font-medium text-ios-label-secondary">
                  {t("preview.emptyTitle")}
                </Text>
              </View>
            }
          >
            {/* Export Success Banner */}
            <If when={lastExport()}>
              {(rec) => (
                <View class="px-4">
                  <Callout
                    tone="success"
                    icon="file-check"
                    title={t("preview.exportedTitle", {
                      rows: rec().rowCount,
                      hours: formatHours(rec().totalMinutes),
                    })}
                    description={rec().outputPath}
                  />
                </View>
              )}
            </If>

            {/* Summary Card */}
            <IOSGroupedSection elevated>
              <View class="gap-2.5 p-4">
                <View class="flex-row items-center gap-2">
                  <Icon name="file-spreadsheet" size="md" tone="success" />
                  <Text class="text-[17px] font-semibold text-ios-label">
                    {`Timesheet · ${currentMonth().replace("-", "")}`}
                  </Text>
                </View>
                <View class="flex-row flex-wrap items-center gap-2">
                  <Badge
                    label={t("preview.rawCount", { count: preview().logCount })}
                  />
                  <Badge
                    label={t("preview.writeRows", {
                      count: preview().exportRowCount,
                    })}
                    tone="action"
                  />
                  <Badge label={formatHours(preview().totalMinutes)} />
                </View>
                <Text class="text-[13px] text-ios-label-secondary tabular-nums">
                  {t("preview.targetRange", {
                    start: preview().startExcelRow,
                    end: preview().startExcelRow + preview().exportRowCount - 1,
                  })}
                </Text>
              </View>
            </IOSGroupedSection>

            {/* Split / Blocker Advisories */}
            <If when={firstSplitRow() !== undefined}>
              <View class="px-4">
                <Callout
                  tone="info"
                  icon="table-2"
                  title={t("preview.splitTitle", {
                    id: firstSplitRow()!.issueIdentifier,
                  })}
                />
              </View>
            </If>

            <If when={!preview().canExport && Boolean(preview().exportBlocker)}>
              <View class="px-4">
                <Callout
                  tone="warning"
                  title={tBackend(preview().exportBlocker!)}
                  actionLabel={
                    !activeTemplate()
                      ? t("preview.goImport")
                      : firstProblemRow()
                        ? t("preview.goFix")
                        : undefined
                  }
                  onAction={
                    !activeTemplate()
                      ? openTemplateModal
                      : firstProblemRow()
                        ? () => openEditLogModal(firstProblemRow()!.logId)
                        : undefined
                  }
                />
              </View>
            </If>

            {/* Column group switcher */}
            <View class="px-4">
              <IOSSegmentedControl
                accessibilityLabel={t("preview.title")}
                cancelLabel={t("common.cancel")}
                value={group()}
                onChange={(v) => group.set(v as "result" | "info")}
                options={[
                  { value: "result", label: t("preview.segResult") },
                  { value: "info", label: t("preview.segInfo") },
                ]}
              />
            </View>

            {/* Preview Rows */}
            <IOSGroupedSection elevated>
              <Each
                of={preview().rows}
                key={(r) => `${r.logId}-${r.partIndex}`}
              >
                {(row, idx) => (
                  <View>
                    <BaseButton
                      accessibilityLabel={`${row().excelRow} ${row().issueIdentifier}`}
                      onPress={() => openEditLogModal(row().logId)}
                      class={`w-full items-stretch px-4 py-3 active:bg-ios-row-active ${colorMotion}`}
                    >
                      <If
                        when={group() === "result"}
                        else={
                          <View class="w-full flex-row items-center justify-between gap-3">
                            <Text class="font-mono text-[14px] text-ios-label tabular-nums">
                              {row().colHDate}
                            </Text>
                            <View class="flex-1 min-w-0 items-end gap-0.5">
                              <Text class="truncate font-mono text-[14px] text-ios-label">
                                {row().colIResource || t("preview.leaveBlank")}
                              </Text>
                              <Text class="truncate text-[13px] text-ios-label-secondary">
                                {row().colSWorkType}
                              </Text>
                            </View>
                          </View>
                        }
                      >
                        <View class="w-full flex-row items-start justify-between gap-3">
                          <View class="flex-1 min-w-0 gap-1">
                            <Text class="text-[15px] leading-[20px] font-medium text-ios-label">
                              {row().colTActivity}
                            </Text>
                            <Text
                              class={`text-[13px] leading-[18px] ${
                                row().colUDeliverable
                                  ? "text-ios-label-secondary"
                                  : "text-warning font-medium"
                              }`}
                            >
                              {row().colUDeliverable || t("preview.clickToFill")}
                            </Text>
                          </View>
                          <Text class="text-[15px] font-semibold text-action tabular-nums">
                            {`${row().colVHoursText} h`}
                          </Text>
                        </View>
                      </If>
                    </BaseButton>
                    <If when={idx() < preview().rows.length - 1}>
                      <IOSInsetSeparator insetLeft={16} />
                    </If>
                  </View>
                )}
              </Each>
            </IOSGroupedSection>
          </If>
        </View>
      </If>
    </IOSModalSheet>
  );
}

/** Native iOS pageSheet for PM `.xlsm` Template Management, Resource Allocation Mapping & Storage. */
export function IOSTemplateInspectorSheet() {
  const syncMonthOnMap = signal<boolean>(true);
  const templateSwitchOpen = signal<boolean>(false);
  const mappingProjectId = signal<string | null>(null);
  const tpl = () => activeTemplate();

  const mappingProject = () =>
    mappingProjectId()
      ? projects().find((p) => p.id === mappingProjectId())
      : undefined;

  const handleResetDemo = async () => {
    const ok = await confirmAction({
      title: t("template.resetConfirmTitle"),
      description: t("template.resetConfirmDesc"),
      confirmLabel: t("template.resetConfirmBtn"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) resetToDemoWorkspace();
  };

  const handleClearEmpty = async () => {
    const ok = await confirmAction({
      title: t("template.clearConfirmTitle"),
      description: t("template.clearConfirmDesc"),
      confirmLabel: t("template.clearConfirmBtn"),
      cancelLabel: t("common.cancel"),
      destructive: true,
    });
    if (ok) clearWorkspaceToEmpty();
  };

  return (
    <IOSModalSheet
      open={isTemplateModalOpen()}
      onOpenChange={setTemplateModalOpen}
      title={t("template.title")}
      cancelLabel={t("common.done")}
      detents={["large"]}
      testID="template-inspector-dialog"
    >
      <If when={isTemplateModalOpen()}>
        <View class="gap-5">
          {/* Import & Version Switch */}
          <IOSGroupedSection header={t("template.cardTitle")} elevated>
            <IOSGroupedRow
              label={t("template.pickFile")}
              labelTone="action"
              leading={<Icon name="upload" size="md" tone="action" />}
              chevron
              separator={allTemplates().length > 1}
              testID="pick-xlsm-btn"
              onPress={() => {
                void pickAndImportTemplate();
              }}
            />
            <If when={allTemplates().length > 1}>
              <IOSGroupedRow
                label={t("template.switchVersionAria")}
                value={tpl()?.fileName ?? ""}
                chevron
                onPress={() => templateSwitchOpen.set(true)}
              />
            </If>
          </IOSGroupedSection>

          {/* Active Template Details */}
          <If when={tpl()}>
            {(cur) => (
              <View class="gap-5">
                <IOSGroupedSection elevated>
                  <IOSGroupedRow
                    label={t("template.staffBadge", {
                      id: cur().staffId,
                      name: cur().staffName ? ` · ${cur().staffName}` : "",
                    })}
                    subtitle={t("template.monthsBadge", {
                      from: cur().months[0] ?? "",
                      to: cur().months[cur().months.length - 1] ?? "",
                    })}
                    leading={<Icon name="file-check" size="md" tone="success" />}
                    separator
                  />
                  <IOSGroupedRow
                    label={t("template.syncMonthCheckbox", {
                      month: currentMonth(),
                    })}
                    trailing={
                      <IOSSwitch
                        checked={syncMonthOnMap()}
                        accessibilityLabel={t("template.syncMonthCheckbox", {
                          month: currentMonth(),
                        })}
                        onChange={syncMonthOnMap.set}
                      />
                    }
                  />
                </IOSGroupedSection>

                {/* Advisories */}
                <If
                  when={cur().advisories.some(
                    (msg) => !isTemplateAdvisoryDismissed(cur().id, msg),
                  )}
                >
                  <View class="gap-2 px-4">
                    <Each
                      of={cur().advisories.filter(
                        (msg) => !isTemplateAdvisoryDismissed(cur().id, msg),
                      )}
                      key={(msg) => msg}
                    >
                      {(msg) => (
                        <Callout
                          tone="warning"
                          title={tBackend(msg())}
                          onDismiss={() => dismissTemplateAdvisory(cur().id, msg())}
                          dismissLabel={t("common.close")}
                        />
                      )}
                    </Each>
                  </View>
                </If>

                {/* My Assigned Allocations */}
                <IOSGroupedSection
                  header={t("template.myAllocations", {
                    count: cur().allocations.length,
                  })}
                  elevated
                >
                  <If
                    when={cur().allocations.length > 0}
                    else={
                      <View class="p-4">
                        <Text class="text-[14px] text-destructive">
                          {t("template.noAllocationsForStaff", {
                            id: cur().staffId,
                          })}
                        </Text>
                      </View>
                    }
                  >
                    <Each of={cur().allocations} key={(a) => a.id}>
                      {(alloc, idx) => (
                        <IOSGroupedRow
                          label={`${alloc().id} · ${alloc().projectName}`}
                          subtitle={`${t("template.validity", {
                            from: alloc().fromDate,
                            to: alloc().toDate,
                          })} · ${t("template.capacity", {
                            hours: formatHours(alloc().capacityMinutes),
                          })}`}
                          value={t("template.mapAllBtn")}
                          valueTone="action"
                          separator={idx() < cur().allocations.length - 1}
                          onPress={() => {
                            selectionHaptic();
                            mapAllProjectsToResourceCommand(
                              alloc().id,
                              "",
                              syncMonthOnMap(),
                            );
                          }}
                        />
                      )}
                    </Each>
                  </If>
                </IOSGroupedSection>

                {/* Per-Project Mapping */}
                <If when={projects().length > 0 && cur().allocations.length > 0}>
                  <IOSGroupedSection
                    header={t("template.projectMapping")}
                    elevated
                  >
                    <Each of={projects()} key={(p) => p.id}>
                      {(proj, idx) => (
                        <IOSGroupedRow
                          label={proj().name}
                          value={proj().defaultResourceCode || t("logComposer.unassignedOption")}
                          leading={
                            <ProjectDot
                              colorHex={proj().colorHex}
                              colorIndex={proj().colorIndex}
                              size="sm"
                            />
                          }
                          chevron
                          separator={idx() < projects().length - 1}
                          onPress={() => mappingProjectId.set(proj().id)}
                        />
                      )}
                    </Each>
                  </IOSGroupedSection>
                </If>
              </View>
            )}
          </If>

          {/* Export History */}
          <If when={exportHistory().length > 0}>
            <IOSGroupedSection header={t("template.recentExports")} elevated>
              <Each of={exportHistory().slice(0, 5)} key={(h) => h.id}>
                {(rec, idx) => (
                  <IOSGroupedRow
                    label={t("template.historyRow", {
                      month: rec().month,
                      rows: rec().rowCount,
                      hours: formatHours(rec().totalMinutes),
                    })}
                    subtitle={rec().outputPath}
                    separator={idx() < Math.min(5, exportHistory().length) - 1}
                  />
                )}
              </Each>
            </IOSGroupedSection>
          </If>

          {/* Local Storage & Workspace Maintenance */}
          <IOSGroupedSection
            header={t("template.sqliteTitle")}
            footer={storageDir()}
            elevated
          >
            <If when={lastBackupDate() !== null}>
              <IOSGroupedRow
                label={t("ios.settingsBackup")}
                value={lastBackupDate() ?? ""}
                separator
              />
            </If>
            <IOSGroupedRow
              label={t("template.resetDemo")}
              labelTone="action"
              leading={<Icon name="rotate-ccw" size="sm" tone="action" />}
              separator
              onPress={() => {
                void handleResetDemo();
              }}
            />
            <IOSGroupedRow
              label={t("template.clearEmpty")}
              labelTone="destructive"
              leading={<Icon name="trash" size="sm" tone="destructive" />}
              onPress={() => {
                void handleClearEmpty();
              }}
            />
          </IOSGroupedSection>
        </View>
      </If>

      {/* Template version picker */}
      <IOSPickerSheet
        open={templateSwitchOpen()}
        onOpenChange={templateSwitchOpen.set}
        title={t("template.switchVersionAria")}
        cancelLabel={t("common.cancel")}
        value={tpl()?.id ?? null}
        options={allTemplates().map((item) => ({
          value: item.id,
          title: item.fileName,
          subtitle: `${item.staffId} · ${item.months[0] ?? ""} ~ ${item.months[item.months.length - 1] ?? ""}`,
        }))}
        onSelect={activateTemplateCommand}
      />

      {/* Project resource picker */}
      <IOSPickerSheet
        open={mappingProject() !== undefined}
        onOpenChange={(next) => {
          if (!next) mappingProjectId.set(null);
        }}
        title={mappingProject()?.name ?? t("template.projectMapping")}
        cancelLabel={t("common.cancel")}
        value={mappingProject()?.defaultResourceCode ?? null}
        options={
          tpl()?.allocations.map((a) => ({
            value: a.id,
            title: a.id,
            subtitle: a.projectName,
          })) ?? []
        }
        onSelect={(nextCode) => {
          const proj = mappingProject();
          if (proj) {
            mapProjectToResourceCommand(
              proj.id,
              nextCode,
              proj.defaultSystem,
              syncMonthOnMap(),
            );
          }
        }}
      />
    </IOSModalSheet>
  );
}
