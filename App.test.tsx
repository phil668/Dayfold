import { expect, open, test } from "nsh/test";

test("desktop workbench defaults to English Work, fills full viewport height, filters issues, and toggles board view", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Dayfold");
  await app.waitFor("Work");
  await app.waitFor("修复支付后订单状态不刷新");
  await app.waitFor("Today's hours");

  // Verify zero empty gap at the bottom of the window (sidebar stretches to full 860pt)
  const sidebar = app.layout("id:desktop-sidebar")!;
  expect(sidebar).toBeDefined();
  expect(Math.round(sidebar.y + sidebar.height)).toBe(860);

  // Switch scope tabs (SegmentedControl wrapping Tabs)
  await app.press("label:Backlog");
  await app.waitFor("评估短信验证的替代方案");
  await app.press("label:Active cycle");
  await app.waitFor("修复支付后订单状态不刷新");

  // Priority filter DropdownMenu
  await app.press("label:Filter by priority");
  await app.press("text:High priority");
  await app.waitFor("补充弱网下的支付异常提示");

  await app.press("label:Filter by priority");
  await app.press("text:All priorities");
  await app.waitFor("接入新设备登录验证");

  // Starts in 3-column Kanban board view by default; toggle to list view and back
  await app.waitFor("id:board-column-in_progress");
  await app.waitFor("label:Switch to list view");
  await app.press("label:Switch to list view");
  await app.waitFor("label:Switch to board view");
  await app.press("label:Switch to board view");
  await app.waitFor("id:board-column-in_progress");
});

test("creates an issue with Linear composer (auto-focused title) and logs >4h progress with auto-split", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");

  // Open New Issue composer — title input should be auto-focused immediately
  await app.press("id:topbar-new-issue");
  await app.waitFor("id:issue-title-input");
  await app.keyboard.press("a");
  await app.keyboard.press("b");
  expect(app.value("id:issue-title-input")).toBe("ab");
  await app.clear("id:issue-title-input");

  // Change priority pill Select inside composer
  await app.press("label:Priority");
  await app.press("text:High priority");

  await app.type("id:issue-title-input", "支持支付结果页离线缓存回显");
  await app.type("id:issue-desc-input", "断网重连后优先展示最近一次已确认状态");
  await app.press("id:issue-submit-btn");

  // Lands on IssueDetailView for newly created PAY-48
  await app.waitFor("PAY-48");
  await app.waitFor("支持支付结果页离线缓存回显");

  // Log 5.5h progress — activity input should auto-focus immediately
  await app.press("id:detail-log-progress");
  await app.waitFor("id:log-activity-input");
  await app.keyboard.press("z");
  expect(app.value("id:log-activity-input")).toBe("z");
  await app.clear("id:log-activity-input");
  await app.type("id:log-activity-input", "实现支付状态本地持久化与回显验证");
  await app.type("id:log-hours-input", "5.5");
  await app.waitFor("Auto-splits into 4 h + 1.5 h on Excel export");

  await app.press("label:More options");
  await app.waitFor("id:log-deliverable-input");
  await app.press("id:log-submit-btn");

  await app.waitFor("5.5 h total");
  expect(app.texts().some((t) => t.includes("Splits to 4 h + 1.5 h"))).toBe(true);
});

test("imports PM .xlsm template, maps resources, resolves review item, and exports lossless .xlsm", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Dayfold");

  // Navigate to Monthly Timesheet
  await app.press("id:nav-month");
  await app.waitFor("December 2026");

  // Open Template Inspector and import sample PM .xlsm workbook
  await app.press("Import template…");
  await app.waitFor("id:import-sample-xlsm-btn");
  await app.press("id:import-sample-xlsm-btn");
  await app.waitFor("Staff V02766 · 劉粵");
  await app.waitFor("PM project catalog (參數設置 · 6)");

  // Map all projects & December logs to assigned allocation P443-H25AY
  await app.press("id:map-all-to-P443-H25AY");
  // Verify project mapping Select stays strictly inside its container without text overflow
  const mapSelect = app.layout("id:project-mapping-select-PAY")!;
  expect(mapSelect).toBeDefined();
  expect(mapSelect.width).toBeLessThanOrEqual(290);
  await app.press("Done");

  // Only 1 intentional missing-deliverable record remains; filter & fix it
  await app.waitFor("1 to review");
  await app.press("id:month-toggle-problems");
  await app.waitFor("梳理新设备验证流程");
  await app.press("梳理新设备验证流程");

  // "More options" auto-expands because this record has a blocking error
  await app.waitFor("id:log-deliverable-input");
  await app.type("id:log-deliverable-input", "输出新设备登录验证状态机文档");
  await app.press("id:log-submit-btn");

  await app.waitFor("Ready to export");

  // Timesheet area keeps only the topbar icon-only export button (no text export button)
  expect(app.texts()).not.toContain("Preview export…");
  expect(app.texts()).not.toContain("Preview & export .xlsm");

  // Open Export Preview via topbar export icon and write lossless .xlsm copy
  await app.press("id:topbar-preview-export");
  await app.waitFor("id:preview-export-commit-btn");
  await app.press("id:preview-export-commit-btn");
  await app.waitFor("Losslessly wrote 44 rows · 165.5 h");
});

test("compact desktop window adapts to responsive mobile layout with daily brief and bottom tabs", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 390,
    height: 844,
  });
  await app.waitFor("Today's hours");

  // Open compact Settings sheet — should NOT render a redundant bottom "Done" footer button
  await app.press("id:topbar-open-prefs");
  await app.waitFor("Appearance & language");
  await app.waitFor("id:cloud-sync-status-row");
  expect(app.shows("id:appearance-done-btn")).toBe(false);
  expect(app.shows("id:cloud-sync-provider-select")).toBe(false);
  await app.keyboard.press("escape");

  await app.press("label:View daily hours breakdown");
  await app.waitFor("Daily hours");
  await app.press("Review monthly timesheet");
  await app.waitFor("December 2026");
});

test("appearance cards, language Select, global shortcut, daily reminder, and centralized Command shortcuts dialog work cleanly", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");

  // Main workbench should have no stray inline shortcut badges and no sidebar footer template button
  expect(app.texts()).not.toContain("⌘ K");
  expect(app.texts()).not.toContain("C");
  expect(app.texts()).not.toContain("L");
  expect(app.texts()).not.toContain("Local SQLite");
  expect(app.texts()).not.toContain("Local workspace");

  // Sidebar settings icon should be titled "Settings" (not "Appearance & language")
  expect(app.shows("label:Settings")).toBe(true);

  // Command palette auto-focuses search input on click
  await app.press("id:sidebar-search-btn");
  await app.waitFor("id:command-palette");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:command-palette"));

  // Open centralized shortcuts sheet via sidebar Command icon (includes Global quick log)
  await app.press("id:sidebar-open-shortcuts");
  await app.waitFor("Keyboard shortcuts");
  await app.waitFor("Global quick log (anywhere)");
  await app.waitFor("⌘ K");
  await app.waitFor("⌥ ↑↓←→");
  await app.press("id:shortcuts-close-btn");

  // Open Settings (Appearance & Language) modal from sidebar footer button
  await app.press("label:Settings");
  await app.waitFor("Appearance & language");
  await app.waitFor("id:global-shortcut-select");
  await app.waitFor("id:daily-reminder-checkbox");

  // Toggle global shortcut and daily reminder setting
  await app.press("id:global-shortcut-select");
  await app.press("text:⌥ Space");
  await app.press("id:daily-reminder-checkbox");
  await app.press("id:daily-reminder-checkbox");

  // Switch appearance across Light and Dark cards
  await app.press("id:choice-card-light");
  await app.press("id:choice-card-dark");

  // Switch interface language via Select to Simplified Chinese
  await app.press("id:language-select");
  await app.press("text:简体中文");
  await app.waitFor("外观与语言");
  await app.waitFor("工作");
  await app.waitFor("今日工时");
  expect(app.texts()).not.toContain("我的工作");
  expect(app.texts()).not.toContain("我的项目");

  // Switch interface language via Select to Traditional Chinese
  await app.press("id:language-select");
  await app.press("text:繁體中文");
  await app.waitFor("外觀與語言");
  await app.waitFor("今日工時");
  await app.waitFor("專案");

  // Switch back to English and close
  await app.press("id:language-select");
  await app.press("text:English");
  await app.waitFor("Appearance & language");
  await app.press("id:appearance-done-btn");
  await app.waitFor("Work");
  await app.waitFor("Today's hours");
});

test("kanban board cards support cross-column drag, intra-column reorder, Escape cancel, click, context menu, and non-shifting toast", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Dayfold");

  const sidebarBefore = app.layout("id:desktop-sidebar")!;
  expect(Math.round(sidebarBefore.height)).toBe(860);

  // Already starts in 3-column Kanban board view by default
  await app.waitFor("id:board-column-in_progress");
  await app.waitFor("id:board-card-PAY-47");
  await app.waitFor("id:board-card-FIN-09");
  await app.waitFor("id:board-card-PAY-42");

  // 1. Mid-drag preview & insertion indicator + Escape cancels cleanly
  const fin09Before = app.layout("id:board-card-FIN-09")!;
  await app.dragAndHold("id:board-card-PAY-47", "id:board-card-FIN-09");
  expect(app.shows("id:drag-preview-PAY-47")).toBe(true);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:drag-preview-PAY-47"));
  await app.drop();
  const pay47AfterCancel = app.layout("id:board-card-PAY-47")!;
  // Todo column sits to the left of In progress (Todo -> In progress -> Done)
  expect(pay47AfterCancel.x).toBeLessThan(fin09Before.x - 100);

  // 2. Cross-column drag: drag PAY-47 from Todo onto FIN-09 in In progress
  await app.drag("id:board-card-PAY-47", "id:board-card-FIN-09");
  await app.waitFor("PAY-47 moved to In progress");

  // Verify floating toast overlay does NOT push the sidebar upward
  const sidebarDuringToast = app.layout("id:desktop-sidebar")!;
  expect(Math.round(sidebarDuringToast.y)).toBe(Math.round(sidebarBefore.y));
  expect(Math.round(sidebarDuringToast.height)).toBe(860);

  const fin09Col = app.layout("id:board-column-in_progress")!;
  const pay47Moved = app.layout("id:board-card-PAY-47")!;
  expect(pay47Moved.x).toBeGreaterThanOrEqual(fin09Col.x);
  expect(pay47Moved.x).toBeLessThan(fin09Col.x + fin09Col.width);

  // 3. Intra-column reorder: drag FIN-09 below PAY-42 inside In progress
  const fin09Pre = app.layout("id:board-card-FIN-09")!;
  const pay42Pre = app.layout("id:board-card-PAY-42")!;
  expect(fin09Pre.y).toBeLessThan(pay42Pre.y);
  await app.drag("id:board-card-FIN-09", {
    x: 0,
    y: pay42Pre.y + pay42Pre.height * 0.8 - (fin09Pre.y + fin09Pre.height / 2),
  });
  await app.waitUntil(() => {
    const a = app.layout("id:board-card-FIN-09");
    const b = app.layout("id:board-card-PAY-42");
    return Boolean(a && b && a.y > b.y);
  });

  // 4. Context menu move on desktop: right-click PAY-47 and move to Done
  await app.rightClick("id:board-card-PAY-47");
  await app.chooseMenuItem("Move to Done");
  await app.waitFor("PAY-47 moved to Done");
  const doneCol = app.layout("id:board-column-done")!;
  const pay47Done = app.layout("id:board-card-PAY-47")!;
  expect(pay47Done.x).toBeGreaterThanOrEqual(doneCol.x);
  expect(pay47Done.x).toBeLessThan(doneCol.x + doneCol.width);

  // 5. Normal click on a draggable card still opens IssueDetailView
  await app.press("label:PAY-42 修复支付后订单状态不刷新");
  await app.waitFor("id:detail-log-progress");
});

test("list view task rows support drag-and-drop across status groups", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.press("label:Switch to list view");
  await app.waitFor("id:issue-row-item-PAY-47");
  await app.waitFor("id:list-group-header-in_progress");

  await app.drag("id:issue-row-item-PAY-47", "id:list-group-header-in_progress");
  await app.waitFor("PAY-47 moved to In progress");
});

test("project modal auto-focuses name input and uses visual color picker without system, icon, budget, or name placeholder", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");

  // Open New Project dialog from sidebar "+" button — name input should auto-focus immediately
  await app.press("label:New project");
  await app.waitFor("id:project-modal");
  await app.waitFor("id:project-color-picker");
  await app.keyboard.press("x");
  await app.keyboard.press("y");
  expect(app.value("id:project-name-input")).toBe("xy");
  await app.clear("id:project-name-input");

  // Removed fields should not appear
  expect(app.texts()).not.toContain("Default system");
  expect(app.texts()).not.toContain("Project icon");
  expect(app.texts()).not.toContain("Local budget (h)");

  // Pick a preset color swatch and create a project
  await app.press("id:color-swatch-project-5");
  await app.type("id:project-name-input", "Design System");
  await app.press("id:project-submit-btn");

  await app.waitFor("Design System");
  await app.waitFor("DEMO-04");
});

test("monthly timesheet calendar displays weekdays, China holidays/makeup workdays, benchmark, and day filtering", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");

  await app.press("id:nav-month");
  await app.waitFor("December 2026");
  await app.waitFor("id:month-calendar-grid");
  await app.waitFor("id:month-benchmark-card");

  // Template notice banner can be closed cleanly
  await app.waitFor("id:dismiss-template-banner");
  await app.press("id:dismiss-template-banner");
  await app.waitUntil(() => !app.shows("id:dismiss-template-banner"));

  // Topbar export button is icon-only (no text label)
  expect(app.shows("id:topbar-preview-export")).toBe(true);
  expect(app.texts()).not.toContain("Preview export…");

  // Monday-first headers and 23-workday benchmark (184 h) for Dec 2026
  await app.waitFor("Mon");
  await app.waitFor("Sun");
  await app.waitFor("/ 184 h");
  await app.waitFor("21 / 23");
  await app.waitFor("12/29 · 5.5 h");

  // Verify pixel-exact vertical grid line alignment across all 5 weeks (Tuesday column: Dec 1, 8, 15, 22, 29)
  const tueIds = [
    "id:calendar-day-2026-12-01",
    "id:calendar-day-2026-12-08",
    "id:calendar-day-2026-12-15",
    "id:calendar-day-2026-12-22",
    "id:calendar-day-2026-12-29",
  ];
  const tueFirst = app.layout(tueIds[0])!;
  for (const sel of tueIds.slice(1)) {
    const cur = app.layout(sel)!;
    expect(Math.abs(cur.x - tueFirst.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(cur.width - tueFirst.width)).toBeLessThanOrEqual(0.5);
  }
  // And Thursday column across row 1 (padded left) & row 5 (padded right): Dec 3 vs Dec 31
  const dec03 = app.layout("id:calendar-day-2026-12-03")!;
  const dec31 = app.layout("id:calendar-day-2026-12-31")!;
  expect(Math.abs(dec03.x - dec31.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(dec03.width - dec31.width)).toBeLessThanOrEqual(0.5);

  // Click Dec 28 cell to filter table to single day
  await app.press("id:calendar-day-2026-12-28");
  await app.waitFor("Dec 28 · Mon");
  await app.press("id:calendar-day-2026-12-28");

  // Step back to Oct 2026 to verify China National Day (Oct 1-7) & Oct 10 makeup workday (18 workdays = 144 h)
  await app.press("id:month-prev-btn");
  await app.waitFor("November 2026");
  await app.press("id:month-prev-btn");
  await app.waitFor("October 2026");
  await app.waitFor("Nat'l");
  await app.waitFor("Work");
  await app.waitFor("/ 144 h");
});

test("new cycle modal uses DatePicker for start and end dates and auto-focuses name", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");

  await app.press("id:nav-cycles");
  await app.waitFor("label:New cycle");
  await app.press("label:New cycle");
  await app.waitFor("id:cycle-name-input");
  await app.waitFor("id:cycle-start-date-picker");
  await app.waitFor("id:cycle-end-date-picker");

  // Open start DatePicker popover and pick day 19 (after Cycle 27 ending 01/17)
  await app.press("id:cycle-start-date-picker");
  await app.waitFor("text:19");
  await app.press("text:19");
  await app.waitFor("2027-01-19");

  // Open end DatePicker popover and pick day 25
  await app.press("id:cycle-end-date-picker");
  await app.waitFor("text:25");
  await app.press("text:25");
  await app.waitFor("2027-01-25");

  await app.press("Create cycle");
  await app.waitFor("2027-01-19 – 2027-01-25");
});

test("log composer breadcrumb switches work items including standalone Leave (请假)", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");

  // Open Log Progress from the daily rail
  await app.press("id:rail-log-progress");
  await app.waitFor("id:log-work-item-select");

  // Click the breadcrumb to switch to another issue first
  await app.press("id:log-work-item-select");
  await app.waitFor("text:Leave");
  await app.press("text:PAY-42  修复支付后订单状态不刷新");

  // Click breadcrumb again and switch to Leave
  await app.press("id:log-work-item-select");
  await app.press("text:Leave");

  // Leave mode exposes 8 h preset chip and allows optional reason
  await app.waitFor("id:log-composer-dialog >> text:8 h");
  await app.type("id:log-activity-input", "Annual leave");
  await app.press("id:log-composer-dialog >> text:8 h");
  await app.waitFor("Auto-splits into 4 h + 4 h on Excel export");
  await app.press("id:log-submit-btn");

  // Saved Leave record appears cleanly in today's work logs rail
  await app.waitFor("Annual leave");
  await app.waitFor("Leave");
});

test("sidebar projects support drag reorder and right-click context menu (rename, pin, delete with confirmation)", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");
  await app.waitFor("id:sidebar-project-item-PAY");
  await app.waitFor("id:sidebar-project-item-ACC");
  await app.waitFor("id:sidebar-project-item-FIN");

  // 1. Drag FIN above PAY to reorder sidebar projects
  const payPre = app.layout("id:sidebar-project-item-PAY")!;
  const finPre = app.layout("id:sidebar-project-item-FIN")!;
  expect(finPre.y).toBeGreaterThan(payPre.y);
  await app.drag("id:sidebar-project-item-FIN", {
    x: 0,
    y: payPre.y + 4 - (finPre.y + finPre.height / 2),
  });
  await app.waitUntil(() => {
    const a = app.layout("id:sidebar-project-item-FIN");
    const b = app.layout("id:sidebar-project-item-PAY");
    return Boolean(a && b && a.y < b.y);
  });

  // 2. Right-click ACC -> Rename inline
  await app.rightClick("id:sidebar-project-item-ACC");
  await app.chooseMenuItem("Rename");
  await app.waitFor("id:sidebar-project-rename-input");
  await app.clear("id:sidebar-project-rename-input");
  await app.type("id:sidebar-project-rename-input", "Account Core");
  await app.submit("id:sidebar-project-rename-input");
  await app.waitFor("Account Core");

  // 3. Right-click PAY -> Pin project (moves PAY to top with pin icon)
  await app.rightClick("id:sidebar-project-item-PAY");
  await app.chooseMenuItem("Pin project");
  await app.waitFor("id:sidebar-project-pinned-PAY");
  await app.waitUntil(() => {
    const payNow = app.layout("id:sidebar-project-item-PAY");
    const finNow = app.layout("id:sidebar-project-item-FIN");
    return Boolean(payNow && finNow && payNow.y < finNow.y);
  });

  // 4. Right-click FIN -> Delete project… requires secondary confirmation
  let seenDialogTitle = "";
  app.onDialog((dlg) => {
    seenDialogTitle = dlg.title ?? "";
    return "Cancel";
  });
  await app.rightClick("id:sidebar-project-item-FIN");
  await app.chooseMenuItem("Delete project…");
  await app.waitUntil(() => seenDialogTitle.includes("商户对账"));
  // Canceling keeps the project intact
  expect(app.shows("id:sidebar-project-item-FIN")).toBe(true);

  // Confirming deletes the project cleanly
  app.onDialog(() => "Delete project");
  await app.rightClick("id:sidebar-project-item-FIN");
  await app.chooseMenuItem("Delete project…");
  await app.waitUntil(() => !app.shows("id:sidebar-project-item-FIN"));
});

test("settings modal uses built-in Supabase cloud sync without manual provider selection", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");

  await app.press("label:Settings");
  await app.waitFor("id:cloud-sync-status-row");
  await app.waitFor("Automatic cloud sync active");
  await app.waitFor("id:cloud-sync-now-btn");
  expect(app.enabled("id:cloud-sync-now-btn")).toBe(true);

  // User provider/endpoint/key inputs should no longer be rendered
  expect(app.shows("id:cloud-sync-provider-select")).toBe(false);
  expect(app.shows("id:cloud-sync-endpoint-input")).toBe(false);
  expect(app.shows("id:cloud-sync-apikey-input")).toBe(false);
});

test("resizable panels allow freely dragging dividers to resize sidebar and daily rail within bounds and preserve sizes across toggles", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");
  await app.waitFor("id:desktop-sidebar");
  await app.waitFor("id:desktop-daily-rail");

  // Two resize handles exist between the three visible desktop panels
  expect(app.count("label:Resize panels")).toBe(2);

  const sidebar0 = app.layout("id:desktop-sidebar")!;
  const main0 = app.layout("id:main-resizable-panel")!;
  const rail0 = app.layout("id:desktop-daily-rail")!;
  expect(Math.round(sidebar0.width)).toBe(224);
  expect(Math.round(rail0.width)).toBe(320);
  // 2 visible 1pt divider handles sit between the 3 panels (224 + 1 + 774 + 1 + 320 = 1320)
  expect(Math.round(sidebar0.width + main0.width + rail0.width)).toBe(1318);
  expect(Math.round(rail0.x + rail0.width)).toBe(1320);

  // 1. Drag left divider right by +60pt -> sidebar widens, center shrinks, rail stays at 320pt
  await app.drag("label:Resize panels >> nth=0", { x: 60, y: 0 });
  const sidebarAfterGrow = app.layout("id:desktop-sidebar")!;
  const railAfterLeftDrag = app.layout("id:desktop-daily-rail")!;
  expect(Math.abs(sidebarAfterGrow.width - 284)).toBeLessThanOrEqual(2);
  expect(Math.abs(railAfterLeftDrag.width - 320)).toBeLessThanOrEqual(2);

  // 2. Clamp sidebar to maxSize (360pt) and minSize (180pt)
  await app.drag("label:Resize panels >> nth=0", { x: 240, y: 0 });
  expect(Math.abs(app.layout("id:desktop-sidebar")!.width - 360)).toBeLessThanOrEqual(2);

  await app.drag("label:Resize panels >> nth=0", { x: -300, y: 0 });
  expect(Math.abs(app.layout("id:desktop-sidebar")!.width - 180)).toBeLessThanOrEqual(2);

  // Set sidebar to a custom width (~250pt) to verify preservation across collapse/expand
  await app.drag("label:Resize panels >> nth=0", { x: 70, y: 0 });
  const sidebarCustom = app.layout("id:desktop-sidebar")!.width;
  expect(Math.abs(sidebarCustom - 250)).toBeLessThanOrEqual(2);

  // 3. Drag right divider left by -80pt -> daily rail widens to ~400pt, sidebar keeps its custom width
  await app.drag("label:Resize panels >> nth=1", { x: -80, y: 0 });
  const railCustom = app.layout("id:desktop-daily-rail")!.width;
  expect(Math.abs(railCustom - 400)).toBeLessThanOrEqual(2);
  expect(Math.abs(app.layout("id:desktop-sidebar")!.width - sidebarCustom)).toBeLessThanOrEqual(2);

  // 4. Clamp daily rail to maxSize (480pt) and minSize (260pt), then back to ~380pt
  await app.drag("label:Resize panels >> nth=1", { x: -200, y: 0 });
  expect(Math.abs(app.layout("id:desktop-daily-rail")!.width - 480)).toBeLessThanOrEqual(2);

  await app.drag("label:Resize panels >> nth=1", { x: 320, y: 0 });
  expect(Math.abs(app.layout("id:desktop-daily-rail")!.width - 260)).toBeLessThanOrEqual(2);

  await app.drag("label:Resize panels >> nth=1", { x: -120, y: 0 });
  const railKept = app.layout("id:desktop-daily-rail")!.width;
  expect(Math.abs(railKept - 380)).toBeLessThanOrEqual(2);

  // 5. Collapse and re-expand sidebar: handle count drops to 1, then restores at custom width
  await app.press("label:Collapse sidebar");
  await app.waitUntil(() => app.count("label:Resize panels") === 1);
  expect(app.layout("id:main-resizable-panel")!.width).toBeGreaterThan(900);

  await app.press("label:Expand sidebar");
  await app.waitUntil(() => app.count("label:Resize panels") === 2);
  expect(Math.abs(app.layout("id:desktop-sidebar")!.width - sidebarCustom)).toBeLessThanOrEqual(2);

  // 6. Navigate to Monthly Timesheet (auto-hides daily rail) and back to Work (restores rail width)
  await app.press("id:nav-month");
  await app.waitFor("December 2026");
  expect(app.count("label:Resize panels")).toBe(1);

  await app.press("id:nav-work");
  await app.waitFor("Work");
  expect(app.count("label:Resize panels")).toBe(2);
  expect(Math.abs(app.layout("id:desktop-daily-rail")!.width - railKept)).toBeLessThanOrEqual(2);
});

test("board columns follow Todo -> In progress -> Done order with bottom quick-add, card created time, and Bug/Feature labels", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });

  await app.waitFor("id:board-column-todo");
  await app.waitFor("id:board-column-in_progress");
  await app.waitFor("id:board-column-done");

  // 1. Column order: Todo < In progress < Done
  const todoCol = app.layout("id:board-column-todo")!;
  const inProgCol = app.layout("id:board-column-in_progress")!;
  const doneCol = app.layout("id:board-column-done")!;
  expect(todoCol.x).toBeLessThan(inProgCol.x);
  expect(inProgCol.x).toBeLessThan(doneCol.x);

  // 2. Card footer displays creation timestamp
  await app.waitFor("id:board-card-created-PAY-42");
  expect(app.texts("id:board-card-created-PAY-42")[0]).toContain("12/01");

  // 3. Bottom icon-only '+' button on each column has no visible label text and opens Issue Composer pre-set to that status
  expect(app.texts()).not.toContain("Add issue");
  expect(app.texts("id:board-column-add-todo").join("").trim()).toBe("");
  expect(app.texts("id:board-column-add-in_progress").join("").trim()).toBe("");
  await app.press("id:board-column-add-in_progress");
  await app.waitFor("id:issue-composer-dialog");
  await app.waitFor("id:composer-label-Bug");
  await app.waitFor("id:composer-label-Feature");

  // Toggle Bug label, create custom label "Urgent", and submit issue
  await app.press("id:composer-label-Bug");
  await app.press("id:composer-add-label-btn");
  await app.type("id:composer-new-label-input", "Perf");
  await app.press("id:composer-create-label-btn");
  await app.waitFor("id:composer-label-Perf");

  await app.type("id:issue-title-input", "Optimize board column rendering");
  await app.press("id:issue-submit-btn");
  await app.waitFor("Optimize board column rendering");
  await app.waitFor("Perf");

  // 4. Newly created issue opens directly in Issue Detail; create + attach a new label from the Labels row
  await app.waitFor("id:detail-labels-menu");
  await app.press("id:detail-labels-menu");
  await app.waitFor("New label…");
  await app.press("New label…");
  await app.type("id:detail-new-label-input", "Docs");
  await app.press("id:detail-create-label-btn");
  await app.waitFor("Docs");
});

test("ideas module supports N quick-capture, inline capture with title/body/checklist/images, checklist toggling, and converting to an issue", async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
  });
  await app.waitFor("Work");

  // Mock image picker with a minimal 1x1 PNG file
  const tinyPng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
    0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
    0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
  app.onPick(() => [
    { name: "whiteboard.png", type: "image/png", data: tinyPng },
  ]);

  // 1. Press 'n' from Work view to summon Quick Capture Idea dialog
  await app.keyboard.press("n");
  await app.waitFor("id:idea-composer-dialog");
  await app.type("id:idea-modal-title-input", "Optimize search indexing");
  await app.type("id:idea-modal-content-input", "Debounce query and cache recent project matches.");
  await app.press("id:idea-modal-toggle-checklist");
  await app.type("id:idea-modal-checklist-input", "Profile cold query latency");
  await app.press("id:idea-modal-checklist-add-btn");
  await app.press("id:idea-modal-pick-images");
  await app.waitFor("id:idea-modal-images-strip");
  await app.press("id:idea-modal-submit-btn");
  await app.waitFor("Idea captured");

  // 2. Navigate to Ideas from sidebar (shows active count badge)
  await app.press("id:nav-ideas");
  await app.waitFor("Optimize search indexing");
  await app.waitFor("0/1 done");

  // 3. Toggle checklist item directly on the card
  await app.press("label:Profile cold query latency");
  await app.waitFor("1/1 done");

  // 4. Open attached image preview dialog and close it
  await app.press("label:whiteboard.png");
  await app.waitFor("id:idea-image-preview-dialog");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:idea-image-preview-dialog"));

  // 5. Convert the idea into a formal Issue (prefills title + content + checklist markdown)
  await app.press("label:Convert to issue");
  await app.waitFor("id:issue-composer-dialog");
  expect(app.value("id:issue-title-input")).toBe("Optimize search indexing");
  expect(app.value("id:issue-desc-input")).toContain("- [x] Profile cold query latency");
  await app.press("id:issue-submit-btn");
  await app.waitFor("PAY-48");
  await app.waitFor("Optimize search indexing");

  // 6. Return to Ideas -> Converted tab shows linked PAY-48 badge
  await app.press("id:nav-ideas");
  await app.press("text:Converted 1");
  await app.waitFor("id:idea-linked-issue-PAY-48");

  // 7. Capture another idea using the inline capture box on the Ideas page
  await app.press("text:Inbox");
  await app.type("id:idea-inline-title-input", "Inline spark note");
  await app.type("id:idea-inline-content-input", "Check mobile dark mode borders");
  await app.press("id:idea-inline-submit-btn");
  await app.waitFor("Inline spark note");
});

const GITLAB_INSTANCE = "https://gitlab.example.com/gitlab";
const GITLAB_ISSUE_URL =
  "https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/144";
const GITLAB_FIXTURE_ISSUE = {
  id: 98765,
  iid: 144,
  project_id: 312,
  title: "示例组件切换大小写后显示未更新",
  description:
    "- **现象**：键盘仍显示大写\n- 预期：显示小写\n\n[关联记录](../issues/67)\n\n![截图](/uploads/0123456789abcdef0123456789abcdef/demo.png)\n\n[视频](/uploads/fedcba9876543210fedcba9876543210/demo.mp4)",
  state: "opened",
  labels: ["Bug"],
  assignees: [],
  web_url: GITLAB_ISSUE_URL,
  updated_at: "2026-12-29T08:00:00Z",
};
const GITLAB_SAMPLE_MP4 =
  "\u0000\u0000\u0000\u0018ftypisom\u0000\u0000\u0002\u0000isommp41";

test("desktop GitLab integration covers settings, import preview, media download/offline, dedup, refresh, work logs, and unlink", async () => {
  let remoteState = "opened";
  let remoteUpdatedAt = "2026-12-29T08:00:00Z";
  let offlineMode = false;
  const seenAuthUrls: string[] = [];

  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
    network: {
      "GET https://gitlab.example.com/gitlab/api/v4/user": (req) => {
        seenAuthUrls.push(req.url);
        expect(req.headers["private-token"] ?? req.headers["PRIVATE-TOKEN"]).toBe(
          "glpat-test-desktop-token",
        );
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          body: { id: 7, username: "alice", name: "Alice Dev" },
        };
      },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/forms%2Fbuildpack%2Fxbk_vue_romulus/issues/144":
        (req) => {
          seenAuthUrls.push(req.url);
          return {
            status: 200,
            headers: { "content-type": "application/json" },
            body: {
              ...GITLAB_FIXTURE_ISSUE,
              state: remoteState,
              updated_at: remoteUpdatedAt,
            },
          };
        },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/312/issues/144": (
        req,
      ) => {
        seenAuthUrls.push(req.url);
        if (offlineMode) {
          return { error: "network unreachable" };
        }
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          body: {
            ...GITLAB_FIXTURE_ISSUE,
            state: remoteState,
            updated_at: remoteUpdatedAt,
          },
        };
      },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/312/uploads/0123456789abcdef0123456789abcdef/demo.png":
        () => ({
          status: 200,
          headers: { "content-type": "image/png" },
          body: "PNG_IMAGE_BYTES_FIXTURE",
        }),
      "GET https://gitlab.example.com/gitlab/api/v4/projects/312/uploads/fedcba9876543210fedcba9876543210/demo.mp4":
        () => ({
          status: 200,
          headers: { "content-type": "video/mp4" },
          body: GITLAB_SAMPLE_MP4,
        }),
    },
  });

  await app.waitFor("Work");

  // 1. Configure GitLab in Settings dialog (test connection -> save -> token cleared)
  await app.press("id:sidebar-open-prefs");
  await app.waitFor("id:gitlab-settings-section");
  await app.type("id:gitlab-instance-input", `${GITLAB_INSTANCE}/`);
  await app.type("id:gitlab-token-input", "glpat-test-desktop-token");
  await app.press("id:gitlab-test-btn");
  await app.waitFor("Connected as @alice");

  await app.press("id:gitlab-save-btn");
  await app.waitFor("id:gitlab-connected-card");
  await app.waitFor("Connected · @alice");
  await app.press("id:appearance-done-btn");
  await app.waitUntil(() => !app.shows("id:appearance-modal"));

  // 2. Import from GitLab inside New Issue composer (with trailing slash & #note anchor)
  await app.press("id:topbar-new-issue");
  await app.waitFor("id:composer-import-gitlab-btn");
  await app.press("id:composer-import-gitlab-btn");
  await app.type("id:gitlab-url-input", `${GITLAB_ISSUE_URL}/?tab=notes#note_5`);
  await app.press("id:gitlab-preview-btn");
  await app.waitFor("id:gitlab-preview-card");
  expect(app.value("id:issue-title-input")).toBe(
    "示例组件切换大小写后显示未更新",
  );

  // User renames local title and writes separate local notes
  await app.clear("id:issue-title-input");
  await app.type("id:issue-title-input", "键盘大小写状态修复");
  await app.type("id:issue-desc-input", "本地排查备注：先检查输入法焦点事件");
  await app.press("id:issue-submit-btn");

  // 3. Detail view displays BOTH local notes and GitLab original snapshot
  await app.waitFor("id:gitlab-issue-content");
  await app.waitFor("键盘大小写状态修复");
  await app.waitFor("本地排查备注：先检查输入法焦点事件");
  await app.waitFor("示例组件切换大小写后显示未更新");
  await app.waitFor("forms/buildpack/xbk_vue_romulus #144");

  // Toggle View raw and verify exact raw Markdown preserved verbatim
  await app.press("id:gitlab-toggle-raw-btn");
  await app.waitFor("id:gitlab-raw-markdown");
  expect(app.texts().some((t) => t.includes("[关联记录](../issues/67)"))).toBe(
    true,
  );
  await app.press("id:gitlab-toggle-raw-btn");
  await app.waitFor("id:gitlab-markdown-view");

  // Download MP4 video and verify native Video player + Save offline
  // Wait for creation toast to dismiss so bottom floating ToastViewport never covers the button.
  await app.waitUntil(() => !app.shows("Created PAY-48"), { timeout: 6000 });
  await app.waitFor("id:gitlab-media-download-video");
  await app.press("id:gitlab-media-download-video");
  await app.waitFor("id:gitlab-video-player");
  await app.press("id:gitlab-media-video >> id:gitlab-media-save-offline-btn");
  await app.waitFor("Saved offline");

  // 4. Refresh while online -> updates remote state to Closed without altering local title/notes
  remoteState = "closed";
  remoteUpdatedAt = "2026-12-30T10:00:00Z";
  await app.press("id:gitlab-refresh-btn");
  await app.waitFor("Closed");
  await app.waitFor("键盘大小写状态修复");
  await app.waitFor("本地排查备注：先检查输入法焦点事件");

  // 5. Offline refresh fails gracefully while keeping cached body readable & allowing work logging
  offlineMode = true;
  await app.press("id:gitlab-refresh-btn");
  await app.waitFor("id:gitlab-refresh-error");
  await app.waitFor(
    "Cannot reach GitLab right now — please check company Wi-Fi",
  );
  await app.waitFor("示例组件切换大小写后显示未更新");

  // Log work hours while offline
  await app.press("id:detail-log-progress");
  await app.waitFor("id:log-activity-input");
  await app.type("id:log-activity-input", "离线定位大小写切换问题");
  await app.type("id:log-hours-input", "2");
  await app.press("id:log-submit-btn");
  await app.waitFor("2 h total");

  // 6. Duplicate URL detection in New Issue composer offers "Open existing task" without creating duplicates
  await app.press("label:Back");
  await app.press("id:topbar-new-issue");
  await app.press("id:composer-import-gitlab-btn");
  await app.type("id:gitlab-url-input", GITLAB_ISSUE_URL);
  await app.press("id:gitlab-preview-btn");
  await app.waitFor("id:gitlab-duplicate-banner");
  await app.press("id:gitlab-open-existing-btn");
  await app.waitUntil(() => !app.shows("id:issue-composer-dialog"));
  await app.waitFor("id:gitlab-issue-content");

  // 7. Unlink removes only GitLab source while preserving local task and work logs
  app.onDialog(() => "Unlink");
  await app.press("id:gitlab-unlink-btn");
  await app.waitUntil(() => !app.shows("id:gitlab-issue-content"));
  await app.waitFor("键盘大小写状态修复");
  await app.waitFor("2 h total");

  // Verify every authenticated request targeted only the configured instance API
  expect(seenAuthUrls.length).toBeGreaterThanOrEqual(3);
  for (const u of seenAuthUrls) {
    expect(u.startsWith(`${GITLAB_INSTANCE}/api/v4/`)).toBe(true);
  }
});

test("desktop GitLab handles link-existing-task and error states (user 200 + project 404, 401, HTML login page)", async () => {
  let issueRouteMode: "ok" | "404" | "401" | "html" = "404";

  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1320,
    height: 860,
    network: {
      "GET https://gitlab.example.com/gitlab/api/v4/user": {
        status: 200,
        headers: { "content-type": "application/json" },
        body: { id: 7, username: "alice", name: "Alice Dev" },
      },
      "GET https://gitlab.example.com/gitlab/api/v4/projects/forms%2Fbuildpack%2Fxbk_vue_romulus/issues/144":
        () => {
          if (issueRouteMode === "404") {
            return {
              status: 404,
              headers: { "content-type": "application/json" },
              body: { message: "404 Project Not Found" },
            };
          }
          if (issueRouteMode === "401") {
            return {
              status: 401,
              headers: { "content-type": "application/json" },
              body: { message: "401 Unauthorized" },
            };
          }
          if (issueRouteMode === "html") {
            return {
              status: 200,
              headers: { "content-type": "text/html" },
              body: "<!DOCTYPE html><html><body>SSO Login</body></html>",
            };
          }
          return {
            status: 200,
            headers: { "content-type": "application/json" },
            body: GITLAB_FIXTURE_ISSUE,
          };
        },
    },
  });

  // Connect GitLab account (user API succeeds)
  await app.press("id:sidebar-open-prefs");
  await app.type("id:gitlab-instance-input", GITLAB_INSTANCE);
  await app.type("id:gitlab-token-input", "glpat-error-test");
  await app.press("id:gitlab-save-btn");
  await app.waitFor("id:gitlab-connected-card");
  await app.press("id:appearance-done-btn");

  // Open existing demo issue PAY-42 and open Link GitLab Issue from detail more menu
  await app.press("修复支付后订单状态不刷新");
  await app.waitFor("id:detail-more-menu");
  await app.press("id:detail-more-menu");
  await app.press("text:Link GitLab Issue");
  await app.waitFor("id:gitlab-link-modal");

  // User succeeded (200) but project returns 404 -> clear project/issue not found error
  await app.type("id:gitlab-url-input", GITLAB_ISSUE_URL);
  await app.press("id:gitlab-preview-btn");
  await app.waitFor("id:gitlab-preview-error");
  await app.waitFor(
    "Issue not found or no view permission (404) — check instance subpath, project path, and IID",
  );

  // 401 -> shows Open Settings entry
  issueRouteMode = "401";
  await app.press("id:gitlab-preview-btn");
  await app.waitFor(
    "Access Token invalid or expired (401) — update credentials in Settings",
  );
  await app.waitFor("id:gitlab-preview-open-settings-btn");

  // 200 HTML SSO login page -> rejected as non-API HTML
  issueRouteMode = "html";
  await app.press("id:gitlab-preview-btn");
  await app.waitFor(
    "GitLab returned a login webpage instead of API JSON — check network auth or instance URL",
  );

  // Recover to 200 JSON and link existing task without overwriting its title
  issueRouteMode = "ok";
  await app.press("id:gitlab-preview-btn");
  await app.waitFor("id:gitlab-preview-card");
  await app.press("id:gitlab-confirm-link-btn");
  await app.waitUntil(() => !app.shows("id:gitlab-link-modal"));

  await app.waitFor("id:gitlab-issue-content");
  await app.waitFor("修复支付后订单状态不刷新");
  await app.waitFor("示例组件切换大小写后显示未更新");
});
