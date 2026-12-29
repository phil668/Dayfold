# Dayfold

基于 **NSH（TSX + Rust `dayfold-native`）** 构建的本地优先（Local-first）任务追踪与公司 `.xlsm` 工时表闭环应用。

- **日常任务协作体验（Linear 风格）**：支持 `Project`（项目）、`Cycle`（双周迭代）、`Issue`（任务）列表与三列看板视图、优先级筛选、`⌘K` 全局命令面板与快捷键操作（`C` 新建任务、`L` 记录进展、`T` 打开工时表、`⌘↵` 提交表单）。
- **一次记录进展与实际工时**：右侧「今日工时」栏按项目配色实时汇总当日投入；记录进展弹窗默认仅需填写工作内容与耗时，任务归属、日期、最近工作类型、系统与资源分配编号自动带出，按需展开「更多选项」修改。
- **整数分钟存储 + 动态 0.5–4h 拆行**：`work_logs` 统一按整数分钟落盘至 SQLite（如 `5.5h = 330 分钟`），任务动态保留完整记录，月末预览与导出 Excel 时自动拆分为符合公司规范的 `4h + 1.5h` 多行。
- **无损导入与回填 PM `.xlsm` 模板**：
  - 支持随时导入组长更新后的 `.xlsm` 模板，自动分离显示 **我的可用资源（`資源分配`）** 与 **PM 项目目录（`參數設置`）**，对过期资源或空系统下拉清单给出明确提示。
  - 导出时基于模板原文件生成副本，用 `raw_copy_file` 原样保留除目标月表外的全部 ZIP 条目（包括 `xl/vbaProject.bin` VBA 宏、样式、共享字符串、批注与绘图），仅在目标月表第 `21` 行起的空白解锁输入格（`H/I/R/S/T/U/V`）写入数据，并在落盘前完成字节级与 XML 回读完整性校验。

## 本地数据目录

默认存储在 `~/Library/Application Support/Dayfold/`：

```text
~/Library/Application Support/Dayfold/
├── dayfold.sqlite    # 本地 SQLite 数据库（WAL 模式、UUID 主键、软删除、sync_version）
├── backups/          # 每日首次启动自动快照备份（保留最近 14 天）
├── templates/        # 已导入的 PM .xlsm 原始模板副本
└── exports/          # 已导出的月度 Timesheet_<员工编号>_<YYYYMM>.xlsm
```

## 常用命令

```sh
# 类型检查（Cargo check + TypeScript 检查）
nsh check

# 构建字节码包与检查未文档化导出/未知样式类
nsh build

# 运行全量测试（Rust 单元测试 + XLSM 往返校验 + 无头端到端 UI 测试）
DAYFOLD_EPHEMERAL_TEST=1 nsh test

# 启动 macOS 原生应用（支持 TSX 热更新）
nsh run

# 打包 macOS .app 应用包（输出至 .nsh/out/）
nsh package --target macos --sign -
```
