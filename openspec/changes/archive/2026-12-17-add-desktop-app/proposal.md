# Proposal

## Why

「仍在」目前只有 iOS 和 Android 客户端，用户的完整生命记录无法在电脑上使用。桌面端需要提供与移动端一致的功能范围，支持 macOS、Windows 和 Linux；由于产品是本地优先且明确不做同步，桌面端与手机端各自持有本地数据，只能通过同格式备份迁移。

## What Changes

- 新增 `apps/desktop` Electron 桌面端：主进程、preload 安全桥、窗口、菜单、快捷键、单实例与自动更新，产出 macOS、Windows、Linux 安装包。
- 让现有 Expo 应用增加 Web 目标，作为桌面渲染层运行在 Electron 中；业务状态、repository、SQLite schema/迁移、备份格式与设计 token 继续共享。
- 增加 web-only 平台适配：`expo-sqlite` 改为 Electron 主进程 SQLite，`expo-file-system` 改为受限的文件服务；其余移动能力（钥匙串、通知、选择器、剪贴板、字体、定位）由桌面适配层承接。
- 新增桌面专属信息架构与交互：侧栏导航、分栏与表格布局、菜单栏、快捷键、右键菜单、标准文件对话框；不复用底部 Tab、bottom sheet 与 safe area。
- 备份读写复用 `BACKUP_SCHEMA_VERSION = 17` 的 ZIP 格式，桌面与手机可以互读；不做同步、账号或云服务。
- 不提供 APK 安装、Play 应用内更新、Android 常驻通知、截屏保护等移动专属能力；阅读器、音频与通知使用桌面等价实现。
- 现有 Rust 音乐容器解码内核通过原生绑定供桌面主进程复用，不把平台层改写为 Rust。

## Capabilities

### New Capabilities

- `desktop-app-shell`: 三端桌面应用的启动、单实例、窗口、菜单、生命周期与发布形态。
- `desktop-platform-bridge`: 渲染进程与主进程之间的受限桥，以及 SQLite、文件、钥匙串、通知、字体、定位等桌面平台能力与安全边界。
- `desktop-workspace-ui`: 桌面专属导航、页面布局、键盘指针交互与移动端布局的隔离。
- `desktop-backup-interop`: 桌面端与移动端使用同一备份格式进行双向导入导出，不做同步。

### Modified Capabilities

无。现有移动端能力与备份协议保持不变，桌面端是新平台与新的能力边界。

## Impact

- 新增 `apps/desktop`（Electron 主进程、preload、打包配置与测试）。
- `apps/mobile` 增加 Web 目标、Metro web 解析与平台 shim；现有移动端渲染与业务行为不变。
- `packages/types` 增加桌面桥接口类型；其余共享类型与 token 不变。
- 新增 Electron、桌面构建与测试依赖；引入 pdf.js、epub.js 等 Web 阅读实现替换移动端专用库。
- 文档更新：`docs/DESKTOP_PLAN.md`、`docs/README.md`、根 README。
- 不新增服务端；不改变 SQLite 表结构；不改变移动端备份 schema。
