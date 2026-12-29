import { platform, signal, Text, View } from "nsh";
import {
  activateTemplateCommand,
  activeTemplate,
  allTemplates,
  clearWorkspaceToEmpty,
  currentMonth,
  dismissTemplateAdvisory,
  exportHistory,
  formatHours,
  importTemplateFromPath,
  isTemplateAdvisoryDismissed,
  isTemplateModalOpen,
  lastBackupDate,
  mapAllProjectsToResourceCommand,
  mapProjectToResourceCommand,
  pickAndImportTemplate,
  projects,
  resetToDemoWorkspace,
  revealPathInFinder,
  SAMPLE_XLSM_PATH,
  setTemplateModalOpen,
  storageDir,
  t,
  tBackend,
} from "../store";
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  confirmAction,
  Dialog,
  Icon,
  isMobileUI,
  ProjectDot,
  Select,
} from "../ui";

function TemplateInspectorBody() {
  const syncMonthOnMap = signal<boolean>(true);
  const tpl = () => activeTemplate();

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
    <View class="gap-5">
      {/* 1. Import PM .xlsm Workbook */}
      <View class="gap-2.5 rounded-(--radius-lg) border border-border-line bg-surface-subtle p-4">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-1 min-w-48">
            <Text class="text-sm font-semibold text-foreground">
              {t("template.cardTitle")}
            </Text>
          </View>

          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              icon="file-spreadsheet"
              label={t("template.importSample")}
              testID="import-sample-xlsm-btn"
              onPress={() => importTemplateFromPath(SAMPLE_XLSM_PATH)}
            />
            <Button
              variant="primary"
              size="sm"
              icon="upload"
              label={t("template.pickFile")}
              testID="pick-xlsm-btn"
              onPress={() => {
                void pickAndImportTemplate();
              }}
            />
          </View>
        </View>

        <If when={allTemplates().length > 1}>
          <View class="pt-2 border-t border-border-subtle">
            <Select
              accessibilityLabel={t("template.switchVersionAria")}
              value={tpl()?.id ?? null}
              onChange={activateTemplateCommand}
              items={allTemplates().map((item) => ({
                value: item.id,
                title: `${item.fileName} (${item.staffId} · ${item.months[0] ?? ""}~${
                  item.months[item.months.length - 1] ?? ""
                })`,
              }))}
            />
          </View>
        </If>
      </View>

      {/* 2. Active Template Details: Assigned Allocations vs PM Project Catalog */}
      <If when={tpl()}>
        {(cur) => (
          <View class="gap-4">
            {/* Employee & coverage summary */}
            <View class="flex-row flex-wrap items-center gap-2">
              <Badge
                label={t("template.staffBadge", {
                  id: cur().staffId,
                  name: cur().staffName ? ` · ${cur().staffName}` : "",
                })}
                tone="action"
              />
              <If when={cur().teamName.length > 0}>
                <Badge label={cur().teamName} />
              </If>
              <Badge
                label={t("template.monthsBadge", {
                  from: cur().months[0] ?? "",
                  to: cur().months[cur().months.length - 1] ?? "",
                })}
              />
              <Badge label={t("template.vbaVerified")} tone="success" />
            </View>

            {/* Template Advisories */}
            <If
              when={cur().advisories.some(
                (msg) => !isTemplateAdvisoryDismissed(cur().id, msg),
              )}
            >
              <View class="gap-2">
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

            {/* Section A: Assigned Resource Allocations (可用资源) */}
            <View class="gap-2.5">
              <View class="flex-row items-center justify-between">
                <Text class="text-sm font-semibold text-foreground">
                  {t("template.myAllocations", { count: cur().allocations.length })}
                </Text>
                <Checkbox
                  checked={syncMonthOnMap()}
                  label={t("template.syncMonthCheckbox", { month: currentMonth() })}
                  onChange={syncMonthOnMap.set}
                />
              </View>

              <If
                when={cur().allocations.length > 0}
                else={
                  <Callout
                    tone="danger"
                    title={t("template.noAllocationsForStaff", {
                      id: cur().staffId,
                    })}
                  />
                }
              >
                <Each of={cur().allocations} key={(a) => a.id}>
                  {(alloc) => (
                    <View class="gap-2 rounded-(--radius) border border-border bg-card p-3.5">
                      <View class="flex-row flex-wrap items-center justify-between gap-2">
                        <View class="flex-row items-center gap-2 min-w-0 flex-1">
                          <Badge label={alloc().id} tone="action" mono />
                          <Text class="flex-1 truncate text-sm font-medium text-foreground">
                            {alloc().projectName}
                          </Text>
                        </View>
                        <Button
                          variant="outline"
                          size="xs"
                          icon="check"
                          label={t("template.mapAllBtn")}
                          testID={`map-all-to-${alloc().id}`}
                          onPress={() =>
                            mapAllProjectsToResourceCommand(
                              alloc().id,
                              "",
                              syncMonthOnMap(),
                            )
                          }
                        />
                      </View>
                      <View class="flex-row flex-wrap items-center gap-4">
                        <Text class="text-xs text-muted-foreground tabular-nums">
                          {t("template.validity", {
                            from: alloc().fromDate,
                            to: alloc().toDate,
                          })}
                        </Text>
                        <Text class="text-xs text-muted-foreground tabular-nums">
                          {t("template.capacity", {
                            hours: formatHours(alloc().capacityMinutes),
                          })}
                        </Text>
                        <Text class="text-xs text-muted-foreground tabular-nums">
                          {t("template.sheetsUsed", {
                            hours: formatHours(alloc().sheetsUsedMinutes),
                          })}
                        </Text>
                      </View>
                    </View>
                  )}
                </Each>
              </If>
            </View>

            {/* Section B: Per-Project Mapping */}
            <If when={projects().length > 0 && cur().allocations.length > 0}>
              <View class="gap-2">
                <Text class="text-sm font-semibold text-foreground">
                  {t("template.projectMapping")}
                </Text>
                <View class="rounded-(--radius) border border-border-line overflow-hidden">
                  <Each of={projects()} key={(p) => p.id}>
                    {(proj) => (
                      <View class="flex-row items-center justify-between gap-3 border-b border-border-subtle px-3.5 py-2.5">
                        <View class="flex-row items-center gap-2 min-w-0 flex-1">
                          <ProjectDot
                            colorHex={proj().colorHex}
                            colorIndex={proj().colorIndex}
                            size="sm"
                          />
                          <Text class="flex-1 min-w-0 truncate text-sm font-medium text-foreground">
                            {proj().name}
                          </Text>
                        </View>

                        <View class="w-72 max-w-[60%] min-w-0 shrink-0">
                          <Select
                            accessibilityLabel={proj().name}
                            testID={`project-mapping-select-${proj().code}`}
                            value={proj().defaultResourceCode}
                            onChange={(nextCode) =>
                              mapProjectToResourceCommand(
                                proj().id,
                                nextCode,
                                proj().defaultSystem,
                                syncMonthOnMap(),
                              )
                            }
                            items={[
                              ...cur().allocations.map((a) => ({
                                value: a.id,
                                title: `${a.id} · ${a.projectName}`,
                              })),
                              ...(cur().allocations.some(
                                (a) => a.id === proj().defaultResourceCode,
                              ) || !proj().defaultResourceCode
                                ? []
                                : [
                                    {
                                      value: proj().defaultResourceCode,
                                      title: t("template.notInTemplateSuffix", {
                                        code: proj().defaultResourceCode,
                                      }),
                                    },
                                  ]),
                            ]}
                          />
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            </If>

            {/* Section C: Separate PM Project Catalog (參數設置) */}
            <View class="gap-2">
              <Text class="text-sm font-semibold text-foreground">
                {t("template.catalogTitle", {
                  count: cur().catalogProjects.length,
                })}
              </Text>
              <View class="rounded-(--radius) border border-border-line overflow-hidden">
                <Each of={cur().catalogProjects} key={(cp) => cp.code}>
                  {(cp) => (
                    <View class="flex-row items-center justify-between gap-3 border-b border-border-subtle px-3.5 py-2">
                      <View class="flex-1 min-w-0 gap-0.5">
                        <View class="flex-row items-center gap-2">
                          <Text class="font-mono text-xs text-text-secondary">
                            {cp().code}
                          </Text>
                          <Text class="flex-1 truncate text-xs font-medium text-foreground">
                            {cp().name}
                          </Text>
                        </View>
                        <Text class="text-xs text-muted-foreground tabular-nums">
                          {`${cp().fromDate} ~ ${cp().toDate}`}
                        </Text>
                      </View>
                      <Badge
                        label={
                          cp().assignedToStaff
                            ? t("template.assignedBadge")
                            : t("template.unassignedBadge")
                        }
                        tone={cp().assignedToStaff ? "success" : "neutral"}
                      />
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </View>
        )}
      </If>

      {/* 3. Export History */}
      <If when={exportHistory().length > 0}>
        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">
            {t("template.recentExports")}
          </Text>
          <View class="rounded-(--radius) border border-border-line overflow-hidden">
            <Each of={exportHistory().slice(0, 5)} key={(h) => h.id}>
              {(rec) => (
                <View class="flex-row items-center justify-between gap-2 border-b border-border-subtle px-3.5 py-2.5">
                  <View class="flex-1 min-w-0 gap-0.5">
                    <Text class="text-xs font-medium text-foreground">
                      {t("template.historyRow", {
                        month: rec().month,
                        rows: rec().rowCount,
                        hours: formatHours(rec().totalMinutes),
                      })}
                    </Text>
                    <Text class="truncate font-mono text-xs text-muted-foreground">
                      {rec().outputPath}
                    </Text>
                  </View>
                  <If when={platform.os === "macos"}>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon="folder-open"
                      label={t("template.revealShort")}
                      onPress={() => revealPathInFinder(rec().outputPath)}
                    />
                  </If>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>

      {/* 4. Local SQLite Storage & Daily Backup Status */}
      <View class="gap-3 rounded-(--radius-lg) border border-border-line bg-surface-subtle p-4">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-1 min-w-48 gap-0.5">
            <View class="flex-row items-center gap-2">
              <Icon name="hard-drive" size="sm" tone="muted" />
              <Text class="text-xs font-semibold text-foreground">
                {t("template.sqliteTitle")}
              </Text>
              <If when={lastBackupDate()}>
                {(b) => (
                  <Badge
                    label={t("template.backupBadge", { date: b() })}
                    tone="success"
                  />
                )}
              </If>
            </View>
            <Text class="select-text font-mono text-xs text-muted-foreground">
              {storageDir()}
            </Text>
          </View>

          <If when={platform.os === "macos"}>
            <Button
              variant="outline"
              size="xs"
              icon="folder-open"
              label={t("template.openDir")}
              onPress={() => revealPathInFinder(storageDir())}
            />
          </If>
        </View>

        <View class="flex-row flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
          <Button
            variant="outline"
            size="xs"
            icon="rotate-ccw"
            label={t("template.resetDemo")}
            onPress={handleResetDemo}
          />
          <Button
            variant="danger"
            size="xs"
            icon="trash"
            label={t("template.clearEmpty")}
            onPress={handleClearEmpty}
          />
        </View>
      </View>
    </View>
  );
}

/** PM `.xlsm` Template Import, Resource Allocation Mapper & SQLite Storage Inspector. */
export function TemplateInspectorModal() {
  return (
    <Dialog
      open={isTemplateModalOpen()}
      onOpenChange={setTemplateModalOpen}
      title={t("template.title")}
      size="lg"
      testID="template-inspector-dialog"
      footer={
        isMobileUI() ? undefined : (
          <Button
            variant="outline"
            size="sm"
            label={t("common.done")}
            onPress={() => setTemplateModalOpen(false)}
          />
        )
      }
    >
      <If when={isTemplateModalOpen()}>
        <TemplateInspectorBody />
      </If>
    </Dialog>
  );
}
