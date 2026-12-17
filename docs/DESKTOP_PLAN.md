# 桌面端设计与实施计划

状态：已实施（2026-12-17），三端 GitHub Actions CI 已通过（run 49983867288）

范围：macOS、Windows、Linux 桌面端。功能以移动端为基线，不做同步，导入导出沿用移动端备份格式。

## 1. 决策摘要

- 桌面壳使用 **Electron**，渲染层复用现有 **Expo Web 目标（React Native Web）**。
- 共享业务核心、SQLite schema 与迁移、repository、备份协议、状态与 hooks、设计 token；**移动端页面布局、底部 Tab、bottom sheet、safe area 不复用**。
- 桌面端有独立的信息架构与交互：侧栏导航、分栏布局、菜单栏、快捷键、右键菜单、鼠标 hover/focus、标准文件对话框。
- 主进程负责 SQLite、文件系统、钥匙串、通知、更新等平台能力；渲染进程不开启 Node 权限，只通过受限的 preload 桥通信。
- Rust 只承担已有音频解锁内核，通过原生绑定供主进程调用，不把整个桌面平台层改写为 Rust。
- 不改变数据库 schema、备份 schema（当前 `BACKUP_SCHEMA_VERSION = 17`），两端可互读备份。不做账号、云同步或跨设备合并。

## 2. 范围

### 在范围内

- 与移动端一致的功能范围：空间、日历、人物、我的、AI、音乐、书架、账本、密码本、备份与设置。
- 三端安装包、自动更新、系统菜单、窗口与托盘行为。
- 备份 ZIP 的双向导入导出：手机导出 → 桌面导入，桌面导出 → 手机导入。
- 桌面专属交互适配：键盘、指针、窗口尺寸、信息密度、右键和上下文操作。

### 不在范围内

- 云同步、账号、多设备自动合并。
- 移动端专属能力：APK 安装、Play 应用内更新、Android 常驻通知、截屏保护。
- iOS / Android 页面本身的重新设计；移动端 UI 保持现状。
- 商店上架流程（macOS App Store、Microsoft Store）本期不做。

## 3. 技术栈

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 桌面壳 | Electron（初始 45.8.0） | 三端统一 Chromium，主进程使用 Node/TS；E2E 可用 Playwright |
| 渲染层 | Expo SDK 57 / React 19 / Expo Router / react-native-web 0.21 | 从现有应用增加 Web 目标，复用页面业务逻辑与状态 |
| 语言 | TypeScript 6；Rust 仅音频内核 | 平台层不新增 Rust 代码 |
| 数据库 | SQLite；主进程使用 `node:sqlite` | 复用现有 schema、migration、SQL 与 repository 约定 |
| 进程通信 | preload `contextBridge` + typed IPC | 接口类型放在 `packages/types` |
| 原生桥 | `napi-rs` 或等价原生绑定 | 只封装现有音乐解锁 crate |
| 打包 | electron-builder | dmg/zip、NSIS、AppImage/deb |
| 更新 | electron-updater | 需要 macOS 公证与 Windows 代码签名 |
| 测试 | Vitest、Playwright Electron E2E、Cargo test、三端 CI smoke | 备份 fixture 互导作为跨端验收 |

## 4. 架构

```text
apps/desktop/                        Electron
  src/main/        Node/TS 主进程：SQLite · 文件 · 钥匙串 · 通知 · 菜单 · 更新
  src/preload/     contextBridge：window.stillAliveDesktop
  dist/            主进程与 preload 编译产物

apps/mobile/
  app/             现有 Expo Router 页面（新增桌面布局变体）
  src/features/... 现有页面业务逻辑与桌面专属页面组合
  src/infrastructure/platform/desktop/  web-only 模块实现（expo-sqlite / expo-file-system 的 Electron 适配）
  dist/web/        expo export 出的静态渲染层，由 Electron 以 app:// 加载

packages/types/    DesktopBridge 接口类型 + 现有共享类型
packages/tokens/   共享设计 token
```

### 4.1 不立即搬家

业务逻辑与 AppState 目前在 `apps/mobile/src`，桌面渲染层直接使用同一份代码。**不做一次性的大规模抽包重构**：在模块边界增加 web-only shim（Metro 仅在 `platform === 'web'` 时解析），先让业务代码跑起来；等桌面端稳定后，再按真实复用需求决定是否迁移到 `packages/`。

### 4.2 进程边界与桥

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；渲染层只能看到 preload 暴露的方法。
- IPC 通道只接受来自 `app://stillalive`（或开发服务器）的 sender，校验后执行。
- SQLite 归主进程独占。渲染层的 `expo-sqlite` shim 实现 `SQLiteProvider`、`useSQLiteContext` 与当前代码实际使用的五种调用：`runAsync` / `getFirstAsync` / `getAllAsync` / `execAsync` / `withTransactionAsync`。
- 数据库文件位于 `app.getPath('userData')/data/still-alive.db`；迁移继续由 `migrateDatabase` 执行。
- 文件操作通过主进程 FileService 完成，根目录为 `userData/data` 与 `userData/cache`。渲染层 shim 实现现有代码使用的 File / Directory / Paths / FileMode 与 legacy API 子集。
- 媒体在界面中的展示不使用裸 `file://`：由主进程注册受控的自定义协议（仅暴露允许的应用数据目录），文档与渲染器共享路径转换规则。
- 对话框、拖放导入、打开导出目录、剪贴板等由主进程能力转发，不引入绕过渲染层权限的 Node API。

### 4.3 桌面呈现层

- 桌面壳由 `DesktopShell` 提供：左侧固定导航（空间 / 日历 / 人物 / 我的 / AI）、顶部上下文栏和主工作区；底部不放移动端 Tab。
- 页面按桌面重排，不把手机页面拉宽：列表 + 详情分栏、编辑器 + 元数据侧栏、日历 + 时间线、阅读器三栏、账本表格、人物列表/关系图大画布。
- 通用桌面组件集中建设：`DesktopShell`、`Sidebar`、`SplitPane`、`Dialog`、`DataTable`、`CommandMenu`、`ContextMenu`。不复制一套与移动端同形的组件。
- 交互：hover / focus-visible / 右键菜单 / 键盘选择与快捷键（新建、搜索、保存等）/ 拖放 / 原生菜单 / 标准文件对话框 / 窗口最小尺寸与尺寸记忆。
- 移动端专属样式不进入桌面：safe area、44px 触控底线、bottom sheet、手势返回。

## 5. 桌面信息架构

一级导航：**空间**（今日与时间线）、**日历**、**人物**、**我的**、**AI**。

- 空间：左侧导航 + 顶部「新建记录」；时间线可用日历侧栏 + 列表双栏，右侧可打开详情检查器。
- 编辑器：中央编辑区 + 右侧元数据/关联侧栏；顶部工具栏承载保存、关联人物、图片等操作；支持键盘快捷键与拖放图片。
- 日历：月历与选中日期的时间线并排。
- 人物：列表 + 人物详情分栏；关系图在宽窗口中显示，支持缩放与键盘操作；相册网格使用更大缩略图与悬停操作。
- 账本：表格 + 筛选栏；键盘可完成新增、编辑与切换。
- 书架 / 阅读：书架网格 + 阅读器三栏（目录、正文、笔记/摘抄）；键盘翻页与跳转。
- 音乐：曲库列表/封面网格 + 常驻底部播放器 + 完整播放页；播放队列为独立表格或侧栏。
- 我的：设置类页面左侧分类 + 右侧表单；备份使用标准文件对话框展示进度与结果。
- AI：会话列表侧栏 + 对话区；AI 入口不再使用移动端的悬浮球，改为导航固定入口。
- 通用弹层：移动端 BottomSheet 改为 Dialog、Popover、右侧 Drawer 或上下文菜单。

## 6. 移动能力到桌面能力的映射

| 移动端能力 | 桌面端实现 |
| --- | --- |
| `expo-sqlite` | 主进程 `node:sqlite`，经桥暴露；schema 与迁移不变 |
| `expo-file-system`（新 API 与 legacy 子集） | 主进程 FileService，经桥；应用数据根目录与下载目录 |
| `expo-secure-store` / Android Keystore | 系统钥匙串（Electron `safeStorage` 或等价封装） |
| `expo-notifications` / 生日与记忆提醒 | Electron 系统通知 + 主进程进程内调度；托盘与登录启动可选，应用运行即可提醒 |
| 图片/文件选择、分享、剪贴板 | Electron dialog / shell / clipboard |
| `expo-audio` / `expo-video` | Chromium HTML 媒体；逐格式验证，必要时用 Rust 音频后端补齐 |
| PDF 阅读 | pdf.js（替换 `react-native-pdf`） |
| EPUB 阅读 | epub.js（替换 `@epubjs-react-native/core`） |
| 书籍封面缩略图 | pdf.js 渲染 / 主进程生成 |
| 系统字体 | 主进程枚举并暴露字体列表 |
| 定位 | 系统定位能力；不可用时保留手动编辑入口 |
| 自动更新 | electron-updater |
| 音乐容器解锁 | 复用 Rust crate（`napi-rs` 绑定） |
| APK 安装、Play 内更新、Android 常驻通知、截屏保护 | 桌面不提供 |

## 7. 数据与备份

- 数据目录：`app.getPath('userData')` 下的 `data/` 与 `cache/`；各平台由 Electron 给出正确的用户数据位置。
- 数据库文件名保持 `still-alive.db`；不新增表、不改变字段。桌面端首次启动走同一套 migration。
- 备份格式保持第 17 版：`manifest.json`、`data.json`、`markdown/`、媒体与 `vault.enc`，校验和与合并/覆盖语义复用现有实现。
- 桌面端与手机端各自拥有一份本地数据，不自动同步；迁移只通过用户主动导入/导出备份完成。
- 备份读写的文件 IO 替换为桌面 FileService，序列化、校验与合并逻辑不变；新增共享 fixture 测试验证双向互导。

## 8. 安全与隐私

- 渲染进程不授予 Node 权限；preload 只暴露白名单方法。
- `app://` 静态资源加载与自定义媒体协议只映射允许的目录，拒绝路径穿越。
- 用户选择的文件经系统对话框授权后访问；不扫描无关目录。
- 不引入遥测。网络请求只来自用户配置的 AI 端点（与移动端一致）。
- 主进程数据库中保存的敏感内容与移动端保持相同边界；钥匙串只存移动端已存于 secure store 的密钥。

## 9. 交付阶段

1. **文档与骨架**：本文件、OpenSpec change、`apps/desktop` Electron 主进程/preload、渲染层静态应用加载。
2. **平台桥**：SQLite 与文件系统 shim、web 目标可启动、迁移成功、Electron 窗口可显示现有数据的只读骨架。
3. **桌面壳与核心闭环**：侧栏、菜单、快捷键、空间/日历/编辑器/人物。
4. **数据互操作**：桌面备份导出/导入、与手机 fixture 双向验证。
5. **完整功能**：音乐、书架/阅读器、媒体、AI、账本、密码本、通知与设置。
6. **三端发布**：打包、签名、自动更新、三端 CI smoke 与发布说明。

## 10. 风险与验证节点

- **React Native Web 兼容性**：只验证渲染、路由与关键页面（编辑器、时间线、阅读器、音乐播放器）后再扩大改造；必要时在仅 web 文件中使用 DOM 组件，不整体换 UI 框架。
- **本地媒体 URL**：Chromium 页面不能直接加载 `file://`；使用受控协议验证图片、音频、PDF/EPUB。
- **同步 IPC 文件 API**：现有 File API 多为同步；先通过 `sendSync` 提供小数据量调用，大文件走异步/分块，避免长时阻塞渲染线程。
- **编解码差异**：Chromium 的音频/视频格式支持需逐项验证，缺口由 Rust 侧补齐。
- **三端只能本机验证 macOS**：Windows/Linux 的构建与 smoke 依赖 CI runner 或虚拟机，必须建立矩阵。
- **包体积与更新**：Electron 安装包更大；以功能与一致性优先，体积问题后续用差异更新缓解。

## 11. 验收基线

- `pnpm typecheck`、`pnpm test`、桌面 Web 导出与 Electron 主进程类型检查通过。
- 桌面窗口可启动并加载真实 `still-alive.db`，移动端 schema 迁移可在桌面执行。
- 同一份备份文件在手机与桌面之间双向导入导出，记录、人物、媒体和 manifest 校验均通过。
- 桌面导航不使用底部 Tab / bottom sheet / safe area；键盘、菜单、窗口缩放和右键可用。

## 12. 更新源、签名与桌面更新流程

- 桌面更新使用 `electron-updater`，帮助菜单提供「检查更新…」。安装包必须处于打包状态才会下载并重启安装。
- 更新源由启动环境变量 `STILL_ALIVE_DESKTOP_UPDATE_URL` 指向静态目录，目录中放置 electron-builder 生成的 `latest-mac.yml`、`latest.yml` 或 `latest-linux.yml` 以及对应的 zip/dmg、exe、AppImage 安装包。
- `updater.ts` 的 `probeUpdateFeed()` 可在无 Electron 环境读取本地更新源，单测用本地 HTTP 服务验证版本比较与 `update-available` 分支。完整自动更新还需要公开 HTTPS 更新源。
- macOS 自动更新要求 Developer ID Application 签名并通过 Apple 公证（hardened runtime、`notarize` 凭据）；Windows 要求给 NSIS 安装包与卸载程序做 Authenticode 签名。Linux AppImage/deb 不依赖系统签名，但发布方仍应提供 SHA-256 校验值。
- 本机打包配置 `identity: null` 只用于未签名验收构建，不能用于自动更新发布。


## 13. 实施状态（2026-12-17）

- 已完成主进程、安全 preload、SQLite 与文件服务、受控协议、桌面壳、功能页与全部本地 E2E 方案（备份/恢复、密码本、阅读器、音乐与 Rust 解锁、AI、账本、通知、设置、字体与剪贴板）。
- `pnpm typecheck`、`pnpm test` 与 9 个 Electron E2E 脚本在 macOS 上通过；`pnpm desktop:package:current` 打出并启动了 arm64 的 dmg/zip 包。
- Electron 构建矩阵在 `.github/workflows/desktop-ci.yml`：macOS、Windows、Ubuntu 各跑类型检查、单测、导出、主进程构建、原生解锁模块构建、启动/媒体/阅读器 smoke 与当前架构打包。
- 本机已配置并验证 electron-updater 的更新源探测流程；真实自动更新发布仍需要 macOS Developer ID 公证签名和 Windows Authenticode 签名，以及公开 HTTPS 更新源。
