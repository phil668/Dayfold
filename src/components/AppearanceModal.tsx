import { platform, Text, View } from "nsh";
import {
  currentAppearance,
  currentCloudSyncState,
  currentGlobalShortcut,
  currentLanguage,
  currentLastSyncError,
  detectedSystemLocaleName,
  formatLastSyncedLabel,
  isAppearanceModalOpen,
  isDailyReminderEnabled,
  setAppearanceCommand,
  setAppearanceModalOpen,
  setDailyReminderEnabledCommand,
  setGlobalShortcutCommand,
  setLanguageCommand,
  syncCloudNowCommand,
  t,
  type GlobalShortcutChoice,
} from "../store";
import {
  Button,
  Checkbox,
  ChoiceCardGroup,
  Dialog,
  Icon,
  isMobileUI,
  Select,
} from "../ui";
import type { AppearanceMode, LanguagePreference } from "../i18n";

function MiniThemePreview(props: { mode: AppearanceMode }) {
  return (
    <If
      when={props.mode === "system"}
      else={
        <View
          class={`h-14 w-full overflow-hidden rounded-(--radius-sm) border border-border-line ${
            props.mode === "dark"
              ? "bg-swatch-dark-canvas"
              : "bg-swatch-light-canvas"
          }`}
        >
          <View class="flex-1 flex-row">
            <View
              class={`w-5 border-r border-border-subtle ${
                props.mode === "dark"
                  ? "bg-swatch-dark-sidebar"
                  : "bg-swatch-light-sidebar"
              }`}
            />
            <View class="flex-1 justify-center gap-1.5 px-2.5">
              <View class="h-1.5 w-10 rounded-(--radius-full) bg-primary" />
              <View
                class={`h-1.5 w-14 rounded-(--radius-full) ${
                  props.mode === "dark"
                    ? "bg-swatch-dark-bar"
                    : "bg-swatch-light-bar"
                }`}
              />
            </View>
          </View>
        </View>
      }
    >
      {/* Split System Light / Dark preview */}
      <View class="h-14 w-full flex-row overflow-hidden rounded-(--radius-sm) border border-border-line">
        <View class="flex-1 justify-center gap-1.5 bg-swatch-light-canvas px-2">
          <View class="h-1.5 w-7 rounded-(--radius-full) bg-primary" />
          <View class="h-1.5 w-9 rounded-(--radius-full) bg-swatch-light-bar" />
        </View>
        <View class="w-px bg-border-line" />
        <View class="flex-1 justify-center gap-1.5 bg-swatch-dark-canvas px-2">
          <View class="h-1.5 w-7 rounded-(--radius-full) bg-primary" />
          <View class="h-1.5 w-9 rounded-(--radius-full) bg-swatch-dark-bar" />
        </View>
      </View>
    </If>
  );
}

/**
 * Settings dialog: Appearance, Language, Desktop Shortcut, Daily Reminder, and Built-in Cloud Sync.
 */
export function AppearanceModal() {
  return (
    <Dialog
      open={isAppearanceModalOpen()}
      onOpenChange={setAppearanceModalOpen}
      title={t("prefs.title")}
      size="md"
      testID="appearance-modal"
      footer={
        isMobileUI() ? undefined : (
          <Button
            variant="outline"
            size="sm"
            label={t("prefs.done")}
            testID="appearance-done-btn"
            onPress={() => setAppearanceModalOpen(false)}
          />
        )
      }
    >
      <If when={isAppearanceModalOpen()}>
        <View class="gap-5">
          {/* Appearance */}
          <View class="gap-2.5">
            <Text class="text-xs font-semibold text-text-secondary">
              {t("prefs.appearanceSection")}
            </Text>

            <ChoiceCardGroup
              accessibilityLabel={t("prefs.appearanceSection")}
              value={currentAppearance()}
              onChange={(val) => setAppearanceCommand(val as AppearanceMode)}
              options={[
                {
                  value: "system",
                  label: t("prefs.appearanceSystem"),
                  icon: "monitor",
                  preview: <MiniThemePreview mode="system" />,
                },
                {
                  value: "light",
                  label: t("prefs.appearanceLight"),
                  icon: "sun",
                  preview: <MiniThemePreview mode="light" />,
                },
                {
                  value: "dark",
                  label: t("prefs.appearanceDark"),
                  icon: "moon",
                  preview: <MiniThemePreview mode="dark" />,
                },
              ]}
            />
          </View>

          {/* Language */}
          <View class="gap-2">
            <Text class="text-xs font-semibold text-text-secondary">
              {t("prefs.languageSection")}
            </Text>

            <Select
              variant="field"
              accessibilityLabel={t("prefs.languageSection")}
              testID="language-select"
              value={currentLanguage()}
              leading={<Icon name="globe" size="sm" tone="muted" />}
              onChange={(val) => setLanguageCommand(val as LanguagePreference)}
              items={[
                {
                  value: "system",
                  title: `${t("prefs.languageSystem")} (${detectedSystemLocaleName()})`,
                },
                {
                  value: "en",
                  title: t("prefs.languageEn"),
                },
                {
                  value: "zh-CN",
                  title: t("prefs.languageZhCN"),
                },
                {
                  value: "zh-TW",
                  title: t("prefs.languageZhTW"),
                },
              ]}
            />
          </View>

          {/* Desktop Global Quick-Log Shortcut */}
          <If when={platform.desktop}>
            <View class="gap-2">
              <Text class="text-xs font-semibold text-text-secondary">
                {t("prefs.globalShortcutSection")}
              </Text>
              <Select
                variant="field"
                accessibilityLabel={t("prefs.globalShortcutSection")}
                testID="global-shortcut-select"
                value={currentGlobalShortcut()}
                leading={<Icon name="command" size="sm" tone="muted" />}
                onChange={(val) =>
                  setGlobalShortcutCommand(val as GlobalShortcutChoice)
                }
                items={[
                  {
                    value: "mod+shift+l",
                    title: platform.os === "macos" ? "⇧ ⌘ L" : "Ctrl + Shift + L",
                  },
                  {
                    value: "alt+space",
                    title: platform.os === "macos" ? "⌥ Space" : "Alt + Space",
                  },
                  {
                    value: "ctrl+alt+l",
                    title: platform.os === "macos" ? "⌃ ⌥ L" : "Ctrl + Alt + L",
                  },
                  {
                    value: "off",
                    title: t("prefs.globalShortcutOff"),
                  },
                ]}
              />
            </View>
          </If>

          {/* Daily 18:00 Workday Reminder */}
          <View class="gap-2">
            <Text class="text-xs font-semibold text-text-secondary">
              {t("prefs.dailyReminderSection")}
            </Text>
            <Checkbox
              checked={isDailyReminderEnabled()}
              label={t("prefs.dailyReminderToggle")}
              testID="daily-reminder-checkbox"
              onChange={setDailyReminderEnabledCommand}
            />
          </View>

          {/* Built-in Cloud Sync status & manual trigger */}
          <View class="gap-2 border-t border-border-line pt-4">
            <Text class="text-xs font-semibold text-text-secondary">
              {t("sync.section")}
            </Text>

            <View
              testID="cloud-sync-status-row"
              class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border-subtle bg-surface-subtle px-3 py-2.5"
            >
              <View class="flex-1 min-w-0 flex-row items-center gap-2">
                <Icon
                  name="cloud"
                  size="sm"
                  tone={
                    currentCloudSyncState() === "error"
                      ? "destructive"
                      : currentCloudSyncState() === "synced"
                        ? "success"
                        : "action"
                  }
                />
                <If
                  when={currentCloudSyncState() === "syncing"}
                  else={
                    <If
                      when={
                        currentCloudSyncState() === "synced" &&
                        Boolean(formatLastSyncedLabel())
                      }
                      else={
                        <If
                          when={
                            currentCloudSyncState() === "error" &&
                            Boolean(currentLastSyncError())
                          }
                          else={
                            <Text class="truncate text-xs text-text-secondary">
                              {t("sync.builtinReady")}
                            </Text>
                          }
                        >
                          <Text class="truncate text-xs text-destructive">
                            {t("sync.statusError", {
                              msg: currentLastSyncError() ?? "",
                            })}
                          </Text>
                        </If>
                      }
                    >
                      <Text class="truncate text-xs text-success tabular-nums">
                        {t("sync.statusSynced", {
                          time: formatLastSyncedLabel() ?? "",
                        })}
                      </Text>
                    </If>
                  }
                >
                  <Text class="truncate text-xs text-muted-foreground">
                    {t("sync.statusSyncing")}
                  </Text>
                </If>
              </View>

              <Button
                variant="outline"
                size="xs"
                icon="refresh-cw"
                label={t("sync.syncNowBtn")}
                disabled={currentCloudSyncState() === "syncing"}
                testID="cloud-sync-now-btn"
                onPress={() => {
                  void syncCloudNowCommand();
                }}
              />
            </View>
          </View>
        </View>
      </If>
    </Dialog>
  );
}
