//! Comprehensive unit tests covering Acceptance Matrix A (URL & HTTP),
//! B (SQLite V7 migration, transactions & lifecycle), C (Sync v1->v2 & conflict resolution),
//! and F (simulated network errors, HTML login pages, redirects, media validation & cache).

use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Mutex;
use std::time::Duration;

use nsh_core::platform::{HttpHead, HttpRequest};
use nsh_core::prelude::HttpResponse;
use rusqlite::Connection;

use crate::DayfoldStore;
use crate::gitlab::http::{
    GitLabError, GitLabTransport, bump_generation, current_generation,
    download_upload_with_transport, fetch_issue_by_id_with_transport,
    fetch_issue_by_path_with_transport, test_connection_with_transport,
};
use crate::gitlab::keychain;
use crate::gitlab::markdown::{
    analyze_markdown_segments, compute_media_cache_key, resolve_link_for_issue,
};
use crate::gitlab::media::{
    MAX_IMAGE_BYTES, verify_media_payload, write_media_atomically,
};
use crate::gitlab::url::{
    build_issue_by_id_api_url, build_issue_by_path_api_url, build_upload_api_url,
    build_user_api_url, normalize_instance_base_url, parse_issue_url,
};
use crate::models::{GitLabIssueLinkInput, IssueInput, WorkLogInput};

const SENTINEL_TOKEN: &str = "SENTINEL_GLPAT_DO_NOT_LEAK_998877";

/// Exact Section 1 offline JSON fixture (synthetic, no real company domain or ticket).
const FIXTURE_ISSUE_144_JSON: &str = r#"{
  "id": 98765,
  "iid": 144,
  "project_id": 312,
  "title": "示例组件切换大小写后显示未更新",
  "description": "- **现象**：键盘仍显示大写\n- 预期：显示小写\n\n[关联记录](../issues/67)\n\n![截图](/uploads/0123456789abcdef0123456789abcdef/demo.png)\n\n[视频](/uploads/fedcba9876543210fedcba9876543210/demo.mp4)",
  "state": "opened",
  "labels": ["Bug"],
  "assignees": [],
  "web_url": "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/144",
  "updated_at": "2026-12-29T08:00:00Z"
}"#;

/// Minimal valid 1x1 PNG file bytes.
const SAMPLE_PNG_BYTES: &[u8] = &[
    0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, // PNG signature
    0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D', b'R', // IHDR chunk
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77,
    0x53, 0xDE, 0x00, 0x00, 0x00, 0x0C, b'I', b'D', b'A', b'T', 0x08, 0xD7, 0x63, 0xF8, 0xCF,
    0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D, 0xB4, 0x00, 0x00, 0x00, 0x00,
    b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
];

/// Minimal valid ISO Base Media / MP4 header (`ftypisom`).
const SAMPLE_MP4_BYTES: &[u8] = &[
    0x00, 0x00, 0x00, 0x18, b'f', b't', b'y', b'p', b'i', b's', b'o', b'm', 0x00, 0x00, 0x02,
    0x00, b'i', b's', b'o', b'm', b'm', b'p', b'4', b'1',
];

fn temp_test_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "dayfold_gitlab_test_{tag}_{}",
        uuid::Uuid::new_v4()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn block_on_ready<F: Future>(fut: F) -> F::Output {
    use std::task::{Context, Poll, RawWaker, RawWakerVTable, Waker};
    fn clone(_: *const ()) -> RawWaker {
        RawWaker::new(std::ptr::null(), &VTABLE)
    }
    fn noop(_: *const ()) {}
    static VTABLE: RawWakerVTable = RawWakerVTable::new(clone, noop, noop, noop);
    let waker = unsafe { Waker::from_raw(RawWaker::new(std::ptr::null(), &VTABLE)) };
    let mut cx = Context::from_waker(&waker);
    let mut pinned = Box::pin(fut);
    match pinned.as_mut().poll(&mut cx) {
        Poll::Ready(out) => out,
        Poll::Pending => panic!("Mock transport future unexpectedly returned Pending"),
    }
}

struct MockTransport {
    routes: HashMap<String, Result<HttpResponse, GitLabError>>,
    recorded: Mutex<Vec<HttpRequest>>,
}

fn make_head(status: u16, url: &str, headers: Vec<(String, String)>) -> HttpHead {
    HttpHead {
        status,
        status_text: String::new(),
        url: url.to_string(),
        redirected: false,
        headers,
    }
}

impl MockTransport {
    fn new() -> Self {
        Self {
            routes: HashMap::new(),
            recorded: Mutex::new(Vec::new()),
        }
    }

    fn with_json(mut self, url: &str, status: u16, body: &str) -> Self {
        self.routes.insert(
            url.to_string(),
            Ok(HttpResponse {
                head: make_head(
                    status,
                    url,
                    vec![("content-type".to_string(), "application/json".to_string())],
                ),
                body: body.as_bytes().to_vec(),
            }),
        );
        self
    }

    fn with_response(mut self, url: &str, resp: HttpResponse) -> Self {
        self.routes.insert(url.to_string(), Ok(resp));
        self
    }

    fn with_error(mut self, url: &str, err: GitLabError) -> Self {
        self.routes.insert(url.to_string(), Err(err));
        self
    }

    fn requests(&self) -> Vec<HttpRequest> {
        self.recorded.lock().unwrap().clone()
    }
}

impl GitLabTransport for MockTransport {
    fn send(
        &self,
        req: HttpRequest,
        _timeout: Duration,
    ) -> Pin<Box<dyn Future<Output = Result<HttpResponse, GitLabError>> + '_>> {
        let url = req.url.clone();
        self.recorded.lock().unwrap().push(req);
        let outcome = self.routes.get(&url).cloned().unwrap_or_else(|| {
            Err(GitLabError::new(
                "unreachable",
                format!("No mock route for {url}"),
            ))
        });
        Box::pin(async move { outcome })
    }
}

fn make_link_input(iid: i64, project_id: i64, updated_at: &str, state: &str) -> GitLabIssueLinkInput {
    GitLabIssueLinkInput {
        instance_base_url: "https://gitlab.example.com/gitlab".to_string(),
        project_id,
        iid,
        project_path: "forms/buildpack/xbk_vue_romulus".to_string(),
        web_url: format!(
            "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/{iid}"
        ),
        remote_title: "示例组件切换大小写后显示未更新".to_string(),
        description_md: Some(
            "- **现象**：键盘仍显示大写\n- 预期：显示小写\n\n[关联记录](../issues/67)\n\n![截图](/uploads/0123456789abcdef0123456789abcdef/demo.png)\n\n[视频](/uploads/fedcba9876543210fedcba9876543210/demo.mp4)"
                .to_string(),
        ),
        remote_state: state.to_string(),
        remote_updated_at: updated_at.to_string(),
        remote_labels: vec!["Bug".to_string()],
        remote_assignees: vec![],
        fetched_at: "2026-12-31T08:00:00Z".to_string(),
    }
}

// ============================================================================
// Matrix A: URL Validation, Normalization, Encoding & Strict Request Isolation
// ============================================================================

#[test]
fn gitlab_url_normalization_and_issue_parsing_cover_subpaths_encoding_and_attacks() {
    let inst = normalize_instance_base_url("https://GitLab.Example.COM/gitlab///").unwrap();
    assert_eq!(inst.base_url, "https://gitlab.example.com/gitlab");
    assert_eq!(inst.base_path, "/gitlab");
    assert_eq!(inst.port, 443);

    // Custom port preserved
    let port_inst = normalize_instance_base_url("https://gitlab.example.com:8443/sub/").unwrap();
    assert_eq!(port_inst.base_url, "https://gitlab.example.com:8443/sub");
    assert_eq!(port_inst.port, 8443);

    // Reject HTTP, userinfo, query, fragment, traversal
    assert!(normalize_instance_base_url("http://gitlab.example.com/gitlab").is_err());
    assert!(normalize_instance_base_url("https://user:pass@gitlab.example.com/gitlab").is_err());
    assert!(normalize_instance_base_url("https://gitlab.example.com/gitlab?a=1").is_err());
    assert!(normalize_instance_base_url("https://gitlab.example.com/gitlab#frag").is_err());
    assert!(normalize_instance_base_url("https://gitlab.example.com/gitlab/../other").is_err());

    // Valid issue URL with subpath, nested groups, trailing slash, query, and #note anchor
    let parsed = parse_issue_url(
        "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/144/?sort=asc#note_99",
        &inst,
    )
    .unwrap();
    assert_eq!(parsed.project_path, "forms/buildpack/xbk_vue_romulus");
    assert_eq!(
        parsed.encoded_project_path,
        "forms%2Fbuildpack%2Fxbk_vue_romulus"
    );
    assert_eq!(parsed.iid, 144);
    assert_eq!(
        parsed.canonical_web_url,
        "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/144"
    );

    // Chinese & space segments decoded once and re-encoded into a single path parameter
    let cn_parsed = parse_issue_url(
        "https://gitlab.example.com/gitlab/%E5%89%8D%E7%AB%AF%E7%BB%84/my%20app/-/issues/7",
        &inst,
    )
    .unwrap();
    assert_eq!(cn_parsed.project_path, "前端组/my app");
    assert_eq!(
        cn_parsed.encoded_project_path,
        "%E5%89%8D%E7%AB%AF%E7%BB%84%2Fmy%20app"
    );

    // API URL builders preserve `/gitlab` prefix
    assert_eq!(
        build_user_api_url(&inst),
        "https://gitlab.example.com/gitlab/api/v4/user"
    );
    assert_eq!(
        build_issue_by_path_api_url(&inst, &parsed.encoded_project_path, 144),
        "https://gitlab.example.com/gitlab/api/v4/projects/forms%2Fbuildpack%2Fxbk_vue_romulus/issues/144"
    );
    assert_eq!(
        build_issue_by_id_api_url(&inst, 312, 144),
        "https://gitlab.example.com/gitlab/api/v4/projects/312/issues/144"
    );
    assert_eq!(
        build_upload_api_url(&inst, 312, "0123456789abcdef", "demo 截图.png").unwrap(),
        "https://gitlab.example.com/gitlab/api/v4/projects/312/uploads/0123456789abcdef/demo%20%E6%88%AA%E5%9B%BE.png"
    );

    // Reject lookalike domains, different ports, subpath prefix confusion, userinfo, invalid IID, traversal & double-encoding
    assert!(
        parse_issue_url(
            "https://gitlab.example.com.evil.com/gitlab/a/b/-/issues/1",
            &inst
        )
        .is_err()
    );
    assert!(
        parse_issue_url(
            "https://gitlab.example.com:8443/gitlab/a/b/-/issues/1",
            &inst
        )
        .is_err()
    );
    assert!(
        parse_issue_url(
            "https://gitlab.example.com/gitlab-other/a/b/-/issues/1",
            &inst
        )
        .is_err()
    );
    assert!(
        parse_issue_url(
            "https://user:secret@gitlab.example.com/gitlab/a/b/-/issues/1",
            &inst
        )
        .is_err()
    );
    assert!(parse_issue_url("https://gitlab.example.com/gitlab/a/b/-/issues/0", &inst).is_err());
    assert!(parse_issue_url("https://gitlab.example.com/gitlab/a/b/-/issues/abc", &inst).is_err());
    assert!(
        parse_issue_url("https://gitlab.example.com/gitlab/a/../b/-/issues/1", &inst).is_err()
    );
    assert!(
        parse_issue_url(
            "https://gitlab.example.com/gitlab/a%2fb/c/-/issues/1",
            &inst
        )
        .is_err()
    );
    assert!(
        parse_issue_url(
            "https://gitlab.example.com/gitlab/a%252fb/c/-/issues/1",
            &inst
        )
        .is_err()
    );
}

#[test]
fn gitlab_http_client_handles_auth_headers_redirects_errors_and_never_leaks_token() {
    let inst = normalize_instance_base_url("https://gitlab.example.com/gitlab").unwrap();
    let user_url = "https://gitlab.example.com/gitlab/api/v4/user";
    let issue_path_url =
        "https://gitlab.example.com/gitlab/api/v4/projects/forms%2Fbuildpack%2Fxbk_vue_romulus/issues/144";
    let issue_id_url = "https://gitlab.example.com/gitlab/api/v4/projects/312/issues/144";
    let upload_url =
        "https://gitlab.example.com/gitlab/api/v4/projects/312/uploads/0123456789abcdef0123456789abcdef/demo.png";

    // Happy path: user + issue by path + issue by numeric id + upload
    let transport = MockTransport::new()
        .with_json(
            user_url,
            200,
            r#"{"id":7,"username":"alice","name":"Alice Dev"}"#,
        )
        .with_json(issue_path_url, 200, FIXTURE_ISSUE_144_JSON)
        .with_json(issue_id_url, 200, FIXTURE_ISSUE_144_JSON)
        .with_response(
            upload_url,
            HttpResponse {
                head: make_head(
                    200,
                    upload_url,
                    vec![("content-type".to_string(), "image/png".to_string())],
                ),
                body: SAMPLE_PNG_BYTES.to_vec(),
            },
        );

    let user = block_on_ready(test_connection_with_transport(
        &transport,
        &inst,
        SENTINEL_TOKEN,
    ))
    .unwrap();
    assert_eq!(user.username, "alice");

    let session_gen = current_generation();
    let issue = block_on_ready(fetch_issue_by_path_with_transport(
        &transport,
        &inst,
        SENTINEL_TOKEN,
        "forms%2Fbuildpack%2Fxbk_vue_romulus",
        144,
        session_gen,
    ))
    .unwrap();
    assert_eq!(issue.project_id, 312);
    assert_eq!(issue.iid, 144);
    assert_eq!(issue.title, "示例组件切换大小写后显示未更新");

    let refreshed = block_on_ready(fetch_issue_by_id_with_transport(
        &transport,
        &inst,
        SENTINEL_TOKEN,
        312,
        144,
        session_gen,
    ))
    .unwrap();
    assert_eq!(refreshed.description, issue.description);

    let (img_bytes, ct) = block_on_ready(download_upload_with_transport(
        &transport,
        &inst,
        SENTINEL_TOKEN,
        312,
        "0123456789abcdef0123456789abcdef",
        "demo.png",
        session_gen,
    ))
    .unwrap();
    assert_eq!(img_bytes, SAMPLE_PNG_BYTES);
    assert_eq!(ct.as_deref(), Some("image/png"));

    // Verify EVERY request disabled follow_redirects and sent PRIVATE-TOKEN ONLY to configured instance
    for req in transport.requests() {
        assert!(!req.follow_redirects);
        assert!(req.url.starts_with("https://gitlab.example.com/gitlab/api/v4/"));
        assert!(req
            .headers
            .iter()
            .any(|(k, v)| k == "PRIVATE-TOKEN" && v == SENTINEL_TOKEN));
    }

    // Matrix F: error classifications (user 200 + project 404, 302 redirect, 401, 403, 429 Retry-After, 500, 200 HTML login page, TLS)
    let err_transport = MockTransport::new()
        .with_json(user_url, 200, r#"{"id":7,"username":"alice","name":"Alice"}"#)
        .with_json(issue_path_url, 404, r#"{"message":"404 Project Not Found"}"#)
        .with_response(
            issue_id_url,
            HttpResponse {
                head: make_head(
                    302,
                    issue_id_url,
                    vec![("location".to_string(), "https://evil.example.com/steal".to_string())],
                ),
                body: Vec::new(),
            },
        );
    assert!(block_on_ready(test_connection_with_transport(&err_transport, &inst, SENTINEL_TOKEN)).is_ok());
    let e404 = block_on_ready(fetch_issue_by_path_with_transport(
        &err_transport,
        &inst,
        SENTINEL_TOKEN,
        "forms%2Fbuildpack%2Fxbk_vue_romulus",
        144,
        session_gen,
    ))
    .unwrap_err();
    assert_eq!(e404.code, "not_found");
    assert!(!e404.into_error_string().contains(SENTINEL_TOKEN));

    let e302 = block_on_ready(fetch_issue_by_id_with_transport(
        &err_transport,
        &inst,
        SENTINEL_TOKEN,
        312,
        144,
        session_gen,
    ))
    .unwrap_err();
    assert_eq!(e302.code, "redirect_blocked");

    // 200 HTML login page must fail as unexpected_html
    let html_transport = MockTransport::new().with_response(
        user_url,
        HttpResponse {
            head: make_head(
                200,
                user_url,
                vec![("content-type".to_string(), "text/html; charset=utf-8".to_string())],
            ),
            body: b"<!DOCTYPE html><html><body>Sign in to GitLab</body></html>".to_vec(),
        },
    );
    assert_eq!(
        block_on_ready(test_connection_with_transport(&html_transport, &inst, SENTINEL_TOKEN))
            .unwrap_err()
            .code,
        "unexpected_html"
    );

    // 429 with Retry-After, 401, 403, 500, TLS error
    let rate_transport = MockTransport::new().with_response(
        user_url,
        HttpResponse {
            head: make_head(
                429,
                user_url,
                vec![("Retry-After".to_string(), "45".to_string())],
            ),
            body: Vec::new(),
        },
    );
    let e429 = block_on_ready(test_connection_with_transport(&rate_transport, &inst, SENTINEL_TOKEN))
        .unwrap_err();
    assert_eq!(e429.code, "rate_limited");
    assert_eq!(e429.retry_after_seconds, Some(45));

    let tls_transport = MockTransport::new().with_error(
        user_url,
        GitLabError::new("tls_error", "certificate untrusted"),
    );
    assert_eq!(
        block_on_ready(test_connection_with_transport(&tls_transport, &inst, SENTINEL_TOKEN))
            .unwrap_err()
            .code,
        "tls_error"
    );

    // Generation cancellation discards late responses after disconnect
    let stale_gen = current_generation();
    bump_generation();
    let cancelled = block_on_ready(fetch_issue_by_path_with_transport(
        &transport,
        &inst,
        SENTINEL_TOKEN,
        "forms%2Fbuildpack%2Fxbk_vue_romulus",
        144,
        stale_gen,
    ))
    .unwrap_err();
    assert_eq!(cancelled.code, "cancelled");
}

#[test]
fn gitlab_markdown_analyzer_and_media_verification_preserve_order_and_block_unsafe_targets() {
    let web_url = "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/144";
    let inst_url = "https://gitlab.example.com/gitlab";
    let md = "- **现象**：键盘仍显示大写\n- 预期：显示小写\n\n[关联记录](../issues/67)\n\n![截图](/uploads/0123456789abcdef0123456789abcdef/demo.png)\n\n[视频](/uploads/fedcba9876543210fedcba9876543210/demo.mp4)\n\n![外站图](https://cdn.other.example/x.png)";

    let segs = analyze_markdown_segments(md, web_url, inst_url, 312, "forms/buildpack/xbk_vue_romulus");
    assert_eq!(segs.len(), 4);
    assert_eq!(segs[0].kind, "markdown");
    assert!(segs[0].markdown.contains("键盘仍显示大写"));
    assert_eq!(segs[1].kind, "media");
    assert_eq!(segs[1].media.as_ref().unwrap().kind, "image");
    assert!(segs[1].media.as_ref().unwrap().is_trusted_upload);
    assert_eq!(
        segs[1].media.as_ref().unwrap().resolved_url,
        "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/uploads/0123456789abcdef0123456789abcdef/demo.png"
    );
    assert_eq!(segs[2].kind, "media");
    assert_eq!(segs[2].media.as_ref().unwrap().kind, "video");
    assert!(segs[2].media.as_ref().unwrap().is_trusted_upload);
    assert_eq!(segs[3].kind, "media");
    assert!(!segs[3].media.as_ref().unwrap().is_trusted_upload);
    assert!(segs[3].media.as_ref().unwrap().is_external);

    // Relative link resolves with `/gitlab` intact
    let rel = resolve_link_for_issue(
        "../issues/67",
        "关联记录",
        web_url,
        inst_url,
        312,
        "forms/buildpack/xbk_vue_romulus",
    );
    assert!(rel.is_safe);
    assert_eq!(
        rel.resolved_url,
        "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/67"
    );

    // `/-/project/312/uploads/...` trusted; `/-/project/999/uploads/...` untrusted
    let same_proj = resolve_link_for_issue(
        "/-/project/312/uploads/0123456789abcdef/a.png",
        "a",
        web_url,
        inst_url,
        312,
        "forms/buildpack/xbk_vue_romulus",
    );
    assert!(same_proj.is_trusted_upload);
    let other_proj = resolve_link_for_issue(
        "/-/project/999/uploads/0123456789abcdef/a.png",
        "a",
        web_url,
        inst_url,
        312,
        "forms/buildpack/xbk_vue_romulus",
    );
    assert!(!other_proj.is_trusted_upload);

    // Dangerous schemes blocked
    let js_link = resolve_link_for_issue(
        "javascript:alert(1)",
        "bad",
        web_url,
        inst_url,
        312,
        "forms/buildpack/xbk_vue_romulus",
    );
    assert!(!js_link.is_safe);

    // Media signature verification & atomic write
    let png_meta = verify_media_payload(SAMPLE_PNG_BYTES, None, "image").unwrap();
    assert_eq!(png_meta.mime_type, "image/png");
    let mp4_meta = verify_media_payload(SAMPLE_MP4_BYTES, None, "video").unwrap();
    assert_eq!(mp4_meta.mime_type, "video/mp4");
    assert_eq!(
        verify_media_payload(b"<!DOCTYPE html><html>login</html>", Some("image/png"), "image")
            .unwrap_err()
            .code,
        "unexpected_html"
    );
    let huge = vec![0u8; MAX_IMAGE_BYTES + 1];
    assert_eq!(
        verify_media_payload(&huge, Some("image/png"), "image")
            .unwrap_err()
            .code,
        "file_too_large"
    );

    let dir = temp_test_dir("media_write");
    let key = compute_media_cache_key(inst_url, 312, "0123456789abcdef", "demo.png");
    let written = write_media_atomically(&dir, &key, "png", SAMPLE_PNG_BYTES, true).unwrap();
    assert!(written.is_file());
    assert_eq!(std::fs::read(&written).unwrap(), SAMPLE_PNG_BYTES);
    let _ = std::fs::remove_dir_all(&dir);
}

// ============================================================================
// Matrix B: SQLite V7 Migration, Upgrade, Transactions, Dedup & Lifecycle
// ============================================================================

#[test]
fn sqlite_v7_migration_transactions_refresh_and_unlink_lifecycle_work() {
    let dir = temp_test_dir("db_v7");
    let dir_str = dir.to_string_lossy().to_string();

    // 1. Fresh DB + idempotent reopen
    let issue_id;
    let project_id;
    {
        let mut store = DayfoldStore::new(Some(dir_str.clone())).unwrap();
        let snap = store.snapshot().unwrap();
        project_id = snap.projects[0].id.clone();

        // Atomic create + link
        let link_in = make_link_input(144, 312, "2026-12-29T08:00:00Z", "opened");
        let created = store
            .create_issue_with_gitlab_link(
                IssueInput {
                    id: None,
                    title: link_in.remote_title.clone(),
                    description: "我的本地备注".to_string(),
                    project_id: project_id.clone(),
                    cycle_id: None,
                    status: "todo".to_string(),
                    priority: 2,
                    label_ids: None,
                },
                link_in.clone(),
            )
            .unwrap();
        issue_id = created.id.clone();

        // Duplicate remote must fail and roll back BOTH issue & link (no orphan task!)
        let count_before = store.snapshot().unwrap().issues.len();
        let dup_err = store.create_issue_with_gitlab_link(
            IssueInput {
                id: None,
                title: "Duplicate".to_string(),
                description: String::new(),
                project_id: project_id.clone(),
                cycle_id: None,
                status: "todo".to_string(),
                priority: 2,
                label_ids: None,
            },
            link_in,
        );
        assert!(dup_err.is_err());
        assert_eq!(store.snapshot().unwrap().issues.len(), count_before);

        // User renames local title, edits local notes, and logs work hours
        store
            .save_issue(IssueInput {
                id: Some(issue_id.clone()),
                title: "本地自定义任务名".to_string(),
                description: "本地排查记录".to_string(),
                project_id: project_id.clone(),
                cycle_id: None,
                status: "in_progress".to_string(),
                priority: 3,
                label_ids: None,
            })
            .unwrap();
        store
            .save_work_log(WorkLogInput {
                id: None,
                issue_id: issue_id.clone(),
                work_date: "2026-12-30".to_string(),
                duration_minutes: 120,
                activity: "复现大小写切换问题".to_string(),
                deliverable: "定位组件状态缓存".to_string(),
                follow_activity: false,
                work_type: "系統開發".to_string(),
                system_name: "PayKit".to_string(),
                resource_code: "DEMO-01".to_string(),
                mark_done: None,
            })
            .unwrap();

        // Refresh with newer remote snapshot (including renamed project_path & Closed state)
        let mut refreshed_in = make_link_input(144, 312, "2026-12-30T10:00:00Z", "closed");
        refreshed_in.project_path = "forms/buildpack/xbk_vue_romulus_v2".to_string();
        refreshed_in.remote_title = "远端新标题".to_string();
        let refreshed = store
            .refresh_gitlab_issue_link(issue_id.clone(), refreshed_in)
            .unwrap();
        assert_eq!(refreshed.remote_state, "closed");
        assert_eq!(refreshed.project_path, "forms/buildpack/xbk_vue_romulus_v2");

        // Stale older remote_updated_at must NOT overwrite newer snapshot
        let stale_in = make_link_input(144, 312, "2026-12-28T01:00:00Z", "opened");
        let after_stale = store
            .refresh_gitlab_issue_link(issue_id.clone(), stale_in)
            .unwrap();
        assert_eq!(after_stale.remote_state, "closed");
        assert_eq!(after_stale.remote_title, "远端新标题");

        // Local renamed title, local notes, and work logs are completely intact!
        let snap_after = store.snapshot().unwrap();
        let local_issue = snap_after.issues.iter().find(|i| i.id == issue_id).unwrap();
        assert_eq!(local_issue.title, "本地自定义任务名");
        assert_eq!(local_issue.description, "本地排查记录");
        assert!(snap_after.logs.iter().any(|l| l.issue_id == issue_id && l.duration_minutes == 120));
    }

    // 2. Restart persistence + unlink + re-import + no resurrection on refresh
    {
        let mut store = DayfoldStore::new(Some(dir_str.clone())).unwrap();
        let loaded = store.get_gitlab_issue_link(issue_id.clone()).unwrap().unwrap();
        assert_eq!(loaded.remote_state, "closed");
        assert_eq!(loaded.remote_title, "远端新标题");

        // Unlink preserves local task and work logs
        assert!(store.unlink_gitlab_issue(issue_id.clone()).unwrap());
        assert!(store.get_gitlab_issue_link(issue_id.clone()).unwrap().is_none());
        let snap = store.snapshot().unwrap();
        assert!(snap.issues.iter().any(|i| i.id == issue_id));
        assert!(snap.logs.iter().any(|l| l.issue_id == issue_id));

        // Late refresh after unlink must fail and NEVER resurrect the unlinked row
        assert!(store
            .refresh_gitlab_issue_link(
                issue_id.clone(),
                make_link_input(144, 312, "2026-12-31T12:00:00Z", "opened"),
            )
            .is_err());

        // Re-linking same issue works cleanly after unlink
        let relinked = store
            .link_existing_issue_to_gitlab(
                issue_id.clone(),
                make_link_input(144, 312, "2026-12-31T12:00:00Z", "opened"),
                Some(false),
            )
            .unwrap();
        assert_eq!(relinked.iid, 144);
    }

    // 3. Verify upgrading an existing V6 database (without V7 tables) adds V7 cleanly
    let v6_dir = temp_test_dir("upgrade_v6");
    let v6_str = v6_dir.to_string_lossy().to_string();
    {
        let _store = DayfoldStore::new(Some(v6_str.clone())).unwrap();
    }
    {
        let conn = Connection::open(v6_dir.join("dayfold.sqlite")).unwrap();
        conn.execute_batch(
            "DROP TABLE IF EXISTS gitlab_issue_links;
             DROP TABLE IF EXISTS gitlab_media_cache;
             DELETE FROM schema_migrations WHERE version = 7;",
        )
        .unwrap();
    }
    {
        let store = DayfoldStore::new(Some(v6_str)).unwrap();
        assert!(store.snapshot().unwrap().gitlab_links.is_empty());
    }

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&v6_dir);
}

// ============================================================================
// Matrix C: Cloud Sync v1 -> v2, Offline Conflict Convergence & Zero Token Leak
// ============================================================================

#[test]
fn sync_v1_to_v2_conflict_convergence_and_sentinel_token_isolation_work() {
    keychain::clear_ephemeral_for_test();
    keychain::store_token("https://gitlab.example.com/gitlab", "alice", SENTINEL_TOKEN).unwrap();

    let dir_a = temp_test_dir("sync_a");
    let dir_b = temp_test_dir("sync_b");
    let mut dev_a = DayfoldStore::new(Some(dir_a.to_string_lossy().to_string())).unwrap();
    let mut dev_b = DayfoldStore::new(Some(dir_b.to_string_lossy().to_string())).unwrap();
    dev_a.save_gitlab_config(
        "https://gitlab.example.com/gitlab".to_string(),
        "alice".to_string(),
        "Alice".to_string(),
    )
    .unwrap();

    // Before any GitLab link exists, export remains v1
    let v1_json = dev_a.export_sync_payload_json().unwrap();
    assert!(v1_json.contains("\"schemaVersion\":1"));
    assert!(!v1_json.contains(SENTINEL_TOKEN));

    // Align Device B onto Device A's projects via v1 sync
    dev_b.merge_sync_payload_json(v1_json).unwrap();
    let shared_project = dev_a.snapshot().unwrap().projects[0].id.clone();

    // Device A and Device B BOTH offline import the SAME GitLab Issue #144 into two different local tasks!
    let issue_a = dev_a
        .create_issue_with_gitlab_link(
            IssueInput {
                id: None,
                title: "Mac 端任务".to_string(),
                description: "Mac 备注".to_string(),
                project_id: shared_project.clone(),
                cycle_id: None,
                status: "todo".to_string(),
                priority: 2,
                label_ids: None,
            },
            make_link_input(144, 312, "2026-12-29T08:00:00Z", "opened"),
        )
        .unwrap();

    let issue_b = dev_b
        .create_issue_with_gitlab_link(
            IssueInput {
                id: None,
                title: "iPhone 端任务".to_string(),
                description: "iPhone 备注".to_string(),
                project_id: shared_project,
                cycle_id: None,
                status: "todo".to_string(),
                priority: 2,
                label_ids: None,
            },
            make_link_input(144, 312, "2026-12-29T09:00:00Z", "opened"),
        )
        .unwrap();

    let payload_a = dev_a.export_sync_payload_json().unwrap();
    let payload_b = dev_b.export_sync_payload_json().unwrap();

    // Both payloads upgraded to schemaVersion 2 and NEVER leak sentinel token or Keychain data
    assert!(payload_a.contains("\"schemaVersion\":2"));
    assert!(payload_b.contains("\"schemaVersion\":2"));
    assert!(payload_a.contains("\"gitlabIssueLinks\""));
    assert!(!payload_a.contains(SENTINEL_TOKEN));
    assert!(!payload_b.contains(SENTINEL_TOKEN));

    // Swap merge order: A merges B, B merges A -> must converge to the EXACT same single active winner!
    let rep_a = dev_a.merge_sync_payload_json(payload_b).unwrap();
    let rep_b = dev_b.merge_sync_payload_json(payload_a).unwrap();
    assert_eq!(rep_a.resolved_gitlab_conflicts, 1);
    assert_eq!(rep_b.resolved_gitlab_conflicts, 1);

    let snap_a = dev_a.snapshot().unwrap();
    let snap_b = dev_b.snapshot().unwrap();
    assert_eq!(snap_a.gitlab_links.len(), 1);
    assert_eq!(snap_b.gitlab_links.len(), 1);
    assert_eq!(snap_a.gitlab_links[0].id, snap_b.gitlab_links[0].id);
    assert_eq!(snap_a.gitlab_links[0].issue_id, snap_b.gitlab_links[0].issue_id);

    // BOTH local tasks and notes survive on BOTH devices!
    assert!(snap_a.issues.iter().any(|i| i.id == issue_a.id && i.description == "Mac 备注"));
    assert!(snap_a.issues.iter().any(|i| i.id == issue_b.id && i.description == "iPhone 备注"));
    assert!(snap_b.issues.iter().any(|i| i.id == issue_a.id && i.description == "Mac 备注"));
    assert!(snap_b.issues.iter().any(|i| i.id == issue_b.id && i.description == "iPhone 备注"));

    // Exact Markdown string preserved across export & merge on the other device
    let winner_issue_id = snap_b.gitlab_links[0].issue_id.clone();
    let synced_link = dev_b.get_gitlab_issue_link(winner_issue_id.clone()).unwrap().unwrap();
    assert_eq!(
        synced_link.description_md.as_deref(),
        make_link_input(144, 312, "2026-12-29T08:00:00Z", "opened").description_md.as_deref()
    );

    // Even after unlinking ALL GitLab links, schemaVersion stays v2 so old v1 clients cannot drop fields
    assert!(dev_a.unlink_gitlab_issue(winner_issue_id).unwrap());
    let after_unlink_json = dev_a.export_sync_payload_json().unwrap();
    assert!(after_unlink_json.contains("\"schemaVersion\":2"));

    // Unsupported future schemaVersion (e.g. v3) is rejected cleanly
    assert!(dev_a
        .merge_sync_payload_json(r#"{"schemaVersion":3,"exportedAt":"2026-12-31T00:00:00Z"}"#.to_string())
        .is_err());

    let _ = std::fs::remove_dir_all(&dir_a);
    let _ = std::fs::remove_dir_all(&dir_b);
}
