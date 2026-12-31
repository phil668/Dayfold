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
