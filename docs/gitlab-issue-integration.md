# Dayfold 接入私有 GitLab Issue

交给 Neon 实施 · macOS、iPhone、iPad · 只读接入

## 交付目标

用户在公司 Wi-Fi 下粘贴一条 GitLab Issue 链接，预览原文，选择新建任务或关联到已有任务。离开公司网络后，仍能在 Dayfold 看上次获取的内容、写自己的备注、登记工时。另一台设备通过 Dayfold 云同步拿到正文，无需同时连通 GitLab 和公网。

**保留 GitLab 的标题和原始 Markdown。** 按文档原顺序渲染列表、段落、链接和媒体。不识别公司 Bug 模板，不提取版本、期望日期等字段，不做 AI 摘要、翻译或改写。模板变化和空白模板都能正常显示。

| 范围 | 交付内容 |
| --- | --- |
| 必须先跑通 | 双端设置 Access Token、测试连接、粘贴链接、预览与关联、正文渲染、手动刷新、去重、本地离线、跨设备同步、跳回原页面 |
| 同次交付的媒体支持 | 图片预览、MP4 播放、按需下载与本机离线查看。不可下载时保留链接和明确原因 |
| 后续可独立增加 | 评论分页、分配给我的列表、按项目或标签筛选、项目映射、附件跨设备传输。以上均不影响按链接读取未指派的 Issue |
| 本次不做 | OAuth、向 GitLab 写数据、自动关闭任务、后台轮询、读取 Chrome 登录状态、抓取网页、自动切换 Wi-Fi |

建议默认每个 Dayfold 任务最多关联一条 Issue。同一工作区中，同一条 Issue 只能有一个有效关联。首次导入用原始标题预填本地标题，允许手动改名。已有任务仅增加关联。两种情况都保留独立的本地描述、项目、迭代、状态、标签、优先级和工时。

## 1. 先用离线样例固定接口契约

以下地址脱敏后保留了真实部署结构。实际主机从设置读取，测试和打包都不要写死公司域名。示例响应是合成数据，尚未在公司网络实测。

| 对象 | 示例 |
| --- | --- |
| 实例根地址 | `https://gitlab.example.com/gitlab` |
| 粘贴的链接 | `https://gitlab.example.com/gitlab/forms/buildpack/xbk_vue_romulus/-/issues/144` |
| 项目路径 | `forms/buildpack/xbk_vue_romulus` |
| 项目内编号 | `144`，取 URL 中的 IID，不用响应的全局 `id` |
| 认证 | 仅由客户端向配置好的实例发送请求头 `PRIVATE-TOKEN`。个人 Access Token 使用 `read_api`，账号须有权访问项目 |

以实例根地址加 `/api/v4` 为 API 前缀。以下为完整请求路径，不含域名。

```http
GET /gitlab/api/v4/user
GET /gitlab/api/v4/projects/forms%2Fbuildpack%2Fxbk_vue_romulus/issues/144
GET /gitlab/api/v4/projects/312/issues/144
```

第一条测试登录身份，第二条首次读取，第三条用响应中的数字 `project_id` 刷新。身份验证通过仍需单独确认项目读取权限。接口依据见 [GitLab 单条 Issue](https://docs.gitlab.com/api/issues/#retrieve-a-project-issue)、[REST 认证](https://docs.gitlab.com/api/rest/authentication/) 和 [Token 权限](https://docs.gitlab.com/security/tokens/access_token_scopes/)。

将下列数据放进测试夹具，另备一张小图和一个可播放的短 MP4。避免用真实工单、私有附件或个人 Token 做自动化测试。

```json
{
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
}
```

**验收**　断开公司网络，用模拟响应跑通身份、正文、附件三类请求。模拟身份成功而项目返回 404，界面应明确显示项目读取失败。不要把模拟成功写成真实内网联调通过。

## 2. 确定代码分工与验证基线

先记录 `git status --short`，保留工作区已有修改。在改动前跑第 9 节的基础检查，记录既有失败。项目是 NSH TSX 加 Rust 扩展，先读 `DESIGN.md`、`nsh.json`、`ext/dayfold-native/Cargo.toml` 和本地 `.nsh/types`。下表新增文件名是建议，既有路径可直接定位。

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 原生服务 | 新增 `ext/dayfold-native/src/gitlab/`，在 `lib.rs` 注册 | URL 校验、Keychain、HTTP、Markdown 解析、媒体落盘。对 TSX 只暴露限定操作 |
| 本地存储 | `ext/dayfold-native/src/{db,models,lib}.rs` | 迁移、读写、事务、关联去重、导出与合并 |
| 共享状态 | `src/store.ts`、建议新增 `src/gitlab.ts` | 配置状态、预览草稿、关联和刷新命令、错误映射、按任务加载 |
| 跨端视图 | 建议新增 `src/components/GitLabIssueContent.tsx` 和 `src/ui/MarkdownView.tsx` | 一套只读正文、来源、状态、缓存时间和附件行为 |
| 桌面 | `src/components/AppearanceModal.tsx`、`src/components/IssueComposerModal.tsx`、`src/pages/IssueDetailView.tsx` | 设置、导入、关联与详情 |
| iOS | `src/components/ios/` 中的 `IOSAppShell.tsx`、`IOSSettingsView.tsx`、`IOSIssueComposerSheet.tsx`、`IOSIssueDetailView.tsx` | 原生导航和表单，复用共享命令及正文 |
| 同步及测试 | `src/cloudSync.ts`、`App.tsx`、`App.test.tsx`、`ios.test.tsx`、`ios/DayfoldWidget/DayfoldWidget.swift` | 兼容同步、切网、测试和 Widget 回归 |

先在 macOS 和 iOS 各做一个最小验证。确认打包后的应用可存取测试 Keychain 项、阻止携带 Token 的重定向、播放沙盒文件、滚动显示长文。依赖要能编译到 Mac、iOS 模拟器和真机。异步导出返回 Promise，大文件、解析和阻塞 I/O 移到后台。不要手改生成类型。

## 3. 实现实例配置和只读客户端

1. 在两端设置里增加「GitLab」，包含实例地址、遮罩输入的 Access Token、测试连接、保存、更换凭证、断开连接。复用 `src/ui/Input.tsx` 的 `masked`。保存后只显示账号与已配置状态。测试失败不覆盖上一次可用配置。
2. 地址只接受 HTTPS，保留子路径和端口，移除末尾斜杠。拒绝内嵌用户名密码、查询、片段和歧义路径。更改实例后必须重新提供对应凭证，绝不能把原 Token 带到新地址。
3. Token 放在本机 [Apple Keychain](https://developer.apple.com/documentation/security/using-the-keychain-to-manage-user-secrets)，按应用、实例和账号隔离，关闭钥匙串同步。TSX 只在录入时短暂持有并及时清空。禁止写入普通 Storage、SQLite、同步包、日志、URL、Widget、错误正文和测试截图。断开后清除本机凭证并取消进行中的请求，保留已导入任务，另提供清理媒体缓存操作。
4. 解析链接时对比规范化的协议、主机、端口和实例路径边界。允许 URL 尾部的 `/`、查询参数、`#note_...`，请求时去掉查询和片段。要求非空项目路径与正整数 IID。逐段解码一次，拒绝穿越、编码分隔符和双重编码绕过，然后将整个项目路径编码成一个参数。不要让以 `/` 开头的路径重置 `/gitlab` 前缀。
5. 原生层仅向本机配置的实例构造固定 API 请求。禁用携带凭证的自动重定向，禁止把粘贴链接、云端字段或正文中的任意地址当作带凭证请求目标。检查响应状态、内容类型、项目和 IID。登录页 HTML 即使返回 200 也算失败。保留系统 TLS 校验。
6. 将请求按实例、项目、IID 合并，给读取设置超时。切换任务、关掉预览、解绑或换号后丢弃迟到响应。失败保留旧内容。测试连接和预览都不创建任务。

| 结果 | 双端行为 |
| --- | --- |
| 无网络、超时、DNS 失败 | 显示「暂时无法连接 GitLab，请检查公司 Wi-Fi」，已有缓存可继续看。首次读取保留输入供重试 |
| TLS 或证书失败 | 单独提示检查公司证书信任或网络配置，不关闭校验 |
| 401 / 403 | 分别提示检查 Token 和访问权限，提供进入设置的入口 |
| 404 | 提示「未找到 Issue 或没有查看权限」，检查实例子路径、编码和 IID，不能据此删除本地任务 |
| 429 / 5xx / 非预期响应 | 限流时尊重 `Retry-After`，其他错误允许手动重试。不得显示完整响应或凭证 |

**验收**　相似域名、不同端口、`/gitlab-other`、带用户信息的地址、异常跳转均不会收到 Token。完成首次保存、冷启动读取、更换、断开、再次连接测试。

## 4. 增加关联、离线存储与去重

1. 在 `db.rs` 现有 `schema_migrations` 后追加下一号事务迁移。查阅时最高为 6，合并前重新确认。新库与升级库都建表和索引，重复打开不改数据。
2. 建议增加独立的 `gitlab_issue_links` 表，避免 GitLab 刷新覆盖本地 `IssueRecord.description`，也避免每次刷新整个工作区都加载长正文。

| 数据 | 建议字段及约束 |
| --- | --- |
| 关联身份 | `id`、`issue_id`、`instance_base_url`、`project_id`、`iid`。有效行对本地任务和远端三元组分别建唯一索引 |
| 来源快照 | `project_path`、`web_url`、`remote_title`、`description_md`、`remote_state`、`remote_updated_at`。可选标签与负责人，正文允许 null，保存未经修改的字符串 |
| 同步信息 | `fetched_at`、`created_at`、`updated_at`、`sync_version`、`deleted_at`。区分远端修改时间和本次成功检查时间 |
| 仅本机 | 另存媒体缓存索引，包含资源标识、文件名、MIME、大小、最后访问时间。文件路径、下载进度、连接状态不进入同步包 |

3. 提供预览、读取关联、建立关联、刷新、解绑命令。复用 `IssueComposerPrefill` 和 `saveIssueCommand` 的保存流程，保留已有灵感转任务逻辑。将创建任务和写关联放入同一 SQLite 事务，失败全部回滚。网络请求在事务外完成。
4. 重复粘贴先匹配已知链接，再按响应的实例、数字项目 ID 和 IID 检查。已关联时提供「打开已有任务」，同一项目改名后仍用数字 ID 刷新。新建时取消不得留下空任务。已有任务换绑需要用户明确操作。
5. 手动刷新只替换来源快照，保留本地字段和工时。GitLab 显示 Closed 时仅更新远端标记。解绑、删除任务、清空工作区都要同步软删除关联并清理不再引用的媒体。解绑和清缓存互不替代。

**验收**　同一链接连续提交两次只生成一条任务。刷新后本地改名和备注不变。退出重启、删除、解绑和再次导入都能得到预期结果。

## 5. 直接渲染 Markdown，单独处理附件

1. **正文。** 共享解析器把 Markdown 转成段落、标题、行内样式、列表、只读任务框、引用、表格、代码块、链接、图片和媒体节点。建议在 Rust 中选用支持常见 GFM 扩展的解析库，用 NSH 原生组件显示。只解析 Markdown 语法，保留原有中英繁简文本、行序和链接。模板字段没有专用代码。
2. **呈现。** 标题和正文可选择复制，空正文显示「暂无描述」。提供「查看原文」和「在 GitLab 打开」。不支持的 GitLab 扩展保留可读原文，不能静默丢段落。禁用脚本、原始 HTML 执行和危险协议。不要把整张 GitLab 网页塞进 WebView。长表格与代码块各自横向滚动，页面保持单一纵向滚动。
3. **链接。** 普通相对路径以原 Issue URL 解析。对 GitLab 特有的 `/uploads/<secret>/<filename>` 按所属项目处理，也识别带实例前缀的项目上传路径和 `/-/project/<id>/uploads/...`。验证项目归属并保留 `/gitlab`。外站链接只在用户点击后由系统打开，不自动加载外部资源或发送 Token。
4. **私有附件。** 支持的实例优先请求 `GET /gitlab/api/v4/projects/312/uploads/<secret>/<filename>`，逐段编码。该接口从 GitLab 17.4 开始提供，实际实例版本和访问权限未知。旧版本、权限不足或跳转到其他站点时，保留原站链接并提示原因。不要假设网页地址接受 API Token。详见 [GitLab 上传文件下载接口](https://docs.gitlab.com/api/project_markdown_uploads/#download-an-uploaded-file-by-secret-and-filename)。
5. **缓存与播放。** 详情显示时加载可信项目内的小图，视频点击下载后用 NSH `Video` 播放，支持显式「保存离线附件」、进度、取消和重试。流式写入临时文件，校验类型和大小再原子替换。按实例、项目、资源路径生成本地键，不直接使用远程文件名作为磁盘路径。媒体按需读取，不将视频转为 Base64 传给 TSX。
6. **空间管理。** 普通缓存放应用缓存目录，设置大小上限并按最近使用时间淘汰。用户明确保存的离线文件放应用私有持久目录，排除可重建媒体的系统备份，提供清理入口。磁盘不足、文件丢失、下载中断时不能损坏正文。缺少附件的设备显示「连接公司 Wi-Fi 后下载」。断网时仍显示已下载媒体。

**验收**　用第 1 节样例、完全不同的自由格式 Markdown、空正文、超长标题、嵌套列表、表格、外部链接和恶意 HTML 测试。比较 API 解码后的字符串与存储、导出、另一设备读取的字符串，要求内容一致。图片和 MP4 在两端在线、离线各测一次。

## 6. 接入 macOS 和 iOS 界面

先在 `DESIGN.md` 补充预览展开、保存、刷新和错误恢复的动效清单。复用 `src/ui/`、`src/ui/ios/` 和 `theme.json`，在 `src/i18n.ts` 补齐简中、繁中、英文界面文案。加载期间保留已有正文和滚动位置。

| 操作 | macOS | iPhone 与 iPad |
| --- | --- | --- |
| 配置 | 设置弹窗的 GitLab 分区 | 在 `IOSAppShell` 扩展 `settingsSub` 路由和对应类型，`IOSSettingsView` 增加 GitLab 行和设置子页。覆盖紧凑与宽屏导航 |
| 新建 | 编辑器内增加「从 GitLab 导入」，粘贴后按回车预览，确认后才保存 | 在 `IOSIssueComposerSheet` 内切换到链接输入及预览步骤。iPhone 沿用 pageSheet，iPad 沿用 formSheet，键盘弹出后仍可操作 |
| 已有任务 | 详情更多菜单提供「关联 GitLab Issue」 | 详情工具栏菜单提供相同操作，使用原生导航或 Sheet，返回时保留草稿 |
| 阅读 | 详情内显示项目路径、编号、远端状态、完整原始标题、正文和最后获取时间 | `IOSIssueDetailView` 共用正文，标题允许换行，图片适配宽度，播放时支持系统控件。窄屏不挤压正文 |
| 更新与解绑 | 刷新、复制链接、在 GitLab 打开、解绑 | 工具栏或更多菜单提供同等操作。解绑提示只移除来源，不删除任务和工时 |

- 已关联时本地备注和 GitLab 原文分别显示，避免重复展示同一段内容。未关联的任务保持原有编辑、记录进展和导出路径。
- 未配置本机 Token 也能阅读云端已有快照，刷新时才提示配置。区分「GitLab 上次获取」和「Dayfold 云同步」两个时间。网络错误在对应区域显示，不能挡住本地操作。
- macOS 验证 Tab 顺序、回车、Esc、焦点恢复和窗口缩放。iOS 验证至少 44 pt 的触控目标、动态字体、VoiceOver、键盘避让、侧滑返回、下滑取消、横竖屏及 iPad 分屏。双端验证深浅色、减少动态效果，图标按钮和媒体有可读名称。
- iOS 进入后台时允许暂停下载，恢复前台后校验临时文件并提供重试。应用不依赖获取 SSID 或常驻后台。用真机判断目标是否触发本地网络权限，只有实际需要时添加用途说明并测试拒绝后的指引。公司 Wi-Fi 本身不能证明一定会触发此权限。参见 [Apple 本地网络隐私说明](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)。

## 7. 同步正文，保持两种网络独立

预期流程为「公司 Wi-Fi 拉取 GitLab → SQLite 提交成功 → 公网可用时同步工作区 → iOS 拉取并阅读」。不要把 GitLab 读取成功绑定到云端写入成功。云端同步也不能自动触发带 Token 的 GitLab 请求。

1. 在 Rust 的 `SyncPayload` 增加带 `#[serde(default)]` 的 `gitlab_issue_links`，JSON 字段为 `gitlabIssueLinks`。按白名单导出关联和正文快照，不导出本机配置、凭证、请求头、临时下载地址、附件二进制或本地文件路径。正文原有的附件引用照原样保留。
2. 扩展 `export_sync_payload_json`、`merge_sync_payload_json` 和合并计数，先处理任务再合并关联。关联变动沿用独立的 `updated_at`、`sync_version` 和删除标记。相同关联的来源内容以较新的 `remote_updated_at` 为准，旧请求不能覆盖新快照。删除标记不能被迟到刷新复活。
3. 两端离线各自导入同一 Issue 时，合并前处理唯一键冲突。建议用稳定顺序选出唯一有效关联，给另一条关联写删除标记并提示用户。两个本地任务、备注和工时全部保留，不能因冲突丢掉整次同步。用两台设备交换合并顺序验证结果一致。
4. **处理旧客户端。** 当前代码仅接受 `schemaVersion: 1`，拉取合并后会整包覆盖写回。新客户端能读取旧包，旧客户端回写却可能丢弃新增字段。建议新客户端读 v1/v2，首次写入关联时升级为 v2，此后即使全部解绑也保留 v2。旧版应因不支持 v2 而中止写回。上线前先更新同一工作区内的 Mac 和 iOS，备份 v1。验证旧端已有的在途写入，若要求并行写入安全，在服务端按 revision 条件写入并拒绝版本回退，冲突时重新拉取合并。单纯增加 revision 数字不能解决覆盖。
5. `src/store.ts` 只在本地提交成功后刷新状态并安排云同步。云端暂时不可达时保留本地数据和待同步状态，复用 `App.tsx` 的唤醒及手动同步入口重试。检查同步进行中发生的新编辑有没有被遗漏。相同内容重复获取不应导致循环推送。
6. **核实工作区权限。** 用户允许同步 Issue 内容。仓库 `docs/supabase-sync-schema.sql` 示例使用 `using (true)` 与 `with check (true)`，不能据此确认线上已按用户隔离。上线前用独立测试工作区验证未授权账号不能读写；若线上也采用宽松示例，按实际身份和成员关系限制访问，勿把服务端密钥放入客户端。参考 [Supabase 行级安全](https://supabase.com/docs/guides/database/postgres/row-level-security)。
7. Widget 现有实现直接读取整包。验证旧包和含长正文的新包均可解码，任务、工时和跳转不受影响。Widget 不访问 GitLab、不取 Token、不额外展示原文。若上一步调整访问策略，同步验证 Widget 的授权读取。

**验收**　Mac 在公司网络导入时即使云同步失败也能重启阅读。切回公网同步，未配 Token 的 iPhone 可查看相同正文；iPhone 改本地备注后同步回 Mac 不影响原文。再从 iOS 导入一条验证反向流程。附件文件按设备缓存，另一端只凭云同步能看到引用，不能假定已下载。

## 8. 自动化验收矩阵

| 编号 | 测试位置 | 必须验证的结果 |
| --- | --- | --- |
| A | Rust URL 与请求测试 | 子路径、多级组、中文和空格编码、尾斜杠、查询及锚点、错误主机、非法 IID、重定向。请求头只到配置的 API |
| B | Rust 数据库测试 | 新库、已有库升级、迁移重入、取消、重复导入、事务失败回滚、改名、删除、清空、重启、软删除不复活 |
| C | Rust 同步测试 | v1 → v2、旧端拒写、同一 Issue 双端离线导入、较旧响应晚到、云端失败再恢复。用哨兵 Token 断言 JSON 和错误中没有凭证 |
| D | `App.test.tsx` | 设置、预览、新建、关联已有任务、重复打开、刷新、解绑、离线、正常工时录入和导出。灵感转任务不回归 |
| E | `ios.test.tsx` | iPhone 紧凑布局、iPad 宽屏、设置往返、键盘、取消、切换任务、无 Token 读快照。与桌面使用同一夹具 |
| F | 模拟网络与媒体测试 | 401、403、404、429、5xx、HTML 登录页、TLS、断流、文件超限、磁盘不足、跨域链接、旧版附件接口不可用。任何单个附件失败不阻塞正文 |
| G | 原生运行与真机 | Keychain 冷启动、图片、MP4、前后台、不同网络、VoiceOver、深浅色、Widget。无头 UI 测试不能替代这些结果 |

## 9. 执行检查与内网联调

在仓库根目录执行。测试应用使用临时数据库、假 Token、注入的传输层和独立测试工作区。确认测试模式屏蔽真实云同步及 Keychain 写入后再运行。

```sh
nsh check
nsh build
DAYFOLD_EPHEMERAL_TEST=1 nsh test
```

macOS 与 iOS 平台验证分别执行以下命令。需要本机 Xcode、目标模拟器和对应 Rust target。真机打包另需签名材料。

```sh
DAYFOLD_EPHEMERAL_TEST=1 nsh test --target macos App.test.tsx
./scripts/build-ios-widget.sh
DAYFOLD_EPHEMERAL_TEST=1 nsh test --target ios ios.test.tsx
./scripts/deploy-ios.sh --build-only
```

**切网实测必须用能独立运行的安装包。** iPhone 不能依赖 Mac 热更新服务持续在线。先准备好 Mac 应用和 iOS 包，安装后再切换 Wi-Fi。测试人员只在自己的设备上输入 Token。

| 顺序 | 操作 | 通过标准 |
| --- | --- | --- |
| 1 | 公网下完成模拟测试、构建和安装，确认两端版本及测试工作区一致 | 无需 GitLab 或 GPT 在线也能启动两端应用 |
| 2 | Mac 连公司 Wi-Fi，以带 `/gitlab` 的地址配置 Token，粘贴真实 #144 | 比对 Chrome 已打开页面，核实原始标题、列表、链接、图片和视频。未指派也可导入 |
| 3 | 保存附件，退出并离开公司网络，重新打开任务，主动刷新 | 仍可阅读上次正文、查看已保存媒体并记录工时，刷新失败不清空内容 |
| 4 | Mac 恢复公网并同步，iPhone 在公网拉取 | 未配置 GitLab 也能看到正文与来源，缺失附件给出下载提示。检查 Widget |
| 5 | iPhone 连公司 Wi-Fi，配置自己的 Token，刷新并下载附件，再开飞行模式重启应用 | Keychain 可用、正文及已下载媒体可离线访问，返回与滚动正常 |
| 6 | iPhone 回公网，同步本地编辑到 Mac，再测试解绑 | 本地编辑保留，关联按预期消失，GitLab 原始 Issue 不受影响 |

若测试失败，只反馈平台、应用版本、操作步骤、脱敏路径、HTTP 状态、响应类型和错误分类。不要回传 Token、Cookie、完整请求头或真实附件。若网页可看但项目路径 API 返回 404，用已知数字项目 ID 对照测试，核对反向代理是否提前解码 `%2F`。若正文成功而媒体失败，单独记录实例版本、附件路由及权限结果。

## 10. 交付与回退

- 按「客户端与夹具 → 数据库与同步 → 共享渲染和媒体 → 双端交互 → 真机联调」拆分可审查的提交，每步附对应测试。不要夹带工作区原有改动。
- 交付清单包括改动文件、迁移说明、命令结果、脱敏的双端截图、内网验证表和剩余限制。区分「模拟通过」「真机通过」「公司内网待验证」。有一端尚未验证时单独列出。
- 回退时先关闭新增 GitLab 请求，保留关联数据和本地工时。若已写 v2，优先使用能读 v2 的兼容构建禁用入口。不要用旧客户端强制覆盖云端，也不要直接恢复旧快照而丢弃上线后新增的任务与工时。
