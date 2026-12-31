import { effect, Image, Text, Video, View } from "nsh";
import { Button as BaseButton, TextView } from "nsh/base";
import {
  GitLabClient,
  type GitLabIssueLinkRecord,
  type GitLabMarkdownSegment,
  type GitLabMediaAttachment,
} from "dayfold-native";
import {
  cancelGitLabMediaDownloadCommand,
  downloadGitLabMediaCommand,
  formatByteSize,
  gitlabMediaState,
  hydrateGitLabMediaFromCache,
  isGitLabConnected,
  openSafeExternalUrl,
  saveGitLabMediaOfflineCommand,
  setGitLabMediaPreview,
} from "../gitlab";
import { t } from "../store";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { colorMotion, focusRing } from "./motion";
import { isMobileUI } from "./platform";

export interface MarkdownViewProps {
  /** Linked GitLab Issue snapshot (source of raw Markdown and project ownership context). */
  link: GitLabIssueLinkRecord;
  /** Visual variant matching desktop or iOS grouped surface. */
  variant?: "desktop" | "ios";
  /** When true, skips auto-downloading uncached images (e.g. inside preview modal). */
  previewOnly?: boolean;
  /** Stable test identifier. */
  testID?: string;
}

function GitLabMediaBlock(props: {
  link: GitLabIssueLinkRecord;
  attachment: GitLabMediaAttachment;
  variant: "desktop" | "ios";
  previewOnly: boolean;
}) {
  const att = () => props.attachment;
  const state = () => gitlabMediaState(att().cacheKey);

  // Hydrate existing local cache asynchronously; for trusted project images in detail view, auto-load when connected.
  effect(() => {
    const curAtt = att();
    const curLink = props.link;
    if (!curAtt.isTrustedUpload) return;
    queueMicrotask(() => {
      const local = hydrateGitLabMediaFromCache(curAtt.cacheKey);
      if (
        !props.previewOnly &&
        curAtt.kind === "image" &&
        local.status === "idle" &&
        isGitLabConnected()
      ) {
        void downloadGitLabMediaCommand(curLink, curAtt, { pinOffline: false });
      }
    });
  });

  const surfaceClass = () =>
    props.variant === "ios"
      ? "rounded-(--radius-lg) border border-ios-separator bg-ios-grouped-surface overflow-hidden"
      : "rounded-(--radius-lg) border border-border-line bg-surface-subtle overflow-hidden";

  const isVideo = () => att().kind === "video";
  const isImage = () => att().kind === "image";

  return (
    <View
      testID={`gitlab-media-${att().kind}`}
      class={`w-full min-w-0 ${surfaceClass()} gap-2.5 p-3`}
    >
      {/* Ready Image */}
      <If when={isImage() && state().status === "ready" && Boolean(state().fileUrl)}>
        <View class="gap-2">
          <BaseButton
            accessibilityLabel={att().label || t("gitlab.mediaImageAlt")}
            onPress={() =>
              setGitLabMediaPreview({
                title: att().label || t("gitlab.mediaImageAlt"),
                fileUrl: state().fileUrl!,
              })
            }
            class={`w-full overflow-hidden rounded-(--radius) border border-border-subtle bg-background ${focusRing}`}
          >
            <Image
              src={state().fileUrl!}
              accessibilityLabel={att().label || t("gitlab.mediaImageAlt")}
              class="h-60 w-full object-contain"
            />
          </BaseButton>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-1 min-w-0 flex-row items-center gap-1.5">
              <Icon name="image" size="xs" tone="muted" />
              <Text class="truncate text-xs text-text-secondary">
                {att().label}
              </Text>
              <If when={state().sizeBytes > 0}>
                <Text class="text-xs text-muted-foreground tabular-nums">
                  {`· ${formatByteSize(state().sizeBytes)}`}
                </Text>
              </If>
            </View>
            <View class="flex-row items-center gap-1.5">
              <If
                when={state().pinnedOffline}
                else={
                  <Button
                    variant="outline"
                    size="xs"
                    icon="download"
                    label={t("gitlab.mediaSaveOfflineBtn")}
                    testID="gitlab-media-save-offline-btn"
                    onPress={() => {
                      void saveGitLabMediaOfflineCommand(props.link, att());
                    }}
                  />
                }
              >
                <View class="flex-row items-center gap-1 rounded-(--radius-full) bg-success-light px-2 py-0.5">
                  <Icon name="check" size="xs" tone="success" />
                  <Text class="text-xs font-medium text-success">
                    {t("gitlab.mediaSavedOffline")}
                  </Text>
                </View>
              </If>
            </View>
          </View>
        </View>
      </If>

      {/* Ready Video (native AVPlayer / MediaPlayer via NSH Video) */}
      <If when={isVideo() && state().status === "ready" && Boolean(state().fileUrl)}>
        <View class="gap-2">
          <View class="w-full overflow-hidden rounded-(--radius) border border-border-subtle bg-swatch-dark-canvas">
            <Video
              src={state().fileUrl!}
              controls
              paused
              accessibilityLabel={att().label || t("gitlab.mediaVideoLabel")}
              testID="gitlab-video-player"
              class="h-56 w-full"
            />
          </View>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-1 min-w-0 flex-row items-center gap-1.5">
              <Icon name="play" size="xs" tone="action" />
              <Text class="truncate text-xs font-medium text-foreground">
                {att().label}
              </Text>
              <If when={state().sizeBytes > 0}>
                <Text class="text-xs text-muted-foreground tabular-nums">
                  {`· ${formatByteSize(state().sizeBytes)}`}
                </Text>
              </If>
            </View>
            <View class="flex-row items-center gap-1.5">
              <If
                when={state().pinnedOffline}
                else={
                  <Button
                    variant="outline"
                    size="xs"
                    icon="download"
                    label={t("gitlab.mediaSaveOfflineBtn")}
                    testID="gitlab-media-save-offline-btn"
                    onPress={() => {
                      void saveGitLabMediaOfflineCommand(props.link, att());
                    }}
                  />
                }
              >
                <View class="flex-row items-center gap-1 rounded-(--radius-full) bg-success-light px-2 py-0.5">
                  <Icon name="check" size="xs" tone="success" />
                  <Text class="text-xs font-medium text-success">
                    {t("gitlab.mediaSavedOffline")}
                  </Text>
                </View>
              </If>
            </View>
          </View>
        </View>
      </If>

      {/* Not-ready / External / Downloading / Error state */}
      <If when={state().status !== "ready" || (!isImage() && !isVideo())}>
        <View class="w-full min-w-0 gap-2.5">
          <View
            class={`w-full min-w-0 gap-2.5 ${
              props.variant === "ios"
                ? ""
                : "flex-row items-center justify-between"
            }`}
          >
            <View class="w-full min-w-0 flex-1 flex-row items-center gap-2">
              <Icon
                name={
                  isVideo()
                    ? "play"
                    : isImage()
                      ? "image"
                      : "external-link"
                }
                size="sm"
                tone={att().isTrustedUpload ? "action" : "muted"}
              />
              <View class="flex-1 min-w-0">
                <Text class="truncate text-sm font-medium text-foreground">
                  {att().label}
                </Text>
                <If when={!att().isTrustedUpload}>
                  <Text class="text-xs text-muted-foreground">
                    {att().isExternal
                      ? t("gitlab.mediaExternalHint")
                      : t("gitlab.errUploadUnsupported")}
                  </Text>
                </If>
                <If
                  when={
                    att().isTrustedUpload &&
                    state().status === "idle" &&
                    !isGitLabConnected()
                  }
                >
                  <Text class="text-xs text-muted-foreground">
                    {t("gitlab.mediaNeedWifi")}
                  </Text>
                </If>
              </View>
            </View>

            <View class="w-full flex-row flex-wrap items-center gap-2">
              {/* Trusted upload actions */}
              <If when={att().isTrustedUpload}>
                <If
                  when={state().status === "downloading"}
                  else={
                    <If when={isImage() || isVideo()}>
                      <Button
                        variant={state().status === "error" ? "outline" : "secondary"}
                        size="xs"
                        class={props.variant === "ios" ? "flex-1 min-w-0" : undefined}
                        icon={isVideo() ? "play" : "download"}
                        label={
                          state().status === "error"
                            ? t("gitlab.mediaRetryBtn")
                            : isVideo()
                              ? t("gitlab.mediaPlayDownloadBtn")
                              : t("gitlab.mediaDownloadBtn")
                        }
                        testID={`gitlab-media-download-${att().kind}`}
                        onPress={() => {
                          void downloadGitLabMediaCommand(props.link, att(), {
                            pinOffline: false,
                          });
                        }}
                      />
                    </If>
                  }
                >
                  <View class="flex-row items-center gap-2">
                    <Text class="text-xs text-muted-foreground">
                      {t("gitlab.mediaDownloading")}
                    </Text>
                    <Button
                      variant="ghost"
                      size="xs"
                      label={t("gitlab.mediaCancelBtn")}
                      onPress={() =>
                        cancelGitLabMediaDownloadCommand(att().cacheKey)
                      }
                    />
                  </View>
                </If>
              </If>

              {/* Always preserve original safe link when download unavailable or external */}
              <If when={Boolean(att().resolvedUrl)}>
                <Button
                  variant={props.variant === "ios" ? "outline" : "ghost"}
                  size="xs"
                  class={props.variant === "ios" ? "flex-1 min-w-0" : undefined}
                  icon="external-link"
                  label={
                    att().isTrustedUpload
                      ? t("gitlab.openInGitLab")
                      : t("gitlab.mediaOpenOriginal")
                  }
                  onPress={() => {
                    void openSafeExternalUrl(att().resolvedUrl);
                  }}
                />
              </If>
            </View>
          </View>

          <If when={state().status === "error" && Boolean(state().error)}>
            <View class="flex-row items-start gap-1.5 rounded-(--radius-sm) bg-destructive-light px-2.5 py-2">
              <Icon name="circle-alert" size="xs" tone="destructive" />
              <Text class="flex-1 text-xs leading-4 text-destructive">
                {state().error!.message}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

/**
 * Shared read-only GitLab Markdown renderer preserving exact document order for headings,
 * paragraphs, inline formatting, lists, read-only task lists, quotes, horizontally scrollable
 * tables & code blocks, safe link resolution, and inline image/MP4 media cards.
 */
export function MarkdownView(props: MarkdownViewProps) {
  const variant = () => props.variant ?? (isMobileUI() ? "ios" : "desktop");
  const rawMd = () => props.link.descriptionMd ?? "";
  const isEmpty = () => rawMd().trim().length === 0;

  const segments = (): GitLabMarkdownSegment[] => {
    if (isEmpty()) return [];
    try {
      return GitLabClient.analyzeMarkdown(
        rawMd(),
        props.link.webUrl,
        props.link.instanceBaseUrl,
        props.link.projectId,
        props.link.projectPath,
      );
    } catch {
      return [
        {
          kind: "markdown",
          markdown: rawMd(),
          media: null,
        },
      ];
    }
  };

  const handleLinkPress = (rawHref: string) => {
    try {
      const resolved = GitLabClient.resolveMarkdownLink(
        rawHref,
        rawHref,
        props.link.webUrl,
        props.link.instanceBaseUrl,
        props.link.projectId,
        props.link.projectPath,
      );
      if (!resolved.isSafe || !resolved.resolvedUrl) {
        void openSafeExternalUrl(rawHref);
        return;
      }
      void openSafeExternalUrl(resolved.resolvedUrl);
    } catch {
      void openSafeExternalUrl(rawHref);
    }
  };

  return (
    <View testID={props.testID ?? "gitlab-markdown-view"} class="w-full min-w-0 gap-3">
      <If
        when={!isEmpty()}
        else={
          <Text class="text-sm italic text-muted-foreground">
            {t("gitlab.emptyDescription")}
          </Text>
        }
      >
        <Each
          of={segments()}
          key={(seg, idx) =>
            seg.kind === "media" && seg.media
              ? `m-${idx}-${seg.media.cacheKey}`
              : `t-${idx}-${seg.markdown.length}`
          }
        >
          {(seg) => (
            <If
              when={seg().kind === "media" && Boolean(seg().media)}
              else={
                <TextView
                  markdown={seg().markdown}
                  selectable
                  links="report"
                  options={{
                    html: false,
                    math: false,
                    alerts: true,
                    links: true,
                    images: true,
                    preserveLineBreaks: true,
                  }}
                  codeBlockScrollbar
                  tableScrollbar
                  codeBlockActions={[{ id: "copy" }]}
                  onLinkPress={({ url }) => handleLinkPress(url)}
                  renderImage={(img) => {
                    const resolved = GitLabClient.resolveMarkdownLink(
                      img.src,
                      img.alt || img.src,
                      props.link.webUrl,
                      props.link.instanceBaseUrl,
                      props.link.projectId,
                      props.link.projectPath,
                    );
                    if (resolved.media) {
                      return (
                        <GitLabMediaBlock
                          link={props.link}
                          attachment={resolved.media}
                          variant={variant()}
                          previewOnly={Boolean(props.previewOnly)}
                        />
                      );
                    }
                    return (
                      <BaseButton
                        accessibilityLabel={img.alt || img.src}
                        onPress={() => handleLinkPress(img.src)}
                        class={`flex-row items-center gap-1.5 rounded-(--radius) border border-border-subtle bg-surface-subtle px-2.5 py-1.5 ${colorMotion} ${focusRing}`}
                      >
                        <Icon name="external-link" size="xs" tone="muted" />
                        <Text class="text-xs text-action">
                          {img.alt || img.src}
                        </Text>
                      </BaseButton>
                    );
                  }}
                  class="w-full text-sm leading-6 text-foreground"
                />
              }
            >
              <GitLabMediaBlock
                link={props.link}
                attachment={seg().media!}
                variant={variant()}
                previewOnly={Boolean(props.previewOnly)}
              />
            </If>
          )}
        </Each>
      </If>
    </View>
  );
}
