# Dayfold 设计系统与交互规范

Dayfold 是一款面向个人开发者的本地优先（Local-first）任务与工时闭环应用：延续 Linear 的克制信息密度与 Issue / Project / Cycle 工作流，把任务进展与实际工时一次录入本地 SQLite，月底在应用内核对并按每行 0.5–4 小时无损回填至 PM 下发的 `.xlsm` 工时表副本（完整保留公式、校验、样式与 VBA 宏）。

## 1. 目标平台与壳层结构

- **Desktop（macOS 主平台与桌面 Web）**
  - 自绘隐藏式系统标题栏（`titleBar: { style: "hidden", height: 48, controlsOffset: { x: 17, y: 17 } }`），左侧预留原生红黄绿交通灯按钮区域，顶部空白区域支持拖拽窗口（`windowDrag: true`），交互控件显式标记 `windowDrag: false`。
  - 原创可自由调整宽度的三栏工作台（`ResizablePanelGroup` + `ResizablePanel`，拖动分割线实时无延迟调整并持久化至本地存储）：
    - **左栏（导航侧栏，默认 `224pt`，范围 `180–360pt`）**：顶部精简隐藏式标题栏（仅保留展开/收起按钮）、品牌标识、`⌘K` 搜索入口、五大导航目的地（工作 / 灵感及待整理计数 / 项目 / 迭代 / 工时表及待核对计数）、项目列表、当前迭代进度卡片、底部外观与语言设置（`⌘,`）与快捷键入口。
    - **中栏（主工作区 `flex-1`，最小 `320pt`）**：当前视图标题栏（新建任务 `C`、新建灵感 `N`、筛选、列表/看板切换、工时表导入模板与预览导出）、按状态分组的任务列表/三列看板、**灵感速记与流转页（顶部内联速记卡支持标题 + 正文 + 待办勾选框 + 图片附件，支持按待整理/已转任务/已归档筛选、置顶与一键转为正式任务）**、项目/迭代集合或任务详情页。
    - **右栏（今日工时栏，默认 `320pt`，范围 `260–480pt`，工时表视图自动收起）**：按日期切换当日累计工时（`X / 8 h`）、32 段按项目配色的工时刻度条、主操作「记录进展 `L`」、按时间线排列的当日工作记录与底部「核对工时表」快捷跳转。
  - 完整多语言与主题偏好支持（`src/i18n.ts` + `AppearanceModal`）：外观支持「跟随系统 / 浅色 / 深色」（`setColorScheme`），界面语言默认英文（`en`，主工作台标签为 `Home`），通过标准 `Select` 下拉在「跟随系统 / English / 简体中文 / 繁體中文」间实时切换（`setLocale`），两项偏好持久化于本地 SQLite `settings` 表，同时保持写入公司 `.xlsm` 单元格的模板数据值原样不变。
  - 完整应用图标（`assets/icon.svg` + `assets/icon.png`，`nsh.json` `"icon"`）：基于侧栏 `dayfold-mark` 折叠图形制作 1024×1024 全铺不透明 sRGB 图标，符合 Apple macOS / iOS 自动超椭圆裁切与安全留白规范。
  - 完整 macOS 应用菜单栏（`Menu.setApplicationMenu`）：Dayfold（关于、外观与语言设置 `⌘,`、工时模板与本地存储 `⇧⌘,`、隐藏/退出）、文件、编辑、视图（工作台、项目、迭代、工时表、切换侧栏/工时栏、切换列表/看板、级联「外观」子菜单、级联「语言」子菜单）、窗口、帮助（键盘快捷键），随当前语言与外观状态实时同步，并监听 `Application.on("reopen")` 恢复焦点。
- **iOS（iPhone / iPad 原生体验）**
  - **平台与尺寸分离（`src/ui/platform.ts`）**：区分平台类型（`isIOS()`、`isNativeMobile()`）与布局宽度（`isCompactLayout()`、`isTabletLayout()`、`horizontalSizeClass()`），iPhone 横屏或宽屏 iPad 永不退回 macOS 桌面工作台，桌面端窄窗口继续保留紧凑响应适配。
  - **原生导航体系**：
    - **iPhone / 紧凑宽度**：原生 `TabBar`（iOS 26 自动呈现 Liquid Glass 悬浮药丸底栏，旧版本自然回退系统材质），采用系统 SF Symbols（`checklist`、`lightbulb`、`square.stack.3d.up`、`arrow.triangle.2.circlepath`、`calendar`），保留工时表待核对角标；五个标签各自持有独立挂载的原生 `NavStack`（`UINavigationController`），完整保留各标签的导航栈、筛选状态、折叠状态与滚动位置，支持系统 Large Title 滚动收缩、原生返回按钮与边缘交互式侧滑返回（`popOnSwipe`），重复点按当前标签自动回到根页。
    - **iPad 常规宽度**：原生 `SplitView`（`UISplitViewController`），左侧触控友好的分组导航侧栏，右侧独立 `NavStack` 呈现工作台、项目、迭代、工时表与详情页，分屏缩窄至 Compact 时自动平滑回退单栏。
  - **独立 iOS 视觉系统（`theme.json` `ios-*` 语义 Token + `src/ui/ios/`）**：
    - 浅色采用系统分组层级（`ios-grouped-bg: #f2f2f7`、`ios-grouped-surface: #ffffff`），深色采用纯黑 OLED 分组层级（`ios-grouped-bg: #000000`、`ios-grouped-surface: #1c1c1e`、`ios-grouped-elevated: #2c2c2e`），弱化边框与描边，以分组圆角（`14pt` `borderCurve: "continuous"`）、内嵌发丝分隔线与留白建立层次。
    - 遵循 Apple HIG Dynamic Type 字号阶梯（Large Title 34pt、Title 2 22pt、Headline/Body 17pt、Subheadline 15pt、Footnote 13pt、Caption 12pt），所有交互热区 ≥ `44 × 44pt`，在系统辅助功能特大字号（`fontScale() >= 1.35`）下自动折行或切换纵向排版与菜单选择器，杜绝裁切与溢出。
    - iOS 26 Liquid Glass 仅用于系统 `TabBar`、系统 `NavigationBar` 与原生工具栏按钮（`headerRightItems` / `UIMenu`），页面内容卡片保持稳定干净的实色分组表面。
  - **原生 Sheet、表单与搜索**：新建/编辑任务、记录进展、项目/迭代编辑、当日工时详情、导出预览与模板管理均采用原生 `Dialog` `presentation="pageSheet"`（iPad 表单为 `"formSheet"`）+ 系统 `grabber` + `closeOnSwipe`，顶部固定 iOS 模态导航栏（左「取消」/ 中标题 / 右主操作），未保存修改时通过系统 Action Sheet 确认放弃；搜索为独立 iOS 搜索页，空态聚焦最近任务与项目。
  - **Apple Settings 风格设置页**：采用 Inset Grouped 分组（外观、提醒、数据与同步、工时表、关于），原生风格 `Switch` 与子页面选择，并在用户主动开启下班工时提醒时再申请通知权限，拒绝后支持跳转系统设置（`AppSettings.open()`）。
- **Desktop 窄视口回退（`< 760pt`）**
  - 保留紧凑单栏与底部导航栏响应式适配，所有触控热区不小于 `44 × 44pt`。

## 2. 视觉语言、字号与对齐脊线

- **主题与色彩 Token（`theme.json`）**：所有界面颜色均读取语义化 Token，业务与组件层禁止硬编码 `#hex`、`rgba()` 或调色板类名。
  - 深色石墨主题（`#1b1c20` 主画布、`#16171b` 侧栏、`#1a1b20` 工时栏、`#23252c` 浮层）与浅色纸白主题（`#ffffff` 主画布、`#f3f4f8` 侧栏、`#fafbfd` 工时栏）。
  - 鸢尾蓝主操作色（`primary` / `action`），克制的状态色（`success` 已完成/已核对、`warning` 进行中/待核对、`destructive` 阻塞错误/删除）。
  - 四组项目专属序列色（`project-1` 紫、`project-2` 青绿、`project-3` 琥珀、`project-4` 玫红），贯穿左侧项目图标、任务归属、右侧 32 段工时条与当日时间线圆点。
- **圆角阶梯**：`--radius-micro`（4pt：快捷键徽标、月度柱状条）、`--radius-sm`（6pt：分段子项）、`--radius`（8pt：按钮、输入框、选择器、侧栏条目）、`--radius-lg`（12pt：浮层菜单、提示卡片、Toast）、`--radius-xl`（16pt：编辑器弹窗），嵌套表面遵循同心圆角（`inner ≈ outer - padding`）。
- **字体与数字**：界面正文采用系统 UI 字体，任务编号（`PAY-42`）、资源分配编号（`P443-H25AY`）、快捷键与工时数值统一使用等宽或 `tabular-nums` 对齐。
- **间距与脊线**：同一面板的标题栏、工具栏、分组头、任务行与空状态共享统一水平内边距脊线（桌面 `px-6` / 移动 `px-4`）；金额与工时列右对齐；滚动条紧贴 `Scroll` / `List` 容器外缘，内边距置于 `contentClass` 内部。

## 3. 组件分层规范（`src/ui/`）

所有业务视图仅组合 `src/ui/` 组件与基础布局原语（`View`、`Text`、`Scroll`、`List`），严禁在页面中直接从 `nsh/base` 导入交互控件：

- `Icon`：单一 Lucide 矢量图标集，通过 `Image` + `tintColor: token(...)` 响应深浅色主题，不使用任何字符或 Emoji 充当图标。
- `Button` / `IconButton`：封装 `nsh/base` `Button` 与 `Tooltip`，统一 `variant`（`primary`、`outline`、`secondary`、`ghost`、`warning`、`danger`）与 `size`（`xs`、`sm`、`md`、`lg`）。
- `Input` / `Textarea` / `ComposerInput` / `Field`：封装 `nsh/base` `Input`，提供表单标签、无边框 Linear 书写区、`accessibilityLabel` 与就地错误关联（`accessibilityDescribedBy`）。
- `Select` / `QuickSelect`：封装 `nsh/base` `Select`，桌面端浮层与触发器等宽、移动端自适应底部面板，支持 Linear 风格带前置图标的紧凑胶囊选择器。
- `Checkbox`：封装 `nsh/base` `Checkbox`。
- `Tabs` / `Tab` / `SegmentedControl`：封装 `nsh/base` `Tabs`（原生滑动选中指示条）与 `ToggleGroup` + `Toggle`。
- `CollapsibleSection`：封装 `nsh/base` `Collapsible`（`reveal` 弹簧展开），用于「记录进展 → 更多选项」折叠区与任务分组折叠。
- `Dialog` / `Sheet` / `confirmAction`：封装 `nsh/base` `Dialog`、`Sheet` 与系统原生 `AlertDialog.show`。
- `ChoiceCardGroup` / `ChoiceListGroup`：封装 `nsh/base` `ToggleGroup` + `Toggle`，分别用于外观主题三态缩略卡片（支持左右方向键切换）与内嵌分组语言单选列表（支持上下方向键切换）。
- `DropdownMenu` / `DropdownItem` / `DropdownSubmenu`：封装 `nsh/base` `Menu`、`MenuItem` 与 `Submenu`，桌面端级联展开、移动端底部面板内平滑推入。
- `CommandPalette`：封装 `nsh/base` `Dialog` + `Command`，响应 `⌘K` 全局搜索任务、切换视图、切换外观/语言与快捷命令。
- `ToastViewport`：封装 `Overlay` + `nsh/base` `ToastStack` + `Toast`，以 `pointerEvents: "box-none"` 悬浮覆盖于窗口底部居中，不占主布局流且不引起任何面板位移。
- `ResizablePanelGroup` / `ResizablePanel`：封装 `nsh/base` 同名组件，静止时仅绘制 1pt `border-line` 语义细线，悬停/聚焦/按住拖拽时平滑过渡至 `ring` / `primary` 高亮与居中微调手柄，原生逐帧拖动并支持无障碍调整。

## 4. 动效清单（Motion Inventory）

所有动效均使用 `src/ui/motion.ts` 定义的时长与曲线 Token（`instant: 120ms`、`fast: 150ms`、`base: 210ms`、`slow: 280ms`，按压回弹 `cubic-bezier(0.22, 1, 0.36, 1)`），并全面遵循 `motion-reduce:` 与 `reduceMotion()`。

| 状态变化类别 | 界面场景 | NSH 实现工具与 Token | 减少动态效果（Reduced Motion） |
|---|---|---|---|
| 1. 控件悬停与按压 | 全局按钮、图标按钮、任务行、月报行、快捷工时胶囊 | `transition-all duration-150 ease-out`；按钮按压 `active:scale-[0.97]`，图标按钮 `active:scale-[0.95]`；列表行仅加深底色（`hover:bg-surface-hover active:bg-surface-active`）不缩放 | `motion-reduce:transition-none motion-reduce:active:scale-100`，瞬时切换底色 |
| 2. 图标与数值切换 | 分组折叠箭头、深浅色图标、「更多选项」箭头、今日累计工时数字、待核对徽标 | 图标与状态色 `transition-colors duration-150`；「更多选项」展开时切换上下箭头并触发 `createMotion` 淡入抬升 `4pt`（`150ms`） | 不位移，图标与数值直接就地更新 |
| 3. 选中态移动 | 顶部任务范围切换、侧栏当前导航项、月报每日柱状图选中态、外观主题卡片与语言列表单选态 | `Tabs` 原生滑动 `indicatorClass`（`duration-200 ease-in-out`）；`SegmentedControl`、`ChoiceCardGroup`、`ChoiceListGroup` 与侧栏选中边框/底色 `transition-colors duration-150` | 指示器与选中底色直接跳转，无过渡动画 |
| 4. 内容进入与离开 | 桌面端切换主页面、推入详情与返回；iOS 页面 Push / Pop、Tab 切换；新增工时记录与 Toast 通知 | 桌面端页面容器绑定 `createMotion`（平级切换淡入 `150ms`，进入/返回详情平移 `±8pt` 淡入 `210ms`）；**iOS 端移除自绘位移动画，改由原生 `NavStack`（`UINavigationController`）提供系统 Push / Pop 与交互式侧滑返回动画，`TabBar` 使用原生 Liquid Glass 切换**；`Toast` `startingClass` 上浮 `8pt` 淡入、`endingClass` 淡出 | 桌面 `createMotion` 自动落至终点无位移；iOS 遵循系统 Reduce Motion 转场；`Toast` 直接显隐 |
| 5. 浮层打开与收起 | 桌面端居中弹窗与级联菜单；iOS 端记录进展、新建任务、当日工时、搜索、选择器与导出预览 | 桌面 `Dialog` `animation="fade"`，`Select` / `DropdownMenu` / `DropdownSubmenu` 绑定 `popupStartingClass` / `popupEndingClass`（`150ms`）；**iOS 端表单与详情浮层使用原生 `Dialog` `presentation="pageSheet"` / `"formSheet"` 与系统 `grabber`、`detents`、`closeOnSwipe` 系统过渡；顶部工具栏菜单使用原生 UIKit `UIMenu`；快捷单项选择与危险确认使用原生 `AlertDialog`（`alert` / `actionSheet`）** | 缩放与位移归零，遵循系统 Reduce Motion，即时呈现并保留焦点恢复 |
| 6. 用户触发的布局变化 | 桌面端收起/展开侧栏与工时栏；双端折叠任务分组、展开记录进展「更多选项」、拖拽重排落位、灵感新增/置顶/归档/删除重排；iOS 原生开关切换 | 侧栏、分组切换、灵感列表变更与卡片落位前调用 `animateLayout()`（`LayoutAnimation.easeInEaseOut`，`base: 210ms`）；「更多选项」使用 `Collapsible` 原生 `reveal` 展开；iOS `Switch` 滑块使用 `transition-transform duration-150` + 轻触反馈 | `reduceMotion()` 为真时跳过 `LayoutAnimation` 与 `Collapsible` / 滑块过渡动画，布局直接到位 |
| 7. 拖拽、手势与触感反馈 | 桌面端三栏分割线与看板/列表拖拽；iOS 原生边缘滑动返回、Sheet 下滑关闭、关键操作 Haptics | 桌面端任务卡片使用 `dragValue` / `dragPreview` 1:1 跟随，三栏分割线使用 `ResizablePanelGroup`；**iOS 端使用原生 `NavPage` `popOnSwipe` 边缘返回与 `Dialog` `closeOnSwipe` 下滑关闭；在分段切换、快捷时长点击、开关切换触发 `Haptics.selection()`，任务完成触发 `Haptics.impact("light")`，保存/导出成功触发 `Haptics.notification("success")`，校验阻塞/失败触发 `Haptics.notification("error")`（普通列表点击不震动）** | 保持 1:1 手势跟随与触感反馈，关闭辅助位移动画与过渡 |
| 8. 加载与文件读写反馈 | 导入 `.xlsm` 模板校验、写入并校验导出 `.xlsm` 文件；GitLab 测试连接、拉取预览、手动刷新与附件按需下载 | 提交与刷新按钮在异步请求期间进入 `disabled` 防重入态并保留已有正文与滚动位置；附件下载显示进度/取消/重试状态，完成后通过 `ToastViewport` 与内联状态反馈 | 静态文案状态切换，无旋转闪烁 |
| 9. GitLab 预览、关联与错误恢复 | 编辑器内展开/收起 GitLab 链接导入预览卡片、保存关联/解绑后刷新详情来源区、网络/鉴权错误提示出现与恢复 | 预览展开与来源卡片插入/移除前调用 `animateLayout()`（`LayoutAnimation.easeInEaseOut`，`base: 210ms`）；预览卡片与内联错误恢复条使用 `transition-all duration-150 ease-out`，操作结果在 iOS 上配以 `notifyHaptic("success" / "error")` | `reduceMotion()` 为真时跳过 `LayoutAnimation` 与位移动画，内容就地显隐，保留焦点与滚动位置 |
| 10. 持续性实时动画 | 无（工时与任务工具需保持安静克制，不引入呼吸灯或常驻 Shader） | 无常驻帧动画，平时零额外 GPU 重绘 | 无 |
