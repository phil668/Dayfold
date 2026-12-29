import { Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton, Input as BaseInput } from "nsh/base";
import {
  isCommandPaletteOpen,
  issues,
  navigateTo,
  openIssueDetail,
  projectById,
  projects,
  setCommandPaletteOpen,
  t,
} from "../../store";
import { colorMotion, Icon, ProjectDot, StatusGlyph } from "../../ui";
import { IOSGroupedRow, IOSGroupedSection, IOSModalSheet } from "../../ui/ios";

// Module-level query signal so returning to Search restores the user's keyword & results.
const savedSearchQuery = signal<string>("");

/**
 * Dedicated Native iOS Search experience (replaces desktop ⌘K CommandPalette on iOS):
 * - Native iOS search bar with clear button and Cancel action
 * - Empty query focuses on Recent Tasks and Projects (never dumps low-frequency desktop commands)
 * - Typed query matches task titles, identifiers, and projects in clean grouped sections
 * - Selecting a result pushes directly via native NavStack and preserves search keyword
 */
export function IOSSearchSheet() {
  const open = () => isCommandPaletteOpen();
  const q = () => savedSearchQuery().trim().toLowerCase();

  const matchedIssues = () => {
    const query = q();
    const all = issues();
    if (!query) {
      // Empty query: show active/recent tasks first (in_progress, then todo, then done)
      return [
        ...all.filter((i) => i.status === "in_progress"),
        ...all.filter((i) => i.status === "todo"),
        ...all.filter((i) => i.status === "done"),
      ].slice(0, 8);
    }
    return all.filter((it) => {
      const pName = projectById(it.projectId)?.name ?? "";
      return (
        it.title.toLowerCase().includes(query) ||
        it.identifier.toLowerCase().includes(query) ||
        pName.toLowerCase().includes(query)
      );
    });
  };

  const matchedProjects = () => {
    const query = q();
    const all = projects();
    if (!query) return all.slice(0, 5);
    return all.filter(
      (p) =>
        p.name.toLowerCase().includes(query) ||
        p.code.toLowerCase().includes(query) ||
        p.defaultResourceCode.toLowerCase().includes(query),
    );
  };

  const hasAny = () =>
    matchedIssues().length > 0 || matchedProjects().length > 0;

  return (
    <IOSModalSheet
      open={open()}
      onOpenChange={setCommandPaletteOpen}
      title={t("ios.search")}
      cancelLabel={t("common.cancel")}
      detents={["large"]}
      disableScroll
      testID="ios-search-sheet"
    >
      <If when={open()}>
        <View class="flex-1 min-h-0">
          {/* System-style iOS Search Bar */}
          <View class="px-4 pt-3 pb-2">
            <View
              class="min-h-[40px] flex-row items-center gap-2 rounded-[10px] bg-ios-fill px-3"
              style={{ borderCurve: "continuous" }}
            >
              <Icon name="search" size="sm" tone="muted" />
              <BaseInput
                value={savedSearchQuery()}
                onChange={({ value }) => savedSearchQuery.set(value)}
                autoFocus
                returnKeyType="search"
                placeholder={t("ios.searchPlaceholder")}
                accessibilityLabel={t("ios.searchPlaceholder")}
                testID="ios-search-input"
                class="flex-1 bg-transparent py-2 text-[17px] leading-[22px] text-ios-label placeholder:text-ios-label-tertiary"
              />
              <If when={savedSearchQuery().length > 0}>
                <BaseButton
                  accessibilityLabel={t("common.close")}
                  onPress={() => savedSearchQuery.set("")}
                  class={`size-[32px] items-center justify-center rounded-(--radius-full) active:opacity-60 ${colorMotion}`}
                >
                  <Icon name="close" size="xs" tone="muted" />
                </BaseButton>
              </If>
            </View>
          </View>

          <Scroll
            class="flex-1 min-h-0"
            keyboardDismissMode="on-drag"
            contentClass="pt-2 pb-[calc(env(safe-area-inset-bottom)+28px)] gap-5"
          >
            <If
              when={hasAny()}
              else={
                <View class="items-center justify-center gap-2 py-14 px-6">
                  <Icon name="search" size="xl" tone="tertiary" />
                  <Text class="text-[15px] text-ios-label-secondary">
                    {t("ios.noResults")}
                  </Text>
                </View>
              }
            >
              <If when={matchedIssues().length > 0}>
                <IOSGroupedSection
                  header={q() ? t("cmd.groupIssues") : t("ios.recentTasks")}
                  elevated
                >
                  <Each of={matchedIssues()} key={(it) => it.id}>
                    {(it, idx) => {
                      const p = () => projectById(it().projectId);
                      return (
                        <IOSGroupedRow
                          label={it().title}
                          subtitle={
                            p()
                              ? `${it().identifier} · ${p()!.name}`
                              : it().identifier
                          }
                          leading={<StatusGlyph status={it().status} size="md" />}
                          chevron
                          separator={idx() < matchedIssues().length - 1}
                          onPress={() => {
                            setCommandPaletteOpen(false);
                            openIssueDetail(it().id);
                          }}
                        />
                      );
                    }}
                  </Each>
                </IOSGroupedSection>
              </If>

              <If when={matchedProjects().length > 0}>
                <IOSGroupedSection header={t("cmd.groupProjects")} elevated>
                  <Each of={matchedProjects()} key={(p) => p.id}>
                    {(proj, idx) => (
                      <IOSGroupedRow
                        label={proj().name}
                        subtitle={
                          proj().defaultResourceCode
                            ? `${proj().code} · ${proj().defaultResourceCode}`
                            : proj().code
                        }
                        leading={
                          <ProjectDot
                            colorHex={proj().colorHex}
                            colorIndex={proj().colorIndex}
                            size="md"
                          />
                        }
                        chevron
                        separator={idx() < matchedProjects().length - 1}
                        onPress={() => {
                          setCommandPaletteOpen(false);
                          navigateTo("project", proj().id);
                        }}
                      />
                    )}
                  </Each>
                </IOSGroupedSection>
              </If>
            </If>
          </Scroll>
        </View>
      </If>
    </IOSModalSheet>
  );
}
