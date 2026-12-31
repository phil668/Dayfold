//! Read-only GitLab REST v4 HTTP client with strict redirect blocking,
//! timeout enforcement, HTML login-page detection, and sanitized error classification.

use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;

use nsh_core::platform::{HttpCache, HttpRequest};
use nsh_core::prelude::{HttpResponse, fetch, timer};
use serde::{Deserialize, Serialize};

use super::url::{
    NormalizedInstance, build_issue_by_id_api_url, build_issue_by_path_api_url,
    build_upload_api_url, build_user_api_url,
};

const API_TIMEOUT_SECS: u64 = 15;
const MEDIA_TIMEOUT_SECS: u64 = 60;

static SESSION_GENERATION: AtomicU64 = AtomicU64::new(1);

/// Returns the current GitLab session generation (incremented on disconnect or credential switch).
pub fn current_generation() -> u64 {
    SESSION_GENERATION.load(Ordering::SeqCst)
}

/// Invalidates all in-flight GitLab requests from earlier sessions.
pub fn bump_generation() -> u64 {
    SESSION_GENERATION.fetch_add(1, Ordering::SeqCst) + 1
}

/// Structured, sanitized GitLab error (never contains tokens, auth headers, or raw response bodies).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLabError {
    /// Machine-readable error code for UI localization and routing.
    pub code: String,
    /// Optional HTTP status code when a response was received.
    pub http_status: Option<u16>,
    /// Optional `Retry-After` delay in seconds for HTTP 429.
    pub retry_after_seconds: Option<u32>,
    /// Safe human-readable diagnostic fallback (no secrets or full bodies).
    pub detail: String,
}

impl GitLabError {
    pub fn new(code: &str, detail: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            http_status: None,
            retry_after_seconds: None,
            detail: detail.into(),
        }
    }

    pub fn with_status(code: &str, status: u16, detail: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            http_status: Some(status),
            retry_after_seconds: None,
            detail: detail.into(),
        }
    }

    /// Encodes this structured error as a prefixed JSON string so TSX can parse error code/status cleanly.
    pub fn into_error_string(self) -> String {
        format!(
            "GITLAB_ERR:{}",
            serde_json::to_string(&self).unwrap_or_else(|_| format!(
                "{{\"code\":\"{}\",\"detail\":\"{}\"}}",
                self.code, self.detail
            ))
        )
    }
}

/// Authenticated GitLab user identity returned by `GET /api/v4/user`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct GitLabApiUser {
    pub id: i64,
    pub username: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct GitLabApiAssignee {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub username: String,
}

/// Unmodified GitLab Issue payload returned by `GET /api/v4/projects/:id/issues/:iid`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct GitLabApiIssue {
    pub id: i64,
    pub iid: i64,
    pub project_id: i64,
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub assignees: Vec<GitLabApiAssignee>,
    #[serde(default)]
    pub web_url: String,
    #[serde(default)]
    pub updated_at: String,
}

/// Minimal async transport trait so unit tests can inject deterministic mock responses
/// while production uses `nsh_core::prelude::fetch` (which also supports `open({ network })`).
pub trait GitLabTransport {
    fn send(
        &self,
        req: HttpRequest,
        timeout: Duration,
    ) -> Pin<Box<dyn Future<Output = Result<HttpResponse, GitLabError>> + '_>>;
}

/// Production transport backed by NSH's platform `fetch` (`NSURLSession` on macOS/iOS)
/// with strict `follow_redirects = false`, `HttpCache::NoStore`, and timeout racing.
pub struct NshFetchTransport;

struct RaceTimeout<F, T> {
    fut: Pin<Box<F>>,
    timeout: Pin<Box<T>>,
}

impl<F, T, Out> Future for RaceTimeout<F, T>
where
    F: Future<Output = Out>,
    T: Future<Output = ()>,
{
    type Output = Option<Out>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        if let Poll::Ready(v) = self.fut.as_mut().poll(cx) {
            return Poll::Ready(Some(v));
        }
        if let Poll::Ready(()) = self.timeout.as_mut().poll(cx) {
            return Poll::Ready(None);
        }
        Poll::Pending
    }
}

/// Classifies raw transport failure messages into `tls_error` vs `unreachable` without leaking secrets.
pub fn classify_transport_error(raw: &str) -> GitLabError {
    let low = raw.to_ascii_lowercase();
    if low.contains("tls")
        || low.contains("ssl")
        || low.contains("cert")
        || low.contains("x509")
        || low.contains("handshake")
        || low.contains("trust")
        || low.contains("server identity")
    {
        return GitLabError::new(
            "tls_error",
            "TLS 证书校验失败，请检查公司证书信任设置或网络代理配置。",
        );
    }
    GitLabError::new(
        "unreachable",
        "暂时无法连接 GitLab，请检查公司 Wi-Fi 或网络连接。",
    )
}

impl GitLabTransport for NshFetchTransport {
    fn send(
        &self,
        mut req: HttpRequest,
        timeout: Duration,
    ) -> Pin<Box<dyn Future<Output = Result<HttpResponse, GitLabError>> + '_>> {
        // Enforce non-negotiable transport invariants even if caller forgot.
        req.follow_redirects = false;
        req.cache = HttpCache::NoStore;
        Box::pin(async move {
            let raced = RaceTimeout {
                fut: Box::pin(fetch(req)),
                timeout: Box::pin(timer(timeout)),
            }
            .await;
            match raced {
                None => Err(GitLabError::new(
                    "unreachable",
                    "请求 GitLab 超时，请检查公司 Wi-Fi 或稍后重试。",
                )),
                Some(Ok(resp)) => Ok(resp),
                Some(Err(err_msg)) => Err(classify_transport_error(&err_msg)),
            }
        })
    }
}

/// Builds a strictly scoped read-only `GET` request carrying `PRIVATE-TOKEN` ONLY to `url`.
pub fn build_authenticated_get(url: String, token: &str, accept: &str) -> HttpRequest {
    let mut req = HttpRequest::get(url)
        .header("PRIVATE-TOKEN", token.trim())
        .header("Accept", accept)
        .cache(HttpCache::NoStore);
    req.follow_redirects = false;
    req
}

fn looks_like_html_body(body: &[u8]) -> bool {
    let prefix_len = body.len().min(256);
    let text = String::from_utf8_lossy(&body[..prefix_len]);
    let trimmed = text.trim_start().to_ascii_lowercase();
    trimmed.starts_with("<!doctype html")
        || trimmed.starts_with("<html")
        || trimmed.starts_with("<!--") && trimmed.contains("<html")
}

fn parse_retry_after(resp: &HttpResponse) -> Option<u32> {
    resp.header("retry-after")
        .and_then(|v| v.trim().parse::<u32>().ok())
        .filter(|s| *s > 0 && *s <= 3600)
}

/// Validates HTTP status and detects redirects, auth failures, rate limits, and HTML login pages.
pub fn validate_http_status(resp: &HttpResponse, expect_json: bool) -> Result<(), GitLabError> {
    let status = resp.status();
    if (300..400).contains(&status) {
        return Err(GitLabError::with_status(
            "redirect_blocked",
            status,
            "GitLab 返回了跳转响应；为保护凭证，已阻止携带 Token 自动跳转。",
        ));
    }
    if status == 401 {
        return Err(GitLabError::with_status(
            "unauthorized",
            status,
            "GitLab 身份认证失败（401），请检查 Access Token 是否有效或已过期。",
        ));
    }
    if status == 403 {
        return Err(GitLabError::with_status(
            "forbidden",
            status,
            "没有权限访问该 GitLab 资源（403），请确认 Token 包含 read_api 权限且账号有权访问项目。",
        ));
    }
    if status == 404 {
        return Err(GitLabError::with_status(
            "not_found",
            status,
            "未找到 Issue 或没有查看权限（404），请检查实例子路径、项目路径与编号。",
        ));
    }
    if status == 429 {
        let retry_after = parse_retry_after(resp);
        return Err(GitLabError {
            code: "rate_limited".to_string(),
            http_status: Some(status),
            retry_after_seconds: retry_after,
            detail: match retry_after {
                Some(sec) => format!("GitLab 请求过于频繁（429），请在 {sec} 秒后重试。"),
                None => "GitLab 请求过于频繁（429），请稍后手动重试。".to_string(),
            },
        });
    }
    if status >= 500 || !resp.ok() {
        return Err(GitLabError::with_status(
            "server_error",
            status,
            format!("GitLab 服务返回异常状态（HTTP {status}），请稍后手动重试。"),
        ));
    }

    if expect_json {
        let ct = resp
            .header("content-type")
            .unwrap_or("")
            .to_ascii_lowercase();
        if ct.contains("text/html") || looks_like_html_body(&resp.body) {
            return Err(GitLabError::with_status(
                "unexpected_html",
                status,
                "GitLab 返回了网页登录内容而非 API 数据，请检查实例地址、网络认证或 Token。",
            ));
        }
    } else if looks_like_html_body(&resp.body) {
        return Err(GitLabError::with_status(
            "unexpected_html",
            status,
            "附件接口返回了登录网页而非文件内容，请在 GitLab 原页面查看。",
        ));
    }

    Ok(())
}

/// Tests authentication via `GET <instance>/api/v4/user`.
pub async fn test_connection_with_transport<T: GitLabTransport>(
    transport: &T,
    instance: &NormalizedInstance,
    token: &str,
) -> Result<GitLabApiUser, GitLabError> {
    if token.trim().is_empty() {
        return Err(GitLabError::new(
            "unauthorized",
            "请输入 GitLab Personal Access Token。",
        ));
    }
    let url = build_user_api_url(instance);
    let req = build_authenticated_get(url, token, "application/json");
    let resp = transport
        .send(req, Duration::from_secs(API_TIMEOUT_SECS))
        .await?;
    validate_http_status(&resp, true)?;
    let user: GitLabApiUser = serde_json::from_slice(&resp.body).map_err(|_| {
        GitLabError::with_status(
            "invalid_response",
            resp.status(),
            "无法解析 GitLab 用户信息响应。",
        )
    })?;
    if user.username.trim().is_empty() {
        return Err(GitLabError::with_status(
            "invalid_response",
            resp.status(),
            "GitLab 返回的用户信息缺少用户名。",
        ));
    }
    Ok(user)
}

/// Fetches a GitLab Issue by encoded project path + IID (`GET /api/v4/projects/:encoded_path/issues/:iid`).
pub async fn fetch_issue_by_path_with_transport<T: GitLabTransport>(
    transport: &T,
    instance: &NormalizedInstance,
    token: &str,
    encoded_project_path: &str,
    expected_iid: i64,
    generation: u64,
) -> Result<GitLabApiIssue, GitLabError> {
    let url = build_issue_by_path_api_url(instance, encoded_project_path, expected_iid);
    let req = build_authenticated_get(url, token, "application/json");
    let resp = transport
        .send(req, Duration::from_secs(API_TIMEOUT_SECS))
        .await?;
    if current_generation() != generation {
        return Err(GitLabError::new("cancelled", "凭证已变更，已丢弃过期的响应。"));
    }
    validate_http_status(&resp, true)?;
    let issue: GitLabApiIssue = serde_json::from_slice(&resp.body).map_err(|_| {
        GitLabError::with_status(
            "invalid_response",
            resp.status(),
            "无法解析 GitLab Issue 响应数据。",
        )
    })?;
    if issue.iid != expected_iid || issue.project_id <= 0 {
        return Err(GitLabError::with_status(
            "invalid_response",
            resp.status(),
            "GitLab 返回的 Issue 编号或项目 ID 与请求不匹配。",
        ));
    }
    Ok(issue)
}

/// Refreshes a GitLab Issue by stored numeric `project_id` + `iid` (`GET /api/v4/projects/:id/issues/:iid`).
pub async fn fetch_issue_by_id_with_transport<T: GitLabTransport>(
    transport: &T,
    instance: &NormalizedInstance,
    token: &str,
    project_id: i64,
    expected_iid: i64,
    generation: u64,
) -> Result<GitLabApiIssue, GitLabError> {
    let url = build_issue_by_id_api_url(instance, project_id, expected_iid);
    let req = build_authenticated_get(url, token, "application/json");
    let resp = transport
        .send(req, Duration::from_secs(API_TIMEOUT_SECS))
        .await?;
    if current_generation() != generation {
        return Err(GitLabError::new("cancelled", "凭证已变更，已丢弃过期的响应。"));
    }
    validate_http_status(&resp, true)?;
    let issue: GitLabApiIssue = serde_json::from_slice(&resp.body).map_err(|_| {
        GitLabError::with_status(
            "invalid_response",
            resp.status(),
            "无法解析 GitLab Issue 响应数据。",
        )
    })?;
    if issue.iid != expected_iid || issue.project_id != project_id {
        return Err(GitLabError::with_status(
            "invalid_response",
            resp.status(),
            "GitLab 返回的 Issue 项目 ID 或编号与已关联记录不一致。",
        ));
    }
    Ok(issue)
}

/// Downloads a private project upload via GitLab 17.4+ API:
/// `GET <instance>/api/v4/projects/:project_id/uploads/:secret/:filename`.
pub async fn download_upload_with_transport<T: GitLabTransport>(
    transport: &T,
    instance: &NormalizedInstance,
    token: &str,
    project_id: i64,
    secret: &str,
    filename: &str,
    generation: u64,
) -> Result<(Vec<u8>, Option<String>), GitLabError> {
    let url = build_upload_api_url(instance, project_id, secret, filename)
        .map_err(|msg| GitLabError::new("invalid_url", msg))?;
    let req = build_authenticated_get(url, token, "*/*");
    let resp = transport
        .send(req, Duration::from_secs(MEDIA_TIMEOUT_SECS))
        .await?;
    if current_generation() != generation {
        return Err(GitLabError::new("cancelled", "已取消附件下载。"));
    }
    if resp.status() == 404 {
        return Err(GitLabError::with_status(
            "upload_unsupported",
            404,
            "当前 GitLab 实例不支持附件下载接口（需 GitLab 17.4+）或附件不存在，请在 GitLab 原页面查看。",
        ));
    }
    validate_http_status(&resp, false)?;
    let ct = resp.header("content-type").map(|s| s.to_string());
    Ok((resp.body, ct))
}
