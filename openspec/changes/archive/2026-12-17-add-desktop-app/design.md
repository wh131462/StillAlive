# Design

## Context

当前应用是 Expo SDK 57 / React Native 0.86 + Expo Router 的移动端应用，约有 47 个路由文件、16 个功能域（约 4 万行 TS/TSX），数据在本地 SQLite，媒体在应用沙盒，备份为 v17 ZIP。唯一 Rust 代码是 `stillalive-music-unlocker` 音频解码模块（约 3,300 行，通过 Android JNI / iOS pod 链接）。

目标平台为 macOS、Windows、Linux，范围是完整功能、无同步、同格式导入导出。桌面端的信息架构与交互需要重新设计，不能复用移动端布局；因此本设计把「共享业务」和「共享界面布局」分开：共享类型、数据、状态与 hooks，桌面端单独做导航壳和页面组合。具体行为契约见 specs。

## Goals / Non-Goals

**Goals:**

- 三端有统一、可测试、可更新的 Electron 外壳。
- 现有业务状态、repository、SQLite schema/迁移、备份读写与校验直接复用，不产生第二套数据模型。
- 桌面渲染进程没有任何直接主机权限；所有原生能力经类型化桥访问。
- 桌面端形成独立的侧栏、分栏、菜单、快捷键与弹窗交互，不复用移动端布局。
- 在同一份备份格式下实现手机 ↔ 桌面的双向导入导出，验证后才扩大功能。

**Non-Goals:**

- 不在本期把 `apps/mobile/src` 大搬迁到若干个 packages。
- 不为桌面重写一套新的 SQLite schema 或备份序列化器。
- 不支持同步、账号、云服务、多设备自动合并。
- 不提供 APK 安装、Play 内更新、Android 常驻通知、截屏保护。
- 不承诺桌面版外观保持移动端，不复用底部 Tab / bottom sheet / safe-area。

## Decisions

### 1. Electron 而非 Tauri

选择 **Electron**。三端都自带同一个 Chromium，React Native Web 的渲染与交互验收只有一个引擎；主进程直接是 TypeScript/Node，SQLite、文件、剪贴板、菜单、更新与 E2E（Playwright）都成熟。Tauri 的 macOS WKWebView、Windows WebView2、Linux WebKitGTK 是三套渲染引擎，且平台层要写 Rust；当前 Rust 基底仅一个音频模块，不能抵消三端 WebView 与 Rust 平台层的成本。

保留现有 Rust 解码器，通过 `napi-rs` 绑定进 Electron 主进程（需要时也可以作为独立 sidecar）。不把 SQLite、文件服务等重写为 Rust。

### 2. 渲染层复用 Expo Web，不复制移动页面

为 `apps/mobile` 增加 Web 目标（`react-native-web` 与 `react-dom` 已在依赖中），使用 `expo export --platform web`，产物由 Electron 通过受控 `app://` 协议加载。移动端现有 `app/` 路由继续是入口；桌面布局使用 Metro 平台解析的 `*.web.tsx` 变体与桌面组件。`window.stillAliveDesktop` 存在时才启用桌面壳，仅靠 `Platform.OS === 'web'` 不能区分桌面与普通 Web。

Expo 57 的 Web 导出会把 React Native 的 `InitializeCore` 作为 prelude 注入，而它要求原生 bridge，在 Electron 中会抛 `__fbBatchedBridgeConfig is not set`。Metro 配置在 `STILL_ALIVE_DESKTOP_WEB=1` 的桌面 Web 构建中过滤该 prelude，移动端构建不受影响；`apps/mobile/scripts/export-web.mjs` 统一设置这个变量。

共享层级：

- 共享：`packages/types`、`packages/tokens`、`src/application/*` 的状态/hooks、`sqlite-repository.ts`/`sqlite-schema.ts`、备份序列化与校验、AI 适配、各 feature 的领域逻辑。
- 桌面专属：导航外壳、窗口级路由布局、页面组合、弹层、菜单、快捷键、交互密度。
- 移动专属保留：底部 Tab、bottom sheet、safe area、触屏手势。

候选方案「新写一套 DOM React 桌面 UI」被否决：在 47 个路由、16 个功能域上重写并永久维护两套 UI 的成本更高，现有 AppStateProvider 等状态逻辑还与 Expo/RN 耦合。反过来，直接在所有 `*.tsx` 上做响应式拉伸同样被否决，因为不符桌面使用习惯。

### 3. Web 平台 shim 放在模块边界

Metro 的 `resolveRequest` 在 `platform === 'web'` 时把以下模块解析到 `apps/mobile/src/infrastructure/platform/desktop/`：

- `expo-sqlite` → 实现 `SQLiteProvider`、`useSQLiteContext` 与现有代码实际使用的五个数据库方法。
- `expo-file-system` → 实现当前代码使用的 File / Directory / Paths / FileMode，以及 `FileHandle` 所需子集。
- `expo-file-system/legacy` → 实现 `documentDirectory`、`makeDirectoryAsync`、`copyAsync`、`getInfoAsync`（含 md5）、`deleteAsync`、`readAsStringAsync`、`writeAsStringAsync`。

其他 Expo 配置在 Web 下先看官方 web 实现是否存在，不存在再按需 shim；不替换移动端分支。业务层找不到宿主时会抛出明确错误，而不是静默返回假数据。

`expo-sqlite` 的 `runAsync` 等接口在渲染进程通过 IPC 调用主进程 `node:sqlite`。`withTransactionAsync` 用同一连接的 `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` 包裹回调；主进程返回的 row 转为普通对象。主进程只接受来自应用页面的 sender，并校验 `databaseName` 不离开数据目录。

### 4. 进程与数据边界

- `apps/desktop/src/main`：创建窗口、app:// 静态资源、数据库服务、文件服务、菜单、窗口状态、单实例、协议与更新。
- `apps/desktop/src/preload`：仅通过 `contextBridge.exposeInMainWorld('stillAliveDesktop', ...)` 暴露类型化方法，桥类型位于 `packages/types/src/desktop-bridge.ts`。
- 浏览器窗口：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，禁止任意导航与新窗口；外链交给系统浏览器。
- SQLite 位置：`app.getPath('userData')/data/still-alive.db`；缓存：`userData/cache`。数据库连接、PRAGMA（foreign_keys、WAL）与事务都在主进程。
- 文件服务只允许 `userData/data`、`userData/cache` 与系统对话框明确选中的路径。渲染层传入的 `file://` URI 统一解析、规范化后检查前缀；路径穿越直接拒绝。
- 文件 API 的同步方法通过 `ipcRenderer.sendSync` 返回小结果（exists、size、mkdir 等）；大内容读/写走异步 invoke 或分块。先保证语义一致，吞吐问题通过后续批量/分块解决。
- 应用内媒体以自定义协议（例如 `stillalive-media://`）提供，协议 handler 只映射允许根目录并设置正确 MIME。禁止直接把裸 `file://` 暴露给渲染页面。

### 5. 桌面界面结构

- 桌面壳 `DesktopShell`：固定左侧栏（空间、日历、人物、我的、AI）、顶部上下文栏、主区域、可选右侧栏/检查器。桌面不渲染底部 Tab、不使用 safe-area。
- 字体、颜色、圆角继续来自 `packages/tokens`；桌面间距与密度由桌面壳统一，避免页面自定义。
- 先用三个代表页面做水平验证（空间/时间线、编辑器、人物/关系），再推广到书架阅读器、音乐、账本、AI、设置与备份。
- 桌面弹层统一用 Dialog / Popover / Drawer / ContextMenu；移动端 bottom sheet 不进入桌面。
- 桌面端区分通过 `isDesktopShell()` 检测 preload 桥；导航布局做在根路由层，页面内部保留可共享的领域组件与 hooks。
- 补上桌面标准交互：hover、focus-visible、Tab 顺序、Esc 关闭并返回焦点、右键菜单、键盘快捷键、拖放导入、原生菜单和标准文件对话框。

### 6. 能力映射

按 `desktop-platform-bridge` spec 的映射实现：系统钥匙串承接 `expo-secure-store` 与移动端 Keystore；Electron 通知承接通知；dialog/shell/clipboard 承接选择器、分享与剪贴板；Chromium HTML 媒体替换 expo-audio/video；pdf.js 与 epub.js 替换移动端阅读器；字体枚举与定位走主进程/系统能力；更新走 electron-updater。移动端专属的 APK 安装、Play 更新、常驻通知、截屏保护在桌面隐藏入口或显示桌面等价物。

### 7. 备份互操作

保持 `BACKUP_SCHEMA_VERSION = 17`，`data.json`、`manifest.json`、`markdown/`、媒体与 `vault.enc` 的格式及校验不变。桌面端仅替换文件读写与材料化，继续复用 `local-backup.ts` 中的解析、校验、合并与覆盖逻辑；桌面端与手机端导出导入使用同一份断言 fixture。导入的媒体落到桌面数据目录，导出只写到用户选择的文件/目录，绝不扫描另一台设备的目录。不做同步。

### 8. 构建、发布与验证

- 根脚本新增桌面链路：`pnpm desktop:web`（Expo web export）→ `pnpm desktop:build`（主进程/preload 编译）→ 运行 Electron；不改变现有移动端构建脚本。
- `apps/desktop` 用 `tsc` 编译主进程与 preload；渲染层复用 Expo 导出产物。electron-builder 产出 mac dmg/zip、Windows NSIS、Linux AppImage/deb。
- 测试分层：共享纯逻辑用 Vitest；桥/FileService/SQLite 兼容用 Node 测试；Electron 窗口与关键交互用 Playwright；备份 fixture 双向互导；三端构建与 smoke 在 GitHub Actions 矩阵中运行（macOS/Windows/Ubuntu）。
- 三端签名材料与更新源作为发布阶段任务；未配置签名时本地可以构建未签名包，但不发布。

### 9. 迁移与回滚

不修改表结构或备份 schema，因此没有数据迁移步骤。改动集中在新增 `apps/desktop` 和 web-only shim，移动端开关默认关闭；若 Web 适配发现阻塞，可以保留现有移动端不变并回退 `apps/mobile` 的 web 配置与 shim。桌面端的数据目录独立，卸载/回滚不影响手机。验证通过后先内部构建，再逐步启用完整功能。

## Risks / Trade-offs

- [React Native Web 无法覆盖复杂交互或阅读器] → 先做代表页面与关键库的 spike；薄弱处只在 `*.web.tsx` 使用 DOM 组件；验收不通过时不扩大改造。
- [同步 IPC 阻塞渲染线程] → 小结果用 `sendSync`，大文件用异步/分块；用快速文件测试观察。
- [Chromium 音频/视频格式不支持] → 逐格式验证；缺口用 Rust 解码/播放后端补齐。
- [自定义媒体协议安全或失效] → 严格根目录校验、禁止路径穿越；用单元测试与 E2E 验证图片/音频/PDF 加载。
- [Electron 包体积与内存高于 Tauri] → 以三端一致性与交付确定性优先；采用 electron-updater 差异更新，后续再评估体积优化。
- [Windows/Linux 本机不可验证] → 建立三端 CI 与冒烟清单；macOS 仅作为开发机。
- [同时维护移动端与桌面布局] → 共享状态/领域与设计 token，桌面布局变体集中管理；通过截图与交互验收避免退化。

## Open Questions

- Windows 代码签名证书与 macOS Developer ID 的具体提供方属于发布前事项，不影响开发与内部构建。
- 桌面是否最终需要多窗口（例如独立编辑器窗口）尚不明确；本期只做单主窗口，后续可在桌面壳上扩展。
