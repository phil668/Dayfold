//! Document-order Markdown analyzer for GitLab Issue bodies.
//!
//! Never modifies stored `description_md`. Splits standalone media lines (images / MP4 videos)
//! into ordered segments so `TextView` renders CommonMark/GFM blocks while native image/video
//! cards appear in exact document order, with strict upload ownership & scheme validation.

use nsh_core::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::url::{ResolvedMarkdownTarget, resolve_markdown_target};

/// A resolved media attachment descriptor referenced inside a GitLab Issue's Markdown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabMediaAttachment {
    /// Deterministic local cache key (`sha256(instance + project + secret + filename)`).
    pub cache_key: String,
    /// Media category: `"image"`, `"video"`, or `"file"`.
    pub kind: String,
    /// Display alt text or link label from Markdown.
    pub label: String,
    /// Original raw href/src string from Markdown.
    pub raw_url: String,
    /// Resolved safe URL (`""` when unsafe).
    pub resolved_url: String,
    /// Whether the target is a verified upload owned by this issue's project.
    pub is_trusted_upload: bool,
    /// Whether the target points to an external domain.
    pub is_external: bool,
    /// Upload secret (present only when `is_trusted_upload` is true).
    pub upload_secret: Option<String>,
    /// Upload filename (present only when `is_trusted_upload` is true).
    pub upload_filename: Option<String>,
    /// Optional classification/fallback reason when not directly downloadable.
    pub fallback_reason: Option<String>,
}

/// One ordered block in a GitLab Issue's Markdown document: either a Markdown chunk or an inline media block.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabMarkdownSegment {
    /// Segment type: `"markdown"` or `"media"`.
    pub kind: String,
    /// Markdown text chunk (non-empty when `kind == "markdown"`).
    pub markdown: String,
    /// Media attachment descriptor (present when `kind == "media"`).
    pub media: Option<GitLabMediaAttachment>,
}

/// Result of resolving a clicked link inside GitLab Issue Markdown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabResolvedLink {
    /// Whether the link is safe to act on.
    pub is_safe: bool,
    /// Resolved absolute URL (empty when unsafe).
    pub resolved_url: String,
    /// Whether the URL is outside the configured GitLab instance.
    pub is_external: bool,
    /// Whether the URL is a trusted upload of this issue's project.
    pub is_trusted_upload: bool,
    /// Inferred media kind (`"image"`, `"video"`, `"file"`).
    pub media_kind: String,
    /// Optional attachment descriptor when `is_trusted_upload` is true.
    pub media: Option<GitLabMediaAttachment>,
    /// Optional rejection reason (`"unsafe_scheme"`, etc.).
    pub reason: Option<String>,
}

/// Computes a deterministic local cache key that never uses untrusted remote filenames as paths.
pub fn compute_media_cache_key(
    instance_base_url: &str,
    project_id: i64,
    secret: &str,
    filename: &str,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(instance_base_url.as_bytes());
    hasher.update(b"\0");
    hasher.update(project_id.to_string().as_bytes());
    hasher.update(b"\0");
    hasher.update(secret.as_bytes());
    hasher.update(b"\0");
    hasher.update(filename.as_bytes());
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn target_to_attachment(
    label: &str,
    target: &ResolvedMarkdownTarget,
    instance_base_url: &str,
    project_id: i64,
    force_image: bool,
) -> GitLabMediaAttachment {
    let kind = if force_image && target.media_kind != "video" {
        "image".to_string()
    } else {
        target.media_kind.clone()
    };
    let cache_key = match (&target.upload_secret, &target.upload_filename) {
        (Some(sec), Some(fname)) if target.is_trusted_upload => {
            compute_media_cache_key(instance_base_url, project_id, sec, fname)
        }
        _ => {
            let mut hasher = Sha256::new();
            hasher.update(b"ext\0");
            hasher.update(target.raw_url.as_bytes());
            hasher.finalize().iter().map(|b| format!("{b:02x}")).collect()
        }
    };
    let display_label = if !label.trim().is_empty() {
        label.trim().to_string()
    } else if let Some(fname) = &target.upload_filename {
        fname.clone()
    } else {
        target.raw_url.clone()
    };
    GitLabMediaAttachment {
        cache_key,
        kind,
        label: display_label,
        raw_url: target.raw_url.clone(),
        resolved_url: target.resolved_url.clone(),
        is_trusted_upload: target.is_trusted_upload,
        is_external: target.is_external,
        upload_secret: target.upload_secret.clone(),
        upload_filename: target.upload_filename.clone(),
        fallback_reason: target.reason.clone(),
    }
}

/// Parses a standalone Markdown image `![alt](url)` or link `[label](url)` occupying the entire trimmed line.
fn parse_standalone_md_ref(line: &str) -> Option<(bool, String, String)> {
    let s = line.trim();
    if s.is_empty() {
        return None;
    }
    let (is_image, rest) = if let Some(after) = s.strip_prefix("![") {
        (true, after)
    } else if let Some(after) = s.strip_prefix('[') {
        (false, after)
    } else {
        return None;
    };

    // Find matching `](` (allowing escaped brackets)
    let bytes = rest.as_bytes();
    let mut i = 0;
    let mut depth = 0_i32;
    let mut close_bracket = None;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => {
                i += 2;
                continue;
            }
            b'[' => depth += 1,
            b']' => {
                if depth == 0 {
                    close_bracket = Some(i);
                    break;
                }
                depth -= 1;
            }
            _ => {}
        }
        i += 1;
    }
    let close_idx = close_bracket?;
    let label = &rest[..close_idx];
    let after_bracket = &rest[close_idx + 1..];
    if !after_bracket.starts_with('(') || !after_bracket.ends_with(')') {
        return None;
    }
    let inside = after_bracket[1..after_bracket.len() - 1].trim();
    if inside.is_empty() {
        return None;
    }
    // Strip optional Markdown title (`url "title"` or `<url>`)
    let raw_url = if let Some(after_lt) = inside.strip_prefix('<') {
        let end_gt = after_lt.find('>')?;
        &after_lt[..end_gt]
    } else {
        inside.split_whitespace().next().unwrap_or(inside)
    };
    if raw_url.is_empty() {
        return None;
    }
    // Ensure there isn't a second link/image on the same line (e.g. `[a](u1) [b](u2)`)
    if after_bracket[1..after_bracket.len() - 1].contains("](") {
        return None;
    }
    Some((is_image, label.to_string(), raw_url.to_string()))
}

/// Splits a GitLab Issue's raw Markdown into ordered Markdown + Media segments without mutating
/// the underlying content. Code fences are preserved verbatim and never split.
pub fn analyze_markdown_segments(
    description_md: &str,
    issue_web_url: &str,
    instance_base_url: &str,
    project_id: i64,
    project_path: &str,
) -> Vec<GitLabMarkdownSegment> {
    let mut segments: Vec<GitLabMarkdownSegment> = Vec::new();
    let mut md_buf: Vec<&str> = Vec::new();
    let mut in_fence: Option<(char, usize)> = None;

    let flush_md = |buf: &mut Vec<&str>, out: &mut Vec<GitLabMarkdownSegment>| {
        // Trim only leading/trailing blank lines around extracted media blocks while preserving internal spacing.
        while buf.first().is_some_and(|l| l.trim().is_empty()) {
            buf.remove(0);
        }
        while buf.last().is_some_and(|l| l.trim().is_empty()) {
            buf.pop();
        }
        if !buf.is_empty() {
            out.push(GitLabMarkdownSegment {
                kind: "markdown".to_string(),
                markdown: buf.join("\n"),
                media: None,
            });
            buf.clear();
        }
    };

    for line in description_md.lines() {
        let trimmed_start = line.trim_start();
        if let Some((fence_ch, fence_len)) = in_fence {
            let run_len = trimmed_start
                .chars()
                .take_while(|&c| c == fence_ch)
                .count();
            if run_len >= fence_len && trimmed_start[run_len..].trim().is_empty() {
                in_fence = None;
            }
            md_buf.push(line);
            continue;
        } else if trimmed_start.starts_with("```") || trimmed_start.starts_with("~~~") {
            let fence_ch = trimmed_start.chars().next().unwrap();
            let run_len = trimmed_start
                .chars()
                .take_while(|&c| c == fence_ch)
                .count();
            if run_len >= 3 {
                in_fence = Some((fence_ch, run_len));
                md_buf.push(line);
                continue;
            }
        }

        if let Some((is_image, label, raw_url)) = parse_standalone_md_ref(line) {
            let target = resolve_markdown_target(
                &raw_url,
                issue_web_url,
                instance_base_url,
                project_id,
                project_path,
            );
            // Extract as a dedicated ordered media block if:
            // - It's a Markdown image `![alt](...)` (so we never auto-load untrusted images and can show trusted ones with caching)
            // - OR it's a video link `[视频](...mp4)` (so MP4 plays inline in document order)
            // - OR it's a trusted project upload file (so user can inspect/download or open)
            let extract_as_media =
                is_image || target.media_kind == "video" || target.is_trusted_upload;
            if extract_as_media {
                flush_md(&mut md_buf, &mut segments);
                let attachment = target_to_attachment(
                    &label,
                    &target,
                    instance_base_url,
                    project_id,
                    is_image,
                );
                segments.push(GitLabMarkdownSegment {
                    kind: "media".to_string(),
                    markdown: String::new(),
                    media: Some(attachment),
                });
                continue;
            }
        }

        md_buf.push(line);
    }

    flush_md(&mut md_buf, &mut segments);
    segments
}

/// Resolves any clicked link or inline image inside a GitLab Issue's Markdown.
pub fn resolve_link_for_issue(
    raw_href: &str,
    label: &str,
    issue_web_url: &str,
    instance_base_url: &str,
    project_id: i64,
    project_path: &str,
) -> GitLabResolvedLink {
    let target = resolve_markdown_target(
        raw_href,
        issue_web_url,
        instance_base_url,
        project_id,
        project_path,
    );
    let media = if target.is_trusted_upload || target.media_kind == "image" || target.media_kind == "video" {
        Some(target_to_attachment(
            label,
            &target,
            instance_base_url,
            project_id,
            false,
        ))
    } else {
        None
    };
    GitLabResolvedLink {
        is_safe: target.is_safe,
        resolved_url: target.resolved_url,
        is_external: target.is_external,
        is_trusted_upload: target.is_trusted_upload,
        media_kind: target.media_kind,
        media,
        reason: target.reason,
    }
}
