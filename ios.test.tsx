import { expect, open, test } from "nsh/test";

test("iOS Work Home aligns today's hours with task rows, supports scope switching, daily detail sheet, and native NavStack push to issue detail", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
  });

  // Work Home displays Today's hours summary (never mixes cumulative 17 h onto Work Home rows)
  await app.waitFor("Today's hours");
  await app.waitFor("/ 8 h");
  expect(app.texts()).not.toContain("17 h");

  // Scope switching works cleanly
  await app.press("label:Backlog");
  await app.waitFor("评估短信验证的替代方案");
  await app.press("label:Active cycle");
  await app.waitFor("修复支付后订单状态不刷新");

  // Tapping Today's hours opens native Daily Detail sheet
  await app.press("id:ios-daily-summary-trigger");
  await app.waitFor("id:ios-daily-detail-sheet");
  await app.waitFor("Review monthly timesheet");
  await app.press("Done");
  await app.waitUntil(() => !app.shows("id:ios-daily-detail-sheet"));

  // Tapping an issue pushes Issue Detail on NavStack showing cumulative total hours (17 h)
  await app.press("id:issue-row-PAY-42");
  await app.waitFor("Total Logged");
  await app.waitFor("17 h");
  await app.waitFor("id:detail-log-progress");
});

test("iOS native Log Progress pageSheet logs hours with quick duration pill and >4h split hint", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
  });
  await app.waitFor("id:ios-home-log-btn");

  // Open Log Progress sheet from Work Home
  await app.press("id:ios-home-log-btn");
  await app.waitFor("id:log-composer-dialog");
  await app.waitFor("id:log-activity-input");
  await app.waitFor("id:log-hours-input");

  // Enter work summary and 5.5 h -> verify live >4h Excel split hint
  await app.type("id:log-activity-input", "优化 iOS 端任务详情交互与性能");
  await app.type("id:log-hours-input", "5.5");
  await app.waitFor("Auto-splits into 4 h + 1.5 h on Excel export");

  // Expand More options to verify Switch and Deliverable fields exist
  await app.press("id:ios-log-more-options");
  await app.waitFor("id:log-deliverable-input");

  // Submit and verify Today's hours updates cleanly on Work Home
  await app.press("id:log-submit-btn");
  await app.waitUntil(() => !app.shows("id:log-composer-dialog"));
  await app.waitFor("5.5 h");
});

test("iOS Accessibility Large Dynamic Type keeps Work Home readable without clipping", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 375,
    height: 812,
    fontScale: 1.6,
  });

  await app.waitFor("Today's hours");
  await app.waitFor("id:ios-home-log-btn");

  // Log button stays strictly inside the 375pt viewport width
  const logBtn = app.layout("id:ios-home-log-btn")!;
  expect(logBtn).toBeDefined();
  expect(logBtn.x + logBtn.width).toBeLessThanOrEqual(375);

  // Scope selector degrades cleanly to full-width menu button within viewport
  const scopeTrigger = app.layout("id:ios-work-scope-control")!;
  expect(scopeTrigger).toBeDefined();
  expect(scopeTrigger.x + scopeTrigger.width).toBeLessThanOrEqual(375);
});

test("iOS Widget deep links open Log Progress, Timesheet, and New Issue cleanly", async () => {
  const appLog = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    urlScheme: "dayfold://log",
  });
  await appLog.waitFor("id:log-composer-dialog");

  const appNewIssue = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    urlScheme: "dayfold://new-issue",
  });
  await appNewIssue.waitFor("id:issue-composer-dialog");

  const appTimesheet = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    urlScheme: "dayfold://timesheet",
  });
  await appTimesheet.waitFor("December 2026");
  await appTimesheet.waitFor("id:month-calendar-grid");
});

test("iOS landscape iPhone never falls back to macOS desktop workbench", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 844,
    height: 390,
  });
  await app.waitFor("Today's hours");
  expect(app.shows("id:desktop-sidebar")).toBe(false);
  expect(app.shows("id:desktop-daily-rail")).toBe(false);
});

test("iOS TabBar preserves each tab's scope and navigation state across tab switches", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
  });
  await app.waitFor("Today's hours");

  // Switch Work scope to Backlog
  await app.press("label:Backlog");
  await app.waitFor("评估短信验证的替代方案");

  // Switch to Projects tab (index 2), then Timesheet tab (index 4), then back to Work tab (index 0)
  await app.nativeEvent("id:ios-tabbar", "change", 2);
  await app.waitFor("支付体验优化");
  await app.nativeEvent("id:ios-tabbar", "change", 4);
  await app.waitFor("December 2026");
  await app.waitFor("1 to review");

  // Return to Work tab — Backlog scope is preserved (NOT reset!)
  await app.nativeEvent("id:ios-tabbar", "change", 0);
  await app.waitFor("评估短信验证的替代方案");
});

test("iOS Timesheet toggles pending review filter and opens edit sheet on tap", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    urlScheme: "dayfold://timesheet",
  });
  await app.waitFor("December 2026");
  await app.waitFor("id:month-toggle-problems");

  // Filter to pending review record and open it for editing
  await app.press("id:month-toggle-problems");
  await app.waitFor("梳理新设备验证流程");
  await app.press("梳理新设备验证流程");
  await app.waitFor("id:log-composer-dialog");
  await app.waitFor("id:log-deliverable-input");
});

test("iOS status circle toggles task completion on Work Home", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
  });
  await app.waitFor("id:ios-toggle-status-PAY-42");

  // Toggle PAY-42 from In progress (3 -> 2) to Done (3 -> 4)
  await app.press("id:ios-toggle-status-PAY-42");
  await app.waitFor("PAY-42 moved to Done");
});

test("iOS Ideas tab captures an idea with title, body, and checklist via native sheet and converts to issue", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
  });
  await app.waitFor("Today's hours");

  // Switch to Ideas tab (index 1)
  await app.nativeEvent("id:ios-tabbar", "change", 1);
  await app.waitFor("No ideas in inbox");
  await app.waitFor("id:ios-ideas-empty-new-btn");

  // Open native Idea Composer pageSheet
  await app.press("id:ios-ideas-empty-new-btn");
  await app.waitFor("id:ios-idea-composer-sheet");
  await app.type("id:ios-idea-title-input", "Mobile gesture audit");
  await app.type("id:ios-idea-content-input", "Verify swipe-back edge inset on iPhone");
  await app.type("id:ios-idea-checklist-input", "Test iOS 26 Liquid Glass tab bar");
  await app.press("id:ios-idea-checklist-add-btn");
  await app.press("id:ios-idea-submit-btn");

  // Saved idea appears in Inbox with checklist item
  await app.waitFor("Mobile gesture audit");
  await app.waitFor("0/1 done");

  // Toggle checklist directly in the grouped list
  await app.press("label:Test iOS 26 Liquid Glass tab bar");
  await app.waitFor("1/1 done");

  // Convert to issue opens prefilled IOSIssueComposerSheet
  await app.press("label:Convert to issue");
  await app.waitFor("id:issue-title-input");
  expect(app.value("id:issue-title-input")).toBe("Mobile gesture audit");
});

const IOS_GITLAB_INSTANCE = "https://gitlab.example.com/gitlab";
const IOS_GITLAB_URL =
  "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/144";
const IOS_GITLAB_ISSUE = {
  id: 98765,
  iid: 144,
  project_id: 312,
  title: "示例组件切换大小写后显示未更新",
  description:
    "- **现象**：键盘仍显示大写\n- 预期：显示小写\n\n[关联记录](../issues/67)\n\n![截图](/uploads/0123456789abcdef0123456789abcdef/demo.png)\n\n[视频](/uploads/fedcba9876543210fedcba9876543210/demo.mp4)",
  state: "opened",
  labels: ["Bug"],
  assignees: [],
  web_url: IOS_GITLAB_URL,
  updated_at: "2026-12-29T08:00:00Z",
};

test("iOS iPhone compact GitLab settings subpage connects, tests, replaces credentials, clears cache, and disconnects", async () => {
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    urlScheme: "dayfold://settings",
    network: {
      "GET https://gitlab.example.com/gitlab/api/v4/user": {
        status: 200,
        headers: { "content-type": "application/json" },
        body: { id: 7, username: "alice", name: "Alice Mobile" },
      },
    },
  });

  // Push GitLab subpage inside iOS Settings
  await app.waitFor("id:ios-settings-gitlab-row");
  await app.press("id:ios-settings-gitlab-row");
  await app.waitFor("id:gitlab-settings-section");

  // Test connection without saving, then save
  await app.type("id:gitlab-instance-input", IOS_GITLAB_INSTANCE);
  await app.type("id:gitlab-token-input", "glpat-ios-compact");
  await app.press("id:gitlab-test-btn");
  await app.waitFor("Connected as @alice");

  await app.press("id:gitlab-save-btn");
  await app.waitFor("id:gitlab-connected-card");
  await app.waitFor("Connected · @alice");

  // Replace credentials clears token if instance changes
  await app.press("id:gitlab-replace-creds-btn");
  await app.waitFor("id:gitlab-instance-input");
  await app.type("id:gitlab-token-input", "temporary-secret");
  await app.clear("id:gitlab-instance-input");
  await app.type("id:gitlab-instance-input", "https://other.example.com/gitlab");
  expect(app.value("id:gitlab-token-input")).toBe("");

  // Cancel back to connected card, clear cache, then disconnect
  await app.press("Cancel");
  await app.waitFor("id:gitlab-connected-card");
  await app.press("id:gitlab-clear-cache-btn");
  await app.waitFor("Cleared GitLab local media cache");

  app.onDialog(() => "Disconnect");
  await app.press("id:gitlab-disconnect-btn");
  await app.waitFor("id:gitlab-instance-input");
});

test("iOS iPhone compact & wide GitLab composer import guides unconfigured users to settings and renders detail cleanly", async () => {
  // 1. Unconfigured iOS composer shows Open Settings shortcut and transitions cleanly to Settings -> GitLab
  const app = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    urlScheme: "dayfold://new-issue",
    network: {
      "GET https://gitlab.example.com/gitlab/api/v4/user": {
        status: 200,
        headers: { "content-type": "application/json" },
        body: { id: 7, username: "alice", name: "Alice Mobile" },
      },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/forms%2Fbuildpack%2Fxbk_vue_romulus/issues/144":
        {
          status: 200,
          headers: { "content-type": "application/json" },
          body: IOS_GITLAB_ISSUE,
        },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/312/issues/144": {
        status: 200,
        headers: { "content-type": "application/json" },
        body: {
          ...IOS_GITLAB_ISSUE,
          state: "closed",
          updated_at: "2026-12-30T11:00:00Z",
        },
      },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/312/uploads/0123456789abcdef0123456789abcdef/demo.png":
        {
          status: 200,
          headers: { "content-type": "image/png" },
          body: "PNG_IOS_FIXTURE",
        },
    },
  });

  await app.waitFor("id:composer-import-gitlab-btn");
  await app.press("id:composer-import-gitlab-btn");
  await app.type("id:gitlab-url-input", IOS_GITLAB_URL);
  await app.press("id:gitlab-preview-btn");
  await app.waitFor("id:gitlab-preview-open-settings-btn");

  // Pressing Open Settings closes the modal sheet and pushes Settings
  await app.press("id:gitlab-preview-open-settings-btn");
  await app.waitFor("id:ios-settings-gitlab-row");
  await app.press("id:ios-settings-gitlab-row");
  await app.type("id:gitlab-instance-input", IOS_GITLAB_INSTANCE);
  await app.type("id:gitlab-token-input", "glpat-ios-compact");
  await app.press("id:gitlab-save-btn");
  await app.waitFor("id:gitlab-connected-card");

  // 2. Full iOS round-trip: connect in Settings -> open Composer -> Import GitLab -> Detail (<=390pt) -> Refresh -> Disconnect -> Read cached snapshot without token
  const flowApp = await open("./App.tsx", {
    platform: "ios",
    width: 390,
    height: 844,
    urlScheme: "dayfold://settings",
    network: {
      "GET https://gitlab.example.com/gitlab/api/v4/user": {
        status: 200,
        headers: { "content-type": "application/json" },
        body: { id: 7, username: "alice", name: "Alice Mobile" },
      },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/forms%2Fbuildpack%2Fxbk_vue_romulus/issues/144":
        {
          status: 200,
          headers: { "content-type": "application/json" },
          body: IOS_GITLAB_ISSUE,
        },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/312/issues/144": {
        status: 200,
        headers: { "content-type": "application/json" },
        body: {
          ...IOS_GITLAB_ISSUE,
          state: "closed",
          updated_at: "2026-12-30T11:00:00Z",
        },
      },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/312/uploads/0123456789abcdef0123456789abcdef/demo.png":
        {
          status: 200,
          headers: { "content-type": "image/png" },
          body: "PNG_IOS_FIXTURE",
        },
    },
  });

  // Connect on Work tab's Settings -> GitLab subpage
  await flowApp.waitFor("id:ios-settings-gitlab-row");
  await flowApp.press("id:ios-settings-gitlab-row");
  await flowApp.type("id:gitlab-instance-input", IOS_GITLAB_INSTANCE);
  await flowApp.type("id:gitlab-token-input", "glpat-ios-roundtrip");
  await flowApp.press("id:gitlab-save-btn");
  await flowApp.waitFor("id:gitlab-connected-card");

  // Switch to Ideas tab (index 1) and open IOSIssueComposerSheet via Convert to issue
  await flowApp.nativeEvent("id:ios-tabbar", "change", 1);
  await flowApp.waitFor("id:ios-ideas-empty-new-btn");
  await flowApp.press("id:ios-ideas-empty-new-btn");
  await flowApp.type("id:ios-idea-title-input", "Seed for GitLab import");
  await flowApp.press("id:ios-idea-submit-btn");
  await flowApp.waitFor("Seed for GitLab import");
  await flowApp.press("label:Convert to issue");

  // Import GitLab #144 inside native IOSIssueComposerSheet
  await flowApp.waitFor("id:composer-import-gitlab-btn");
  await flowApp.press("id:composer-import-gitlab-btn");
  await flowApp.type("id:gitlab-url-input", IOS_GITLAB_URL);
  await flowApp.press("id:gitlab-preview-btn");
  await flowApp.waitFor("id:gitlab-preview-card");
  expect(flowApp.value("id:issue-title-input")).toBe(
    "示例组件切换大小写后显示未更新",
  );
  await flowApp.press("id:issue-submit-btn");

  // Detail view renders GitLab source within 390pt compact viewport (no left/right overflow!)
  await flowApp.waitFor("id:gitlab-issue-content");
  await flowApp.waitFor("forms/buildpack/xbk_vue_romulus #144");
  const detailCard = flowApp.layout("id:gitlab-issue-content")!;
  expect(detailCard).toBeDefined();
  expect(detailCard.x).toBeGreaterThanOrEqual(0);
  expect(detailCard.x + detailCard.width).toBeLessThanOrEqual(390);

  const openExternalBtn = flowApp.layout("id:gitlab-open-external-btn")!;
  expect(openExternalBtn).toBeDefined();
  expect(openExternalBtn.x).toBeGreaterThanOrEqual(0);
  expect(openExternalBtn.x + openExternalBtn.width).toBeLessThanOrEqual(390);

  const projPath = flowApp.layout("id:gitlab-project-path")!;
  expect(projPath).toBeDefined();
  expect(projPath.x).toBeGreaterThanOrEqual(0);
  expect(projPath.x + projPath.width).toBeLessThanOrEqual(390);

  await flowApp.press("id:gitlab-refresh-btn");
  await flowApp.waitFor("Closed");

  // Switch back to Work tab (still on GitLab settings), disconnect credentials
  await flowApp.nativeEvent("id:ios-tabbar", "change", 0);
  await flowApp.waitFor("id:gitlab-disconnect-btn");
  flowApp.onDialog(() => "Disconnect");
  await flowApp.press("id:gitlab-disconnect-btn");
  await flowApp.waitFor("id:gitlab-instance-input");

  // Switch back to Ideas tab (still on Detail): cached snapshot stays readable with NO token!
  await flowApp.nativeEvent("id:ios-tabbar", "change", 1);
  await flowApp.waitFor("id:gitlab-issue-content");
  await flowApp.waitFor("id:gitlab-hint-open-settings-btn");
  await flowApp.waitFor("示例组件切换大小写后显示未更新");

  // 3. Wide iPad-sized viewport (1024x768) renders GitLab Settings cleanly without clipping
  const wideApp = await open("./App.tsx", {
    platform: "ios",
    width: 1024,
    height: 768,
    urlScheme: "dayfold://settings",
  });
  await wideApp.waitFor("id:ios-settings-gitlab-row");
  await wideApp.press("id:ios-settings-gitlab-row");
  await wideApp.waitFor("id:gitlab-settings-section");
  const section = wideApp.layout("id:gitlab-settings-section")!;
  expect(section).toBeDefined();
  expect(section.x + section.width).toBeLessThanOrEqual(1024);
});
