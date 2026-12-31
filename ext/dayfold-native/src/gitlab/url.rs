//! Strict URL normalization, GitLab Issue link parsing, API URL construction,
//! and Markdown link/upload resolution with path-boundary and project-ownership checks.

use percent_encoding::{AsciiSet, CONTROLS, percent_decode_str, utf8_percent_encode};
use url::Url;

/// RFC 3986 unreserved characters are left intact; everything else (including `/`, `%`, spaces, UTF-8)
/// is percent-encoded so a project path or upload segment is safely encoded as ONE path parameter.
const PATH_SEGMENT_ENCODE_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'!')
    .add(b'"')
    .add(b'#')
    .add(b'$')
    .add(b'%')
    .add(b'&')
    .add(b'\'')
    .add(b'(')
    .add(b')')
    .add(b'*')
    .add(b'+')
    .add(b',')
    .add(b'/')
    .add(b':')
    .add(b';')
    .add(b'<')
    .add(b'=')
    .add(b'>')
    .add(b'?')
    .add(b'@')
    .add(b'[')
    .add(b'\\')
    .add(b']')
    .add(b'^')
    .add(b'`')
    .add(b'{')
    .add(b'|')
    .add(b'}');

/// Validated, normalized GitLab instance base URL (HTTPS only, no userinfo/query/fragment, no trailing slash).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NormalizedInstance {
    /// Canonical base URL without trailing slash, e.g. `https://gitlab.example.com/gitlab`.
    pub base_url: String,
    /// Lowercase hostname, e.g. `gitlab.example.com`.
    pub host: String,
    /// Effective TCP port (443 for default HTTPS).
    pub port: u16,
    /// Normalized subpath prefix without trailing slash (`""` or `"/gitlab"`).
    pub base_path: String,
}

/// Validated components parsed from a pasted GitLab Issue URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedIssueUrl {
    /// Normalized instance base URL that this issue belongs to.
    pub instance_base_url: String,
    /// Decoded project path (`"forms/buildpack/xbk_vue_romulus"`).
    pub project_path: String,
    /// Single-parameter percent-encoded project path (`"forms%2Fbuildpack%2Fxbk_vue_romulus"`).
    pub encoded_project_path: String,
    /// Project-scoped issue IID (positive integer).
    pub iid: i64,
    /// Canonical issue web URL stripped of query and fragment.
    pub canonical_web_url: String,
}

/// Classification of a Markdown link or image target relative to a GitLab issue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedMarkdownTarget {
    /// Original raw `href` / `src` from Markdown.
    pub raw_url: String,
    /// Safe resolved absolute URL (empty when rejected as dangerous scheme).
    pub resolved_url: String,
    /// Whether this URL is safe to open externally or handle.
    pub is_safe: bool,
    /// Whether this target points outside the issue's GitLab instance.
    pub is_external: bool,
    /// Whether this target is a verified upload belonging to the issue's GitLab project.
    pub is_trusted_upload: bool,
    /// Upload secret when `is_trusted_upload` is true.
    pub upload_secret: Option<String>,
    /// Decoded upload filename when `is_trusted_upload` is true.
    pub upload_filename: Option<String>,
    /// Media kind inferred from extension: `"image"`, `"video"`, or `"file"`.
    pub media_kind: String,
    /// Optional rejection/classification reason.
    pub reason: Option<String>,
}

/// Percent-encodes a string as a single URL path segment (encoding `/`, spaces, UTF-8, etc.).
pub fn encode_path_param(raw: &str) -> String {
    utf8_percent_encode(raw, PATH_SEGMENT_ENCODE_SET).to_string()
}

fn has_control_or_backslash(s: &str) -> bool {
    s.bytes().any(|b| b < 0x20 || b == 0x7f || b == b'\\')
}

fn contains_encoded_traversal_or_sep(raw: &str) -> bool {
    let low = raw.to_ascii_lowercase();
    low.contains("%2f") || low.contains("%5c") || low.contains("%00")
}

fn contains_double_encoded_bypass(decoded: &str) -> bool {
    let low = decoded.to_ascii_lowercase();
    low.contains("%2f") || low.contains("%5c") || low.contains("%2e") || low.contains("%00")
}

/// Decodes a single raw URL path segment once, rejecting traversal, encoded separators, and double-encoding.
fn decode_safe_segment(raw_seg: &str) -> Result<String, String> {
    if raw_seg.is_empty() {
        return Err("URL 路径包含空片段。".to_string());
    }
    if has_control_or_backslash(raw_seg) || contains_encoded_traversal_or_sep(raw_seg) {
        return Err("URL 路径包含非法编码或分隔符。".to_string());
    }
    let decoded = percent_decode_str(raw_seg)
        .decode_utf8()
        .map_err(|_| "URL 路径包含无效 UTF-8 编码。".to_string())?
        .into_owned();
    if decoded.is_empty()
        || decoded == "."
        || decoded == ".."
        || decoded.contains('/')
        || decoded.contains('\\')
        || has_control_or_backslash(&decoded)
        || contains_double_encoded_bypass(&decoded)
    {
        return Err("URL 路径包含非法穿越或双重编码片段。".to_string());
    }
    Ok(decoded)
}

/// Validates and normalizes a GitLab instance base URL (HTTPS only).
pub fn normalize_instance_base_url(raw: &str) -> Result<NormalizedInstance, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("请输入 GitLab 实例地址（HTTPS）。".to_string());
    }
    if has_control_or_backslash(trimmed) {
        return Err("GitLab 实例地址包含非法字符。".to_string());
    }
    if trimmed.contains('@') {
        // Fast check before URL parsing in case userinfo is embedded.
        if let Ok(parsed) = Url::parse(trimmed) {
            if !parsed.username().is_empty() || parsed.password().is_some() {
                return Err("GitLab 实例地址不得包含用户名或密码。".to_string());
            }
        }
    }
    let parsed = Url::parse(trimmed).map_err(|_| "GitLab 实例地址格式无效。".to_string())?;
    if parsed.scheme() != "https" {
        return Err("GitLab 实例地址仅支持 HTTPS 协议。".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("GitLab 实例地址不得包含用户名或密码。".to_string());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("GitLab 实例地址不得包含查询参数或锚点。".to_string());
    }
    let host = parsed
        .host_str()
        .filter(|h| !h.is_empty())
        .ok_or_else(|| "GitLab 实例地址缺少主机名。".to_string())?
        .to_ascii_lowercase();
    let port = parsed.port_or_known_default().unwrap_or(443);

    // Inspect raw path portion from the original input to catch dot-segments before URL normalization hides them.
    let after_scheme = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("HTTPS://"))
        .unwrap_or(trimmed);
    let raw_path = after_scheme
        .find('/')
        .map(|idx| &after_scheme[idx..])
        .unwrap_or("");
    let raw_path_trimmed = raw_path.trim_end_matches('/');

    let mut clean_segments: Vec<String> = Vec::new();
    if !raw_path_trimmed.is_empty() {
        let stripped = raw_path_trimmed.trim_start_matches('/');
        if !stripped.is_empty() {
            for seg in stripped.split('/') {
                let decoded = decode_safe_segment(seg)?;
                clean_segments.push(encode_path_param(&decoded));
            }
        }
    }

    let base_path = if clean_segments.is_empty() {
        String::new()
    } else {
        format!("/{}", clean_segments.join("/"))
    };

    let authority = if parsed.port().is_some() && port != 443 {
        format!("{host}:{port}")
    } else {
        host.clone()
    };
    let base_url = format!("https://{authority}{base_path}");

    Ok(NormalizedInstance {
        base_url,
        host,
        port,
        base_path,
    })
}

/// Extracts raw path (without scheme/authority/query/fragment) from a URL string.
fn extract_raw_path(raw_url: &str) -> Result<&str, String> {
    let trimmed = raw_url.trim();
    let after_scheme = trimmed
        .split_once("://")
        .map(|(_, rest)| rest)
        .ok_or_else(|| "Issue 链接格式无效。".to_string())?;
    let without_frag = after_scheme.split('#').next().unwrap_or(after_scheme);
    let without_query = without_frag.split('?').next().unwrap_or(without_frag);
    let path_start = without_query
        .find('/')
        .ok_or_else(|| "Issue 链接缺少路径。".to_string())?;
    Ok(&without_query[path_start..])
}

/// Parses and validates a pasted GitLab Issue URL against the configured instance.
pub fn parse_issue_url(
    raw_url: &str,
    instance: &NormalizedInstance,
) -> Result<ParsedIssueUrl, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("请粘贴 GitLab Issue 链接。".to_string());
    }
    if has_control_or_backslash(trimmed) {
        return Err("Issue 链接包含非法字符。".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "Issue 链接格式无效。".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Issue 链接必须使用 HTTPS 协议。".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Issue 链接不得包含用户名或密码。".to_string());
    }
    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .unwrap_or_default();
    let port = parsed.port_or_known_default().unwrap_or(443);
    if host != instance.host || port != instance.port {
        return Err("该链接与当前配置的 GitLab 实例主机或端口不匹配。".to_string());
    }

    let raw_path = extract_raw_path(trimmed)?;
    // Strict instance subpath boundary check: `/gitlab` matches `/gitlab/...`, NEVER `/gitlab-other/...`.
    let rel_path = if instance.base_path.is_empty() {
        raw_path
    } else {
        let prefix_with_slash = format!("{}/", instance.base_path);
        match raw_path.strip_prefix(&prefix_with_slash) {
            Some(rest) => rest,
            None => {
                return Err("该链接与当前配置的 GitLab 实例子路径不匹配。".to_string());
            }
        }
    };

    let rel_trimmed = rel_path.trim_start_matches('/').trim_end_matches('/');
    let (raw_project_path, raw_iid_tail) = rel_trimmed
        .split_once("/-/issues/")
        .ok_or_else(|| "仅支持标准 GitLab Issue 链接（.../-/issues/<编号>）。".to_string())?;

    if raw_project_path.is_empty() || raw_iid_tail.is_empty() {
        return Err("Issue 链接缺少项目路径或编号。".to_string());
    }
    if raw_iid_tail.contains('/') || raw_iid_tail.contains('-') {
        return Err("Issue 链接编号部分格式无效。".to_string());
    }
    if !raw_iid_tail.bytes().all(|b| b.is_ascii_digit()) {
        return Err("Issue 编号必须为正整数。".to_string());
    }
    let iid: i64 = raw_iid_tail
        .parse()
        .ok()
        .filter(|v: &i64| *v > 0)
        .ok_or_else(|| "Issue 编号必须为正整数。".to_string())?;

    let mut decoded_segments: Vec<String> = Vec::new();
    let mut canonical_segments: Vec<String> = Vec::new();
    for seg in raw_project_path.split('/') {
        let decoded = decode_safe_segment(seg)?;
        canonical_segments.push(encode_path_param(&decoded));
        decoded_segments.push(decoded);
    }
    if decoded_segments.is_empty() {
        return Err("Issue 链接缺少有效的项目路径。".to_string());
    }

    let project_path = decoded_segments.join("/");
    let encoded_project_path = encode_path_param(&project_path);
    let canonical_web_url = format!(
        "{}/{}/-/issues/{}",
        instance.base_url,
        canonical_segments.join("/"),
        iid
    );

    Ok(ParsedIssueUrl {
        instance_base_url: instance.base_url.clone(),
        project_path,
        encoded_project_path,
        iid,
        canonical_web_url,
    })
}

/// Builds `GET <instance>/api/v4/user` without resetting subpath prefixes.
pub fn build_user_api_url(instance: &NormalizedInstance) -> String {
    format!("{}/api/v4/user", instance.base_url)
}

/// Builds `GET <instance>/api/v4/projects/<encoded_path>/issues/<iid>`.
pub fn build_issue_by_path_api_url(
    instance: &NormalizedInstance,
    encoded_project_path: &str,
    iid: i64,
) -> String {
    format!(
        "{}/api/v4/projects/{}/issues/{}",
        instance.base_url, encoded_project_path, iid
    )
}

/// Builds `GET <instance>/api/v4/projects/<project_id>/issues/<iid>`.
pub fn build_issue_by_id_api_url(
    instance: &NormalizedInstance,
    project_id: i64,
    iid: i64,
) -> String {
    format!(
        "{}/api/v4/projects/{}/issues/{}",
        instance.base_url, project_id, iid
    )
}

/// Builds `GET <instance>/api/v4/projects/<project_id>/uploads/<secret>/<filename>` with per-segment encoding.
pub fn build_upload_api_url(
    instance: &NormalizedInstance,
    project_id: i64,
    secret: &str,
    filename: &str,
) -> Result<String, String> {
    if project_id <= 0 {
        return Err("无效的 GitLab 项目 ID。".to_string());
    }
    let clean_secret = decode_safe_segment(secret)?;
    let clean_filename = decode_safe_segment(filename)?;
    if !clean_secret
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("附件密钥格式无效。".to_string());
    }
    Ok(format!(
        "{}/api/v4/projects/{}/uploads/{}/{}",
        instance.base_url,
        project_id,
        encode_path_param(&clean_secret),
        encode_path_param(&clean_filename),
    ))
}

/// Infers media category from filename or URL path extension.
pub fn infer_media_kind(name_or_url: &str) -> &'static str {
    let without_query = name_or_url.split('?').next().unwrap_or(name_or_url);
    let without_frag = without_query.split('#').next().unwrap_or(without_query);
    let ext = without_frag
        .rsplit('.')
        .next()
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "heic" => "image",
        "mp4" | "m4v" | "mov" => "video",
        _ => "file",
    }
}

/// Validates and extracts `(secret, filename)` from a path tail `<secret>/<filename>`.
fn parse_upload_secret_and_filename(tail: &str) -> Option<(String, String)> {
    let clean_tail = tail.split('?').next().unwrap_or(tail);
    let clean_tail = clean_tail.split('#').next().unwrap_or(clean_tail);
    let (raw_secret, raw_filename) = clean_tail.split_once('/')?;
    if raw_filename.contains('/') {
        return None;
    }
    let secret = decode_safe_segment(raw_secret).ok()?;
    let filename = decode_safe_segment(raw_filename).ok()?;
    if secret.len() < 8
        || !secret
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    Some((secret, filename))
}

/// Resolves a Markdown link or image URL relative to a GitLab issue, detecting safe external links
/// and verifying project ownership for GitLab uploads (preserving `/gitlab` subpath prefixes).
pub fn resolve_markdown_target(
    raw_href: &str,
    issue_web_url: &str,
    instance_base_url: &str,
    project_id: i64,
    project_path: &str,
) -> ResolvedMarkdownTarget {
    let trimmed = raw_href.trim();
    let kind = infer_media_kind(trimmed).to_string();

    if trimmed.is_empty() || has_control_or_backslash(trimmed) {
        return ResolvedMarkdownTarget {
            raw_url: raw_href.to_string(),
            resolved_url: String::new(),
            is_safe: false,
            is_external: false,
            is_trusted_upload: false,
            upload_secret: None,
            upload_filename: None,
            media_kind: kind,
            reason: Some("empty_or_invalid_url".to_string()),
        };
    }

    // Reject dangerous URI schemes explicitly.
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("javascript:")
        || lower.starts_with("vbscript:")
        || lower.starts_with("data:")
        || lower.starts_with("file:")
        || lower.starts_with("blob:")
        || lower.starts_with("about:")
    {
        return ResolvedMarkdownTarget {
            raw_url: raw_href.to_string(),
            resolved_url: String::new(),
            is_safe: false,
            is_external: true,
            is_trusted_upload: false,
            upload_secret: None,
            upload_filename: None,
            media_kind: kind,
            reason: Some("unsafe_scheme".to_string()),
        };
    }

    let instance = match normalize_instance_base_url(instance_base_url) {
        Ok(inst) => inst,
        Err(_) => {
            return ResolvedMarkdownTarget {
                raw_url: raw_href.to_string(),
                resolved_url: String::new(),
                is_safe: false,
                is_external: true,
                is_trusted_upload: false,
                upload_secret: None,
                upload_filename: None,
                media_kind: kind,
                reason: Some("invalid_instance".to_string()),
            };
        }
    };

    // Case 1: GitLab project-relative upload `/uploads/<secret>/<filename>`
    // Do NOT let leading `/` reset the `/gitlab` subpath prefix!
    if let Some(tail) = trimmed.strip_prefix("/uploads/") {
        if let Some((secret, filename)) = parse_upload_secret_and_filename(tail) {
            let encoded_proj_segments = project_path
                .split('/')
                .map(encode_path_param)
                .collect::<Vec<_>>()
                .join("/");
            let resolved_url = format!(
                "{}/{}/uploads/{}/{}",
                instance.base_url,
                encoded_proj_segments,
                encode_path_param(&secret),
                encode_path_param(&filename),
            );
            return ResolvedMarkdownTarget {
                raw_url: raw_href.to_string(),
                resolved_url,
                is_safe: true,
                is_external: false,
                is_trusted_upload: true,
                upload_secret: Some(secret),
                upload_filename: Some(filename.clone()),
                media_kind: infer_media_kind(&filename).to_string(),
                reason: None,
            };
        }
    }

    // Case 2: Root-relative `/-/project/<id>/uploads/<secret>/<filename>` (preserve `/gitlab` prefix)
    if let Some(after_proj) = trimmed.strip_prefix("/-/project/") {
        if let Some((id_str, upload_tail)) = after_proj.split_once("/uploads/") {
            if let Ok(parsed_pid) = id_str.parse::<i64>() {
                if let Some((secret, filename)) = parse_upload_secret_and_filename(upload_tail) {
                    let resolved_url = format!(
                        "{}/-/project/{}/uploads/{}/{}",
                        instance.base_url,
                        parsed_pid,
                        encode_path_param(&secret),
                        encode_path_param(&filename),
                    );
                    let owns_project = parsed_pid == project_id;
                    return ResolvedMarkdownTarget {
                        raw_url: raw_href.to_string(),
                        resolved_url,
                        is_safe: true,
                        is_external: false,
                        is_trusted_upload: owns_project,
                        upload_secret: if owns_project { Some(secret) } else { None },
                        upload_filename: if owns_project { Some(filename.clone()) } else { None },
                        media_kind: infer_media_kind(&filename).to_string(),
                        reason: if owns_project {
                            None
                        } else {
                            Some("upload_project_mismatch".to_string())
                        },
                    };
                }
            }
        }
    }

    // Case 3: Fragment anchor (`#note_123`)
    if trimmed.starts_with('#') {
        let base = issue_web_url.split('#').next().unwrap_or(issue_web_url);
        return ResolvedMarkdownTarget {
            raw_url: raw_href.to_string(),
            resolved_url: format!("{base}{trimmed}"),
            is_safe: true,
            is_external: false,
            is_trusted_upload: false,
            upload_secret: None,
            upload_filename: None,
            media_kind: "file".to_string(),
            reason: None,
        };
    }

    // Case 4: `mailto:`
    if lower.starts_with("mailto:") {
        return ResolvedMarkdownTarget {
            raw_url: raw_href.to_string(),
            resolved_url: trimmed.to_string(),
            is_safe: true,
            is_external: true,
            is_trusted_upload: false,
            upload_secret: None,
            upload_filename: None,
            media_kind: "file".to_string(),
            reason: None,
        };
    }

    // Resolve relative or absolute URL against `issue_web_url`.
    let base_url = Url::parse(issue_web_url)
        .or_else(|_| Url::parse(&format!("{}/", instance.base_url)))
        .ok();
    let resolved = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        Url::parse(trimmed).ok()
    } else if trimmed.starts_with('/') {
        // Root-relative path: if it already starts with instance.base_path, join against origin;
        // otherwise keep subpath prefix intact when resolving against instance origin.
        let origin_str = if instance.port != 443 {
            format!("https://{}:{}", instance.host, instance.port)
        } else {
            format!("https://{}", instance.host)
        };
        if !instance.base_path.is_empty()
            && !trimmed.starts_with(&format!("{}/", instance.base_path))
            && trimmed != instance.base_path
        {
            Url::parse(&format!("{}{}", instance.base_url, trimmed)).ok()
        } else {
            Url::parse(&format!("{origin_str}{trimmed}")).ok()
        }
    } else {
        base_url.and_then(|b| b.join(trimmed).ok())
    };

    let Some(resolved) = resolved else {
        return ResolvedMarkdownTarget {
            raw_url: raw_href.to_string(),
            resolved_url: String::new(),
            is_safe: false,
            is_external: true,
            is_trusted_upload: false,
            upload_secret: None,
            upload_filename: None,
            media_kind: kind,
            reason: Some("invalid_url".to_string()),
        };
    };

    if resolved.scheme() != "https" && resolved.scheme() != "http" {
        return ResolvedMarkdownTarget {
            raw_url: raw_href.to_string(),
            resolved_url: String::new(),
            is_safe: false,
            is_external: true,
            is_trusted_upload: false,
            upload_secret: None,
            upload_filename: None,
            media_kind: kind,
            reason: Some("unsafe_scheme".to_string()),
        };
    }

    let resolved_str = resolved.to_string();
    let resolved_host = resolved
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .unwrap_or_default();
    let resolved_port = resolved.port_or_known_default().unwrap_or(0);
    let same_origin =
        resolved.scheme() == "https" && resolved_host == instance.host && resolved_port == instance.port;

    if !same_origin {
        return ResolvedMarkdownTarget {
            raw_url: raw_href.to_string(),
            resolved_url: resolved_str,
            is_safe: true,
            is_external: true,
            is_trusted_upload: false,
            upload_secret: None,
            upload_filename: None,
            media_kind: infer_media_kind(resolved.path()).to_string(),
            reason: Some("external_origin".to_string()),
        };
    }

    // Same origin: check instance subpath boundary and upload ownership.
    let path = resolved.path();
    let rel = if instance.base_path.is_empty() {
        Some(path.trim_start_matches('/'))
    } else {
        path.strip_prefix(&format!("{}/", instance.base_path))
    };

    let Some(rel) = rel else {
        return ResolvedMarkdownTarget {
            raw_url: raw_href.to_string(),
            resolved_url: resolved_str,
            is_safe: true,
            is_external: true,
            is_trusted_upload: false,
            upload_secret: None,
            upload_filename: None,
            media_kind: infer_media_kind(path).to_string(),
            reason: Some("instance_path_mismatch".to_string()),
        };
    };

    // Check `/-/project/<id>/uploads/<secret>/<filename>`
    if let Some(after_proj) = rel.strip_prefix("-/project/") {
        if let Some((id_str, upload_tail)) = after_proj.split_once("/uploads/") {
            if let Ok(parsed_pid) = id_str.parse::<i64>() {
                if let Some((secret, filename)) = parse_upload_secret_and_filename(upload_tail) {
                    let owns_project = parsed_pid == project_id;
                    return ResolvedMarkdownTarget {
                        raw_url: raw_href.to_string(),
                        resolved_url: resolved_str,
                        is_safe: true,
                        is_external: false,
                        is_trusted_upload: owns_project,
                        upload_secret: if owns_project { Some(secret) } else { None },
                        upload_filename: if owns_project { Some(filename.clone()) } else { None },
                        media_kind: infer_media_kind(&filename).to_string(),
                        reason: if owns_project {
                            None
                        } else {
                            Some("upload_project_mismatch".to_string())
                        },
                    };
                }
            }
        }
    }

    // Check `<project_path>/uploads/<secret>/<filename>`
    if let Some((raw_proj, upload_tail)) = rel.split_once("/uploads/") {
        if let Some((secret, filename)) = parse_upload_secret_and_filename(upload_tail) {
            let decoded_proj: Result<Vec<String>, String> = raw_proj
                .split('/')
                .map(decode_safe_segment)
                .collect();
            let owns_project = decoded_proj
                .map(|segs| segs.join("/") == project_path)
                .unwrap_or(false);
            return ResolvedMarkdownTarget {
                raw_url: raw_href.to_string(),
                resolved_url: resolved_str,
                is_safe: true,
                is_external: false,
                is_trusted_upload: owns_project,
                upload_secret: if owns_project { Some(secret) } else { None },
                upload_filename: if owns_project { Some(filename.clone()) } else { None },
                media_kind: infer_media_kind(&filename).to_string(),
                reason: if owns_project {
                    None
                } else {
                    Some("upload_project_mismatch".to_string())
                },
            };
        }
    }

    // Normal same-instance GitLab link (e.g., `../issues/67`)
    ResolvedMarkdownTarget {
        raw_url: raw_href.to_string(),
        resolved_url: resolved_str,
        is_safe: true,
        is_external: false,
        is_trusted_upload: false,
        upload_secret: None,
        upload_filename: None,
        media_kind: infer_media_kind(path).to_string(),
        reason: None,
    }
}
