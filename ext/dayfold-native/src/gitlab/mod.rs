//! Native GitLab read-only integration service exposed to TSX under `dayfold-native`.
//!
//! Security boundary:
//! - Personal Access Tokens live exclusively in Apple Keychain (or ephemeral test store in test mode)
//!   and are NEVER returned to TSX, SQLite, Storage, sync payloads, logs, or error strings.
//! - Only fixed REST v4 API requests to the locally configured HTTPS instance are permitted.
//! - Redirects with credentials are strictly disabled (`follow_redirects = false`).

pub mod http;
pub mod keychain;
pub mod markdown;
pub mod media;
#[cfg(test)]
mod tests;
pub mod url;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use nsh_core::prelude::*;
use serde::{Deserialize, Serialize};

use crate::gitlab::http::{
    GitLabError, NshFetchTransport, bump_generation, current_generation,
    download_upload_with_transport, fetch_issue_by_id_with_transport,
    fetch_issue_by_path_with_transport, test_connection_with_transport,
};
use crate::gitlab::markdown::{
    GitLabMarkdownSegment, GitLabResolvedLink, analyze_markdown_segments, compute_media_cache_key,
    resolve_link_for_issue,
};
use crate::gitlab::media::{
    cleanup_stale_temp_files, copy_to_offline_dir, path_to_file_url, resolve_cache_dir,
    resolve_offline_dir, verify_media_payload, write_media_atomically,
};
use crate::gitlab::url::{normalize_instance_base_url, parse_issue_url};

fn active_download_cancels() -> &'static Mutex<HashSet<String>> {
    static SET: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    SET.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Result of testing a GitLab Personal Access Token against `GET /api/v4/user`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabConnectionResult {
    /// Normalized HTTPS instance base URL (without trailing slash).
    pub instance_base_url: String,
    /// Authenticated GitLab username (`username`).
    pub username: String,
    /// Authenticated GitLab display name (`name`).
    pub display_name: String,
    /// Numeric GitLab user ID.
    pub user_id: i64,
}

/// Result of fetching a GitLab Issue (for preview before creating/linking or for manual refresh).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabRemoteIssueSnapshot {
    /// Normalized GitLab instance base URL.
    pub instance_base_url: String,
    /// Numeric GitLab project ID (used for subsequent refreshes even if the project is renamed).
    pub project_id: i64,
    /// Project-scoped issue IID.
    pub iid: i64,
    /// Decoded project path (`"forms/buildpack/xbk_vue_romulus"`).
    pub project_path: String,
    /// Canonical issue web URL on GitLab.
    pub web_url: String,
    /// Unmodified remote issue title.
    pub remote_title: String,
    /// Unmodified raw Markdown description (`None` when GitLab returned null).
    pub description_md: Option<String>,
    /// Remote issue state (`"opened"` or `"closed"`).
    pub remote_state: String,
    /// Remote `updated_at` ISO timestamp.
    pub remote_updated_at: String,
    /// Remote labels list.
    pub remote_labels: Vec<String>,
    /// Remote assignee names/handles.
    pub remote_assignees: Vec<String>,
    /// Local ISO timestamp when this snapshot was fetched.
    pub fetched_at: String,
}

/// Result of validating and parsing a pasted GitLab Issue URL against the configured instance.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabParsedUrlInfo {
    /// Normalized instance base URL.
    pub instance_base_url: String,
    /// Decoded project path.
    pub project_path: String,
    /// Project-scoped issue IID.
    pub iid: i64,
    /// Canonical web URL stripped of query and fragment.
    pub canonical_web_url: String,
}

/// Result of downloading or promoting a GitLab media attachment to local sandbox storage.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsObject)]
pub struct GitLabMediaDownloadResult {
    /// Deterministic SHA-256 cache key.
    pub cache_key: String,
    /// Local filesystem path on this device.
    pub local_path: String,
    /// `file://` URL ready for NSH `<Image>` or `<Video>`.
    pub file_url: String,
    /// Verified MIME type (`image/png`, `video/mp4`, etc.).
    pub mime_type: String,
    /// File size in bytes.
    pub size_bytes: i64,
    /// Whether stored in the persistent offline directory (vs LRU cache).
    pub pinned_offline: bool,
}

/// Native GitLab client module exposed to TSX (`GitLabClient.*`).
#[module]
pub struct GitLabClient;

#[module]
impl GitLabClient {
    /// Validates and normalizes a GitLab instance HTTPS URL (strips trailing slash, rejects HTTP/userinfo/query/fragment).
    pub fn normalize_instance_url(raw_url: String) -> Result<String, String> {
        normalize_instance_base_url(&raw_url).map(|inst| inst.base_url)
    }

    /// Validates and parses a pasted GitLab Issue URL against `instance_base_url` without making any network call.
    pub fn parse_issue_url(
        raw_issue_url: String,
        instance_base_url: String,
    ) -> Result<GitLabParsedUrlInfo, String> {
        let instance = normalize_instance_base_url(&instance_base_url)?;
        let parsed = parse_issue_url(&raw_issue_url, &instance)?;
        Ok(GitLabParsedUrlInfo {
            instance_base_url: parsed.instance_base_url,
            project_path: parsed.project_path,
            iid: parsed.iid,
            canonical_web_url: parsed.canonical_web_url,
        })
    }

    /// Checks whether a Personal Access Token is stored in this device's Keychain for `(instance_base_url, username)`.
    pub fn has_stored_token(instance_base_url: String, username: String) -> bool {
        let Ok(instance) = normalize_instance_base_url(&instance_base_url) else {
            return false;
        };
        keychain::has_token(&instance.base_url, &username)
    }

    /// Tests a GitLab instance URL + Access Token via `GET /api/v4/user` without saving or creating any task.
    pub async fn test_connection(
        raw_instance_url: String,
        token: String,
    ) -> Result<GitLabConnectionResult, String> {
        let instance = normalize_instance_base_url(&raw_instance_url)
            .map_err(|msg| GitLabError::new("invalid_url", msg).into_error_string())?;
        let transport = NshFetchTransport;
        let user = test_connection_with_transport(&transport, &instance, &token)
            .await
            .map_err(GitLabError::into_error_string)?;
        Ok(GitLabConnectionResult {
            instance_base_url: instance.base_url,
            username: user.username,
            display_name: user.name,
            user_id: user.id,
        })
    }

    /// Verifies `token` against `raw_instance_url`, then saves the token securely into Apple Keychain
    /// (cleaning up any previous Keychain entry if instance/account changed).
    pub async fn verify_and_save_credentials(
        raw_instance_url: String,
        token: String,
        previous_instance_url: Option<String>,
        previous_username: Option<String>,
    ) -> Result<GitLabConnectionResult, String> {
        let instance = normalize_instance_base_url(&raw_instance_url)
            .map_err(|msg| GitLabError::new("invalid_url", msg).into_error_string())?;
        let transport = NshFetchTransport;
        let user = test_connection_with_transport(&transport, &instance, &token)
            .await
            .map_err(GitLabError::into_error_string)?;

        keychain::store_token(&instance.base_url, &user.username, &token)
            .map_err(|msg| GitLabError::new("keychain_error", msg).into_error_string())?;

        // If switching instance or username, remove old Keychain entry and invalidate stale in-flight requests.
        if let (Some(prev_inst), Some(prev_user)) = (previous_instance_url, previous_username) {
            let prev_clean = normalize_instance_base_url(&prev_inst)
                .map(|i| i.base_url)
                .unwrap_or(prev_inst);
            if prev_clean != instance.base_url || prev_user != user.username {
                let _ = keychain::delete_token(&prev_clean, &prev_user);
                bump_generation();
            }
        }

        Ok(GitLabConnectionResult {
            instance_base_url: instance.base_url,
            username: user.username,
            display_name: user.name,
            user_id: user.id,
        })
    }

    /// Disconnects the local GitLab account: removes the Keychain token and invalidates all in-flight requests.
    pub fn disconnect_credentials(
        instance_base_url: String,
        username: String,
    ) -> Result<bool, String> {
        bump_generation();
        if let Ok(mut cancels) = active_download_cancels().lock() {
            cancels.clear();
        }
        let clean_inst = normalize_instance_base_url(&instance_base_url)
            .map(|i| i.base_url)
            .unwrap_or(instance_base_url);
        if !clean_inst.is_empty() && !username.is_empty() {
            keychain::delete_token(&clean_inst, &username)?;
        }
        Ok(true)
    }

    /// Fetches a GitLab Issue by pasted URL using the stored device Keychain token (read-only preview).
    pub async fn fetch_issue_by_url(
        raw_issue_url: String,
        instance_base_url: String,
        username: String,
    ) -> Result<GitLabRemoteIssueSnapshot, String> {
        let instance = normalize_instance_base_url(&instance_base_url)
            .map_err(|msg| GitLabError::new("invalid_url", msg).into_error_string())?;
        let parsed = parse_issue_url(&raw_issue_url, &instance)
            .map_err(|msg| GitLabError::new("invalid_url", msg).into_error_string())?;
        let token = keychain::load_token(&instance.base_url, &username)
            .map_err(|msg| GitLabError::new("keychain_error", msg).into_error_string())?
            .ok_or_else(|| {
                GitLabError::new(
                    "not_configured",
                    "本机尚未配置 GitLab Access Token，请先在设置中完成连接。",
                )
                .into_error_string()
            })?;

        let generation = current_generation();
        let transport = NshFetchTransport;
        let remote = fetch_issue_by_path_with_transport(
            &transport,
            &instance,
            &token,
            &parsed.encoded_project_path,
            parsed.iid,
            generation,
        )
        .await
        .map_err(GitLabError::into_error_string)?;

        let canonical_web = if remote.web_url.trim().is_empty() {
            parsed.canonical_web_url
        } else {
            remote.web_url
        };

        Ok(GitLabRemoteIssueSnapshot {
            instance_base_url: instance.base_url,
            project_id: remote.project_id,
            iid: remote.iid,
            project_path: parsed.project_path,
            web_url: canonical_web,
            remote_title: remote.title,
            description_md: remote.description,
            remote_state: if remote.state.trim().is_empty() {
                "opened".to_string()
            } else {
                remote.state
            },
            remote_updated_at: remote.updated_at,
            remote_labels: remote.labels,
            remote_assignees: remote
                .assignees
                .into_iter()
                .map(|a| {
                    if !a.name.trim().is_empty() {
                        a.name
                    } else {
                        a.username
                    }
                })
                .filter(|s| !s.trim().is_empty())
                .collect(),
            fetched_at: chrono::Utc::now().to_rfc3339(),
        })
    }

    /// Refreshes a linked GitLab Issue by stored numeric `project_id` + `iid`.
    pub async fn refresh_issue_by_id(
        instance_base_url: String,
        username: String,
        project_id: i64,
        iid: i64,
        fallback_project_path: String,
        fallback_web_url: String,
    ) -> Result<GitLabRemoteIssueSnapshot, String> {
        let instance = normalize_instance_base_url(&instance_base_url)
            .map_err(|msg| GitLabError::new("invalid_url", msg).into_error_string())?;
        let token = keychain::load_token(&instance.base_url, &username)
            .map_err(|msg| GitLabError::new("keychain_error", msg).into_error_string())?
            .ok_or_else(|| {
                GitLabError::new(
                    "not_configured",
                    "本机尚未配置 GitLab Access Token，请先在设置中完成连接。",
                )
                .into_error_string()
            })?;

        let generation = current_generation();
        let transport = NshFetchTransport;
        let remote = fetch_issue_by_id_with_transport(
            &transport,
            &instance,
            &token,
            project_id,
            iid,
            generation,
        )
        .await
        .map_err(GitLabError::into_error_string)?;

        // Derive updated project_path from returned web_url if the project was renamed on GitLab.
        let project_path = parse_issue_url(&remote.web_url, &instance)
            .map(|p| p.project_path)
            .unwrap_or(fallback_project_path);

        let web_url = if remote.web_url.trim().is_empty() {
            fallback_web_url
        } else {
            remote.web_url
        };

        Ok(GitLabRemoteIssueSnapshot {
            instance_base_url: instance.base_url,
            project_id: remote.project_id,
            iid: remote.iid,
            project_path,
            web_url,
            remote_title: remote.title,
            description_md: remote.description,
            remote_state: if remote.state.trim().is_empty() {
                "opened".to_string()
            } else {
                remote.state
            },
            remote_updated_at: remote.updated_at,
            remote_labels: remote.labels,
            remote_assignees: remote
                .assignees
                .into_iter()
                .map(|a| {
                    if !a.name.trim().is_empty() {
                        a.name
                    } else {
                        a.username
                    }
                })
                .filter(|s| !s.trim().is_empty())
                .collect(),
            fetched_at: chrono::Utc::now().to_rfc3339(),
        })
    }

    /// Parses raw GitLab Markdown into ordered Markdown + Media segments without mutating the source text.
    pub fn analyze_markdown(
        description_md: String,
        issue_web_url: String,
        instance_base_url: String,
        project_id: i64,
        project_path: String,
    ) -> Vec<GitLabMarkdownSegment> {
        analyze_markdown_segments(
            &description_md,
            &issue_web_url,
            &instance_base_url,
            project_id,
            &project_path,
        )
    }

    /// Resolves any clicked link inside a GitLab Issue's Markdown and checks scheme safety & upload ownership.
    pub fn resolve_markdown_link(
        raw_href: String,
        label: String,
        issue_web_url: String,
        instance_base_url: String,
        project_id: i64,
        project_path: String,
    ) -> GitLabResolvedLink {
        resolve_link_for_issue(
            &raw_href,
            &label,
            &issue_web_url,
            &instance_base_url,
            project_id,
            &project_path,
        )
    }

    /// Signals cancellation for an in-flight media download identified by `cache_key`.
    pub fn cancel_media_download(cache_key: String) -> bool {
        if let Ok(mut guard) = active_download_cancels().lock() {
            guard.insert(cache_key);
            return true;
        }
        false
    }

    /// Cleans up any leftover `.tmp.*` partial media files (e.g., after iOS returns from background).
    pub fn cleanup_incomplete_media(storage_dir: String) -> bool {
        let root = PathBuf::from(&storage_dir);
        cleanup_stale_temp_files(&resolve_cache_dir(&root));
        cleanup_stale_temp_files(&resolve_offline_dir(&root));
        true
    }

    /// Downloads a trusted GitLab project upload via GitLab 17.4+ API to local sandbox cache or offline storage.
    pub async fn download_media_attachment(
        storage_dir: String,
        instance_base_url: String,
        username: String,
        project_id: i64,
        secret: String,
        filename: String,
        expected_kind: String,
        pin_offline: bool,
    ) -> Result<GitLabMediaDownloadResult, String> {
        let instance = normalize_instance_base_url(&instance_base_url)
            .map_err(|msg| GitLabError::new("invalid_url", msg).into_error_string())?;
        let token = keychain::load_token(&instance.base_url, &username)
            .map_err(|msg| GitLabError::new("keychain_error", msg).into_error_string())?
            .ok_or_else(|| {
                GitLabError::new(
                    "not_configured",
                    "本机尚未配置 GitLab Access Token，请先在设置中完成连接。",
                )
                .into_error_string()
            })?;

        let cache_key = compute_media_cache_key(&instance.base_url, project_id, &secret, &filename);
        if let Ok(mut guard) = active_download_cancels().lock() {
            guard.remove(&cache_key);
        }

        let generation = current_generation();
        let transport = NshFetchTransport;
        let (bytes, content_type) = download_upload_with_transport(
            &transport,
            &instance,
            &token,
            project_id,
            &secret,
            &filename,
            generation,
        )
        .await
        .map_err(GitLabError::into_error_string)?;

        if let Ok(mut guard) = active_download_cancels().lock() {
            if guard.remove(&cache_key) {
                return Err(GitLabError::new("cancelled", "已取消附件下载。").into_error_string());
            }
        }

        let verified = verify_media_payload(&bytes, content_type.as_deref(), &expected_kind)
            .map_err(GitLabError::into_error_string)?;

        let root = PathBuf::from(&storage_dir);
        let target_dir = if pin_offline {
            resolve_offline_dir(&root)
        } else {
            resolve_cache_dir(&root)
        };
        let cache_key_clone = cache_key.clone();
        let ext = verified.extension;
        let size_bytes = bytes.len() as i64;

        let written_path = blocking(move || {
            write_media_atomically(&target_dir, &cache_key_clone, ext, &bytes, pin_offline)
        })
        .await
        .map_err(|e| GitLabError::new("io_error", format!("媒体写入任务失败：{e}")).into_error_string())?
        .map_err(GitLabError::into_error_string)?;

        let file_url = path_to_file_url(&written_path).map_err(GitLabError::into_error_string)?;
        Ok(GitLabMediaDownloadResult {
            cache_key,
            local_path: written_path.to_string_lossy().to_string(),
            file_url,
            mime_type: verified.mime_type,
            size_bytes,
            pinned_offline: pin_offline,
        })
    }

    /// Promotes an existing cached media file into the persistent offline directory (excluded from backup).
    pub async fn promote_media_offline(
        storage_dir: String,
        source_local_path: String,
        cache_key: String,
        mime_type: String,
    ) -> Result<GitLabMediaDownloadResult, String> {
        let ext = match mime_type.as_str() {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            "image/gif" => "gif",
            "image/webp" => "webp",
            "video/quicktime" => "mov",
            _ => "mp4",
        };
        let root = PathBuf::from(&storage_dir);
        let offline_dir = resolve_offline_dir(&root);
        let src = PathBuf::from(&source_local_path);
        let cache_key_clone = cache_key.clone();

        let written_path = blocking(move || {
            copy_to_offline_dir(&src, &offline_dir, &cache_key_clone, ext)
        })
        .await
        .map_err(|e| GitLabError::new("io_error", format!("保存离线文件失败：{e}")).into_error_string())?
        .map_err(GitLabError::into_error_string)?;

        let size_bytes = std::fs::metadata(&written_path)
            .map(|m| m.len() as i64)
            .unwrap_or(0);
        let file_url = path_to_file_url(&written_path).map_err(GitLabError::into_error_string)?;

        Ok(GitLabMediaDownloadResult {
            cache_key,
            local_path: written_path.to_string_lossy().to_string(),
            file_url,
            mime_type,
            size_bytes,
            pinned_offline: true,
        })
    }
}
