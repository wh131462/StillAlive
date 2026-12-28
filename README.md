# 仍在 / Still Alive

本地优先的个人生命记录应用。当前发布 iOS 和 Android，并提供 macOS / Windows / Linux 桌面端（Electron）。

核心闭环：每日打卡、Markdown 日记、图片与人物关联、时间回看、完整导出。

## 工作区

```text
apps/
  mobile/       Expo React Native 主应用
  desktop/      Electron 桌面端
  portal/       静态产品门户与多端下载页

packages/
  types/        共享数据类型
  tokens/       设计 Token

docs/           PRD 与 HTML 设计稿
openspec/       产品变更规格
```

移动端内部按业务功能组织在 `apps/mobile/src/features/`，共享 UI 与基础能力位于 `apps/mobile/src/shared/`，数据库、文件、通知和平台适配位于 `apps/mobile/src/infrastructure/`。`apps/mobile/app/` 仅保留 Expo Router 路由入口。

MVP 不包含服务端、Web 客户端、微信小程序和 Docker 部署。门户仅用于产品介绍与应用下载，产品功能以 iOS/Android 为基线；桌面端按同一功能范围实现，不做同步，导入导出沿用同一备份格式。

## 开发

环境要求：

- Node.js 22.13+（桌面端构建与 CI 使用 Node 24）
- pnpm 9+

安装依赖并锁定版本后：

```bash
pnpm install
pnpm dev
```

当前依赖已按 Expo 57 的兼容结果锁定，并由 `pnpm-lock.yaml` 固化。

### 桌面端（Electron）

```bash
pnpm install
pnpm desktop:web    # 导出 Expo Web 渲染层到 apps/mobile/dist/web
pnpm desktop:build  # 编译 Electron 主进程与 preload
pnpm desktop:start  # 启动桌面端
```

`pnpm desktop:dev` 会依次完成 web 导出、主进程编译和启动。桌面端使用 Electron + Expo Web，共享移动端业务状态与数据库，不提供同步；方案见 [桌面端设计与实施计划](docs/DESKTOP_PLAN.md)。

需要实时预览时执行 `pnpm desktop:dev:live`：Expo Web dev server 提供渲染层 Fast Refresh，`apps/desktop/src` 下的主进程与 preload 变化会自动重新编译并重启 Electron。优先使用 8081 端口，被占用时自动换用空闲端口；可用 `STILL_ALIVE_DESKTOP_DEV_PORT` 指定。

桌面端冒烟测试（先执行一次 `pnpm desktop:web` 与 `pnpm desktop:build`）：

```bash
pnpm desktop:test:e2e          # 侧栏、菜单新建/搜索、人物并排列表、关系树缩放
pnpm desktop:test:e2e:backup   # 导出备份、校验 manifest/data、导入并恢复
pnpm desktop:test:e2e:media    # 本地图片选择、拖放、剪贴板图片/文件粘贴、媒体协议加载、保存到记录
pnpm desktop:test:e2e:routes   # 25 个桌面路由、安全存储、密码本创建/锁定/解锁
pnpm desktop:test:e2e:vault-backup  # 含 vault.enc 的备份导出与恢复
pnpm desktop:test:e2e:reader   # EPUB/TXT 导入、epub.js 阅读、翻页进度、选区摘抄
pnpm desktop:test:e2e:music    # 音乐导入、播放/暂停、队列与跨页面迷你播放器
pnpm desktop:test:e2e:ai       # AI 设置、会话侧栏、模拟请求与回复
pnpm desktop:test:e2e:update   # 关于页版本号、自动/菜单检查更新、应用内下载与更新信息弹窗
pnpm desktop:test:e2e:ledger   # 桌面账本表格、键盘输入、筛选与编辑
pnpm desktop:test:e2e:backup-fixture  # v17 共享样本导入/再导出与校验和
pnpm desktop:test:e2e:ci       # CI 冒烟子集：壳、媒体协议、EPUB/TXT/PDF 阅读
```

桌面端打包（产物输出到根目录 `output/desktop/`，macOS 使用 ad-hoc 本地签名）：

```bash
pnpm desktop:package:current    # 构建当前平台原生解锁模块并打出当前架构安装包
pnpm --filter @still-alive/desktop package:mac    # 当前架构 dmg + zip
pnpm --filter @still-alive/desktop package:win    # NSIS（x64）
pnpm --filter @still-alive/desktop package:linux  # AppImage + deb（当前主机架构）
```

音乐解锁使用桌面端 Rust N-API 绑定，打包前需先在当前平台构建（`desktop:package:current` 会自动执行）：

```bash
pnpm --filter @still-alive/desktop native:build
```

## 文档

- [V3 PRD](docs/PRD_V3.md)
- [V3 交互设计稿](docs/design/v3.html)

桌面端启动后会自动读取 GitHub Release 的 `latest-desktop.json`（与 Android 的 `latest.json` 分开）检查新版本；发现更新时弹出更新信息（版本、说明），并在应用内下载当前平台安装包。应用菜单（macOS 主应用菜单 / 其他平台帮助菜单）与「关于」页也可手动「检查更新…」，`STILL_ALIVE_DESKTOP_UPDATE_URL` 可覆盖为测试清单。Android 与桌面端使用独立版本号与 tag：Release workflow 选择 `all` 时分别填写两端版本并分别创建 Release，或推送 `feat: vA / vD`（两端同版本时为 `feat: vX.Y.Z`）/ `feat(android): vX.Y.Z` / `feat(desktop): vX.Y.Z`。当前 macOS DMG 使用 ad-hoc 本地签名、未公证，发布说明会附首次打开时的系统放行说明。

发布入口：在 GitHub Actions 手动运行 `Release` 并选择目标端，或按 `scripts/release.mjs` 给出的提交消息推送。Android 用 `app.json` 版本号与 `latest.json`，桌面用 `apps/desktop/package.json` 版本号与 `latest-desktop.json`；target=`all` 时两端各自按自身版本发布为 `android-v…` 与 `desktop-v…` 两个 Release。桌面-only 发布不重建 Android，但会把上一版 APK 一并附到新 Release，兼容旧 Android 更新地址；`all` 的桌面 Release 同样附带本次 Android APK。每次 Release 还会上传 SHA-256 校验文件。


三端构建与 smoke 矩阵见 `.github/workflows/desktop-ci.yml`；三端冒烟记录见 [桌面端冒烟清单](docs/DESKTOP_SMOKE.md)。
