import { platform, Scroll, signal, Text, View } from "nsh";
import {
  activeTemplate,
  currentMonth,
  executeMonthExport,
  formatHours,
  isPreviewModalOpen,
  lastExport,
  monthPreview,
  openEditLogModal,
  openTemplateModal,
  revealPathInFinder,
  setPreviewModalOpen,
  t,
  tBackend,
  toggleProblemOnly,
} from "../store";
import {
  Badge,
  Button,
  Callout,
  Dialog,
  EmptyState,
  Icon,
  InteractiveRow,
  isMobileUI,
  SegmentedControl,
} from "../ui";

/** Monthly `.xlsm` export preview & execution modal. */
export function PreviewExportModal() {
  const preview = () => monthPreview();
  const mobileGroup = signal<"info" | "result">("result");
  const exporting = signal<boolean>(false);
  const blockerDismissed = signal<boolean>(false);

  const firstSplitRow = () => preview().rows.find((r) => r.partCount > 1);
  const firstProblemRow = () =>
    preview().rows.find((r) => r.blockingErrors.length > 0);

  const handlePrimaryCommit = () => {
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
    if (!p.canExport) return;
    exporting.set(true);
    try {
      executeMonthExport(null);
    } finally {
      exporting.set(false);
    }
  };

  return (
    <Dialog
      open={isPreviewModalOpen()}
      onOpenChange={(next) => {
        if (!next) blockerDismissed.set(false);
        setPreviewModalOpen(next);
      }}
      title={t("preview.title")}
      size="xl"
      testID="preview-export-dialog"
      footer={
        isMobileUI() && preview().rows.length === 0 ? undefined : (
          <>
            <If when={!isMobileUI()}>
              <Button
                variant="ghost"
                size="sm"
                label={t("preview.close")}
                onPress={() => setPreviewModalOpen(false)}
              />
            </If>
            <If when={preview().rows.length > 0}>
              <Button
                variant="primary"
                size="sm"
                icon={
                  !activeTemplate()
                    ? "upload"
                    : preview().blockingLogCount > 0
                      ? "circle-alert"
                      : "download"
                }
                disabled={exporting()}
                fullWidth={isMobileUI()}
                label={
                  !activeTemplate()
                    ? t("preview.importFirst")
                    : preview().blockingLogCount > 0
                      ? t("preview.resolveFirst", {
                          count: preview().blockingLogCount,
                        })
                      : exporting()
                        ? t("preview.writing")
                        : t("preview.exportBtn")
                }
                testID="preview-export-commit-btn"
                onPress={handlePrimaryCommit}
              />
            </If>
          </>
        )
      }
    >
      <If when={isPreviewModalOpen()}>
        <View class="gap-3.5">
          <If
            when={preview().rows.length > 0}
            else={
              <EmptyState
                icon="calendar-days"
                title={t("preview.emptyTitle")}
              />
            }
          >
            {/* Export Success Summary Card (shown immediately after writing .xlsm) */}
            <If when={lastExport()}>
              {(rec) => (
                <View class="gap-2.5 rounded-(--radius-lg) border border-success/40 bg-success-light p-3.5">
                  <View class="flex-row items-center gap-3">
                    <Icon name="file-check" size="xl" tone="success" />
                    <View class="flex-1 min-w-0 gap-0.5">
                      <Text class="text-sm font-semibold text-foreground">
                        {t("preview.exportedTitle", {
                          rows: rec().rowCount,
                          hours: formatHours(rec().totalMinutes),
                        })}
                      </Text>
                      <Text class="select-text font-mono text-xs leading-4 text-text-secondary">
                        {rec().outputPath}
                      </Text>
                    </View>
                    <If when={platform.os === "macos"}>
                      <Button
                        variant="outline"
                        size="xs"
                        icon="folder-open"
                        label={t("preview.revealFinder")}
                        onPress={() => revealPathInFinder(rec().outputPath)}
                      />
                    </If>
                  </View>
                </View>
              )}
            </If>

            {/* Summary Header */}
            <View class="flex-row flex-wrap items-center gap-2.5">
              <Icon name="file-spreadsheet" size="lg" tone="success" />
              <Text class="text-sm font-semibold text-foreground">
                {`Timesheet · ${currentMonth().replace("-", "")}`}
              </Text>
              <Badge label={t("preview.rawCount", { count: preview().logCount })} />
              <Badge
                label={t("preview.writeRows", { count: preview().exportRowCount })}
                tone="action"
              />
              <Badge label={formatHours(preview().totalMinutes)} />
              <Text class="text-xs text-muted-foreground tabular-nums">
                {t("preview.targetRange", {
                  start: preview().startExcelRow,
                  end: preview().startExcelRow + preview().exportRowCount - 1,
                })}
              </Text>
            </View>

            {/* >4h Split Callout */}
            <If when={firstSplitRow()}>
              {(sr) => (
                <Callout
                  tone="info"
                  icon="table-2"
                  title={t("preview.splitTitle", { id: sr().issueIdentifier })}
                />
              )}
            </If>

            {/* Blocking Warning or Missing Template Callout */}
            <If
              when={
                !preview().canExport &&
                Boolean(preview().exportBlocker) &&
                !blockerDismissed()
              }
            >
              <Callout
                tone="warning"
                title={tBackend(preview().exportBlocker!)}
                onDismiss={() => blockerDismissed.set(true)}
                dismissLabel={t("common.close")}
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
            </If>

            {/* Mobile Column Switcher */}
            <If when={isMobileUI()}>
              <SegmentedControl
                accessibilityLabel={t("preview.title")}
                value={mobileGroup()}
                onChange={(v) => mobileGroup.set(v as "info" | "result")}
                options={[
                  { value: "info", label: t("preview.segInfo") },
                  { value: "result", label: t("preview.segResult") },
                ]}
              />
            </If>

            {/* 7-Column Excel Input Cell Preview Grid */}
            <View class="w-full overflow-hidden rounded-(--radius) border border-border">
              <If
                when={!isMobileUI()}
                else={
                  <View>
                    <If
                      when={mobileGroup() === "info"}
                      else={
                        <View class="flex-row border-b border-border-line bg-panel px-3 py-2">
                          <Text class="flex-1 text-xs font-medium text-text-secondary">
                            {`T ${t("preview.colActivity")} / U ${t("preview.colDeliverable")}`}
                          </Text>
                          <Text class="w-16 text-right text-xs font-medium text-text-secondary">
                            {`V ${t("preview.colHours")}`}
                          </Text>
                        </View>
                      }
                    >
                      <View class="flex-row border-b border-border-line bg-panel px-3 py-2">
                        <Text class="w-20 text-xs font-medium text-text-secondary">
                          {`H ${t("preview.colDate")}`}
                        </Text>
                        <Text class="flex-1 text-xs font-medium text-text-secondary">
                          {`I ${t("preview.colResource")} / S ${t("preview.colWorkType")}`}
                        </Text>
                      </View>
                    </If>

                    <Each of={preview().rows} key={(r) => `${r.logId}-${r.partIndex}`}>
                      {(row) => (
                        <InteractiveRow
                          accessibilityLabel={`${row().excelRow} ${row().issueIdentifier}`}
                          onPress={() => openEditLogModal(row().logId)}
                          class={`border-b border-border-subtle px-3 py-2.5 ${
                            row().partCount > 1 ? "bg-primary-light/30" : ""
                          }`}
                        >
                          <If
                            when={mobileGroup() === "info"}
                            else={
                              <View class="w-full flex-row items-start gap-2">
                                <View class="flex-1 min-w-0 gap-1">
                                  <Text class="text-xs font-medium text-foreground">
                                    {row().colTActivity}
                                  </Text>
                                  <Text
                                    class={`text-xs ${
                                      row().colUDeliverable
                                        ? "text-text-secondary"
                                        : "text-warning"
                                    }`}
                                  >
                                    {row().colUDeliverable || t("preview.clickToFill")}
                                  </Text>
                                </View>
                                <Text class="w-16 text-right text-sm font-semibold text-action tabular-nums">
                                  {`${row().colVHoursText} h`}
                                </Text>
                              </View>
                            }
                          >
                            <View class="w-full flex-row items-center gap-2">
                              <Text class="w-20 font-mono text-xs text-foreground tabular-nums">
                                {row().colHDate}
                              </Text>
                              <View class="flex-1 min-w-0 gap-0.5">
                                <Text class="truncate font-mono text-xs text-foreground">
                                  {row().colIResource || t("preview.leaveBlank")}
                                </Text>
                                <Text class="truncate text-xs text-muted-foreground">
                                  {row().colSWorkType}
                                </Text>
                              </View>
                            </View>
                          </If>
                        </InteractiveRow>
                      )}
                    </Each>
                  </View>
                }
              >
                {/* Desktop Full 8-Column Spreadsheet Table fitted cleanly inside xl dialog */}
                <View class="w-full">
                  <View class="w-full flex-row items-center border-b border-border-line bg-panel">
                    <View class="w-12 border-r border-border-line px-2 py-2">
                      <Text class="font-mono text-xs text-action">
                        {t("preview.colRow")}
                      </Text>
                      <Text class="text-xs font-medium text-text-secondary">Excel</Text>
                    </View>
                    <View class="w-22 border-r border-border-line px-2 py-2">
                      <Text class="font-mono text-xs text-action">H</Text>
                      <Text class="text-xs font-medium text-text-secondary">
                        {t("preview.colDate")}
                      </Text>
                    </View>
                    <View class="w-28 border-r border-border-line px-2 py-2">
                      <Text class="font-mono text-xs text-action">I</Text>
                      <Text class="text-xs font-medium text-text-secondary">
                        {t("preview.colResource")}
                      </Text>
                    </View>
                    <View class="w-32 border-r border-border-line px-2 py-2">
                      <Text class="font-mono text-xs text-action">S</Text>
                      <Text class="text-xs font-medium text-text-secondary">
                        {t("preview.colWorkType")}
                      </Text>
                    </View>
                    <View class="flex-1 min-w-0 border-r border-border-line px-2.5 py-2">
                      <Text class="font-mono text-xs text-action">T</Text>
                      <Text class="text-xs font-medium text-text-secondary">
                        {t("preview.colActivity")}
                      </Text>
                    </View>
                    <View class="flex-1 min-w-0 border-r border-border-line px-2.5 py-2">
                      <Text class="font-mono text-xs text-action">U</Text>
                      <Text class="text-xs font-medium text-text-secondary">
                        {t("preview.colDeliverable")}
                      </Text>
                    </View>
                    <View class="w-16 items-end px-2.5 py-2">
                      <Text class="font-mono text-xs text-action">V</Text>
                      <Text class="text-xs font-medium text-text-secondary">
                        {t("preview.colHours")}
                      </Text>
                    </View>
                  </View>

                  <Scroll class="max-h-72">
                    <Each of={preview().rows} key={(r) => `${r.logId}-${r.partIndex}`}>
                      {(row) => {
                        const isSplit = () => row().partCount > 1;
                        const isLeave = () => row().colSWorkType.includes("休假");
                        return (
                          <InteractiveRow
                            accessibilityLabel={`${row().excelRow} ${row().issueIdentifier}`}
                            onPress={() => openEditLogModal(row().logId)}
                            class={`w-full items-stretch border-b border-border-subtle ${
                              isSplit() ? "bg-primary-light/25" : ""
                            }`}
                          >
                            <View class="w-12 justify-center border-r border-border-subtle px-2 py-2">
                              <Text class="font-mono text-xs text-muted-foreground tabular-nums">
                                {String(row().excelRow)}
                              </Text>
                            </View>
                            <View class="w-22 justify-center border-r border-border-subtle px-2 py-2">
                              <Text class="font-mono text-xs text-foreground tabular-nums">
                                {row().colHDate}
                              </Text>
                            </View>
                            <View class="w-28 justify-center border-r border-border-subtle px-2 py-2">
                              <Text
                                class={`truncate font-mono text-xs ${
                                  row().colIResource || isLeave()
                                    ? "text-foreground"
                                    : "text-warning"
                                }`}
                              >
                                {row().colIResource ||
                                  (isLeave() ? "—" : t("preview.pendingFill"))}
                              </Text>
                            </View>
                            <View class="w-32 justify-center border-r border-border-subtle px-2 py-2">
                              <Text class="truncate text-xs text-foreground">
                                {row().colSWorkType}
                              </Text>
                            </View>
                            <View class="flex-1 min-w-0 justify-center border-r border-border-subtle px-2.5 py-2">
                              <Text class="text-xs leading-4 text-foreground">
                                {row().colTActivity}
                              </Text>
                            </View>
                            <View class="flex-1 min-w-0 justify-center border-r border-border-subtle px-2.5 py-2">
                              <Text
                                class={`text-xs leading-4 ${
                                  row().colUDeliverable || isLeave()
                                    ? "text-text-secondary"
                                    : "text-warning font-medium"
                                }`}
                              >
                                {row().colUDeliverable ||
                                  (isLeave() ? "—" : t("preview.clickToFill"))}
                              </Text>
                            </View>
                            <View class="w-16 items-end justify-center px-2.5 py-2">
                              <Text
                                class={`text-xs tabular-nums ${
                                  isSplit()
                                    ? "font-semibold text-action"
                                    : "font-medium text-foreground"
                                }`}
                              >
                                {`${row().colVHoursText} h`}
                              </Text>
                            </View>
                          </InteractiveRow>
                        );
                      }}
                    </Each>
                  </Scroll>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>
    </Dialog>
  );
}
