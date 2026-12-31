//! Sandboxed local disk cache and persistent offline storage for GitLab Issue media (images & MP4).
//!
//! - Uses deterministic SHA-256 keys (never trusts remote filenames as filesystem paths).
//! - Validates MIME / magic bytes and strict size limits before atomically committing files.
//! - Excludes rebuildable offline media directory from Apple iCloud/Time Machine backups.
//! - Exposes local `file://` URLs directly so `<Image>` and `<Video>` read sandbox files without Base64.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use url::Url;

use super::http::GitLabError;

/// Maximum downloadable size for an image attachment (15 MB).
pub const MAX_IMAGE_BYTES: usize = 15 * 1024 * 1024;
/// Maximum downloadable size for a video attachment (100 MB).
pub const MAX_VIDEO_BYTES: usize = 100 * 1024 * 1024;
/// Total LRU cache budget for unpinned temporary media files (150 MB).
pub const MAX_CACHE_TOTAL_BYTES: i64 = 150 * 1024 * 1024;

/// Verified media type + canonical safe file extension derived from magic bytes / headers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedMediaBytes {
    pub mime_type: String,
    pub extension: &'static str,
    pub kind: &'static str,
}

/// Validates downloaded media bytes for size, non-HTML, and safe image/MP4 magic signatures.
pub fn verify_media_payload(
    bytes: &[u8],
    header_content_type: Option<&str>,
    expected_kind: &str,
) -> Result<VerifiedMediaBytes, GitLabError> {
    if bytes.is_empty() {
        return Err(GitLabError::new(
            "invalid_response",
            "附件内容为空，下载可能已中断。",
        ));
    }

    let max_bytes = if expected_kind == "video" {
        MAX_VIDEO_BYTES
    } else {
        MAX_IMAGE_BYTES
    };
    if bytes.len() > max_bytes {
        return Err(GitLabError::new(
            "file_too_large",
            format!(
                "附件体积超过限制（最大 {} MB），请在 GitLab 原页面查看。",
                max_bytes / (1024 * 1024)
            ),
        ));
    }

    // Reject HTML disguised as attachment
    let prefix = String::from_utf8_lossy(&bytes[..bytes.len().min(128)])
        .trim_start()
        .to_ascii_lowercase();
    if prefix.starts_with("<!doctype") || prefix.starts_with("<html") {
        return Err(GitLabError::new(
            "unexpected_html",
            "附件接口返回了 HTML 页面而非媒体文件，请在 GitLab 原页面查看。",
        ));
    }

    // Sniff magic bytes first (authoritative over untrusted headers/filenames)
    if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
        return Ok(VerifiedMediaBytes {
            mime_type: "image/png".to_string(),
            extension: "png",
            kind: "image",
        });
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Ok(VerifiedMediaBytes {
            mime_type: "image/jpeg".to_string(),
            extension: "jpg",
            kind: "image",
        });
    }
    if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        return Ok(VerifiedMediaBytes {
            mime_type: "image/gif".to_string(),
            extension: "gif",
            kind: "image",
        });
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Ok(VerifiedMediaBytes {
            mime_type: "image/webp".to_string(),
            extension: "webp",
            kind: "image",
        });
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        let brand = &bytes[8..12];
        if brand == b"qt  " {
            return Ok(VerifiedMediaBytes {
                mime_type: "video/quicktime".to_string(),
                extension: "mov",
                kind: "video",
            });
        }
        return Ok(VerifiedMediaBytes {
            mime_type: "video/mp4".to_string(),
            extension: "mp4",
            kind: "video",
        });
    }

    // Secondary fallback only if Content-Type explicitly matches a known safe image/mp4 type
    if let Some(ct) = header_content_type {
        let base_ct = ct.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
        match base_ct.as_str() {
            "image/png" => {
                return Ok(VerifiedMediaBytes {
                    mime_type: "image/png".to_string(),
                    extension: "png",
                    kind: "image",
                });
            }
            "image/jpeg" | "image/jpg" => {
                return Ok(VerifiedMediaBytes {
                    mime_type: "image/jpeg".to_string(),
                    extension: "jpg",
                    kind: "image",
                });
            }
            "image/webp" => {
                return Ok(VerifiedMediaBytes {
                    mime_type: "image/webp".to_string(),
                    extension: "webp",
                    kind: "image",
                });
            }
            "image/gif" => {
                return Ok(VerifiedMediaBytes {
                    mime_type: "image/gif".to_string(),
                    extension: "gif",
                    kind: "image",
                });
            }
            "video/mp4" => {
                return Ok(VerifiedMediaBytes {
                    mime_type: "video/mp4".to_string(),
                    extension: "mp4",
                    kind: "video",
                });
            }
            _ => {}
        }
    }

    Err(GitLabError::new(
        "unsupported_media_type",
        "附件格式不支持在应用内直接预览，请在 GitLab 原页面打开。",
    ))
}

/// Resolves the ephemeral cache directory for GitLab media.
pub fn resolve_cache_dir(storage_dir: &Path) -> PathBuf {
    if let Some(app_cache) = nsh_core::cache_dir() {
        app_cache.join("gitlab-media")
    } else {
        storage_dir.join("cache").join("gitlab-media")
    }
}

/// Resolves the persistent offline media directory (excluded from system backup).
pub fn resolve_offline_dir(storage_dir: &Path) -> PathBuf {
    if let Some(app_data) = nsh_core::data_dir() {
        app_data.join("gitlab-media-offline")
    } else {
        storage_dir.join("gitlab-media-offline")
    }
}

/// Marks a directory or file as excluded from iCloud / Time Machine backup on macOS & iOS.
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub fn exclude_from_apple_backup(path: &Path) {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    // Standard Apple binary plist containing `<true/>` for `com.apple.metadata:com_apple_backup_excludeItem`.
    const XATTR_NAME: &[u8] = b"com.apple.metadata:com_apple_backup_excludeItem\0";
    const XATTR_VALUE: &[u8] = b"bplist00_\x10\x11com.apple.backupd\x08\x00\x00\x00\x00\x00\x00\x01\x01\x00\x00\x00\x00\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x1c";

    unsafe extern "C" {
        fn setxattr(
            path: *const std::ffi::c_char,
            name: *const std::ffi::c_char,
            value: *const std::ffi::c_void,
            size: usize,
            position: u32,
            options: i32,
        ) -> i32;
    }

    if let Ok(c_path) = CString::new(path.as_os_str().as_bytes()) {
        unsafe {
            let _ = setxattr(
                c_path.as_ptr(),
                XATTR_NAME.as_ptr() as *const std::ffi::c_char,
                XATTR_VALUE.as_ptr() as *const std::ffi::c_void,
                XATTR_VALUE.len(),
                0,
                0,
            );
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
pub fn exclude_from_apple_backup(_path: &Path) {}

/// Atomically writes verified media bytes to `<dir>/<cache_key>.<ext>` via a temporary file.
pub fn write_media_atomically(
    target_dir: &Path,
    cache_key: &str,
    extension: &str,
    bytes: &[u8],
    exclude_backup: bool,
) -> Result<PathBuf, GitLabError> {
    if !cache_key.bytes().all(|b| b.is_ascii_hexdigit()) || cache_key.len() < 16 {
        return Err(GitLabError::new("invalid_url", "无效的本地媒体缓存键。"));
    }
    fs::create_dir_all(target_dir).map_err(|e| classify_io_error(&e))?;
    if exclude_backup {
        exclude_from_apple_backup(target_dir);
    }

    let final_path = target_dir.join(format!("{cache_key}.{extension}"));
    let tmp_path = target_dir.join(format!("{cache_key}.tmp.{}", uuid::Uuid::new_v4()));

    let write_result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_result {
        let _ = fs::remove_file(&tmp_path);
        return Err(classify_io_error(&err));
    }

    if let Err(err) = fs::rename(&tmp_path, &final_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(classify_io_error(&err));
    }
    if exclude_backup {
        exclude_from_apple_backup(&final_path);
    }

    Ok(final_path)
}

/// Promotes an already-cached media file into the persistent offline directory (excluded from backup).
pub fn copy_to_offline_dir(
    source_path: &Path,
    offline_dir: &Path,
    cache_key: &str,
    extension: &str,
) -> Result<PathBuf, GitLabError> {
    let bytes = fs::read(source_path).map_err(|e| classify_io_error(&e))?;
    write_media_atomically(offline_dir, cache_key, extension, &bytes, true)
}

/// Removes stale `.tmp.*` partial download files left behind after app suspension or interruption.
pub fn cleanup_stale_temp_files(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if name.to_string_lossy().contains(".tmp.") {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Converts a local filesystem path into a `file://` URI for `<Image>` and `<Video>`.
pub fn path_to_file_url(path: &Path) -> Result<String, GitLabError> {
    Url::from_file_path(path)
        .map(|u| u.to_string())
        .map_err(|_| GitLabError::new("io_error", "无法生成本地媒体文件路径。"))
}

fn classify_io_error(err: &std::io::Error) -> GitLabError {
    if err.kind() == std::io::ErrorKind::StorageFull
        || err.raw_os_error() == Some(28) /* ENOSPC */
    {
        return GitLabError::new("disk_full", "设备存储空间不足，无法缓存该附件。");
    }
    GitLabError::new("io_error", format!("写入本地媒体缓存失败：{err}"))
}
