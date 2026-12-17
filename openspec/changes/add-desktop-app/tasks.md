# Tasks

## 1. 文档与契约

- [x] 1.1 更新 `docs/DESKTOP_PLAN.md`、`docs/README.md` 与根 README 的桌面端范围与架构说明（验证：文档存在且 `openspec validate add-desktop-app --strict` 通过）
- [x] 1.2 为 `desktop-app-shell`、`desktop-platform-bridge`、`desktop-workspace-ui`、`desktop-backup-interop` 完成规范与设计工件（验证：`openspec status --change add-desktop-app` 显示 planning complete）
- [x] 1.3 在 `packages/types` 定义桌面桥接口类型并导出（验证：`pnpm --filter @still-alive/types typecheck`）

## 2. Electron 骨架

- [x] 2.1 新建 `apps/desktop`：package、tsconfig、Electron 主进程与 preload 入口、构建脚本（验证：依赖安装成功并对主进程运行 `tsc --noEmit`）
- [x] 2.2 主进程窗口：安全 webPreferences、单实例、窗口尺寸/位置记忆与最小尺寸、关闭行为（验证：类型检查通过并在 Electron 中启动窗口）
- [x] 2.3 preload 通过 `contextBridge` 暴露 `window.stillAliveDesktop`，并用 sender 校验保护 IPC（验证：桌面端单元测试覆盖拒绝非法 sender 的路径）
- [x] 2.4 原生菜单栏与桌面快捷键（文件/编辑/视图/窗口/帮助）（验证：Electron 冒烟测试可触发「新建记录」与「切换侧栏」）
- [x] 2.5 静态渲染层加载：受控 `app://` 协议、SPA fallback、导航与新窗口拦截、CSP（验证：窗口可从打包产物启动且无外部网络请求）
- [x] 2.6 根脚本 `desktop:web`、`desktop:build`、`desktop:dev` 与桌面 README 开发说明（验证：在干净 shell 按文档命令运行成功）

## 3. Expo Web 目标与 SQLite 桥

- [x] 3.1 为 `apps/mobile` 增加 web 目标（单页输出、`build:web`、Metro 平台解析）；修复阻塞 web export 的模块解析（验证：`expo export --platform web` 成功生成 index.html 与 JS bundle）
- [x] 3.2 建立主进程 SQLite 服务（`node:sqlite`，WAL、foreign_keys、run/get/all/exec、事务）与对应测试（验证：事务提交与回滚测试通过）
- [x] 3.3 实现 web-only `expo-sqlite` shim：`SQLiteProvider`、`useSQLiteContext`、五个数据库方法（验证：桌面窗口内 `migrateDatabase` 跑到当前 user_version，数据可读取）
- [x] 3.4 桌面端 SQLite 测试使用真实 schema 迁移与一次旧版本数据库升级来验证兼容（验证：迁移后 `user_version` 与记录断言通过）

## 4. 文件桥与媒体

- [x] 4.1 主进程 FileService：数据/缓存根目录、路径规范化与前缀校验、同步小操作与异步读，拒绝路径穿越（验证：越界路径测试抛错）
- [x] 4.2 web-only `expo-file-system` shim：File、Directory、Paths、FileMode 与 FileHandle 的现有用法子集（验证：`typecheck` 通过，桌面内可创建/读写/列目录/删除文件）
- [x] 4.3 web-only `expo-file-system/legacy` shim：`documentDirectory`、目录创建、复制、删除、getInfo（md5）与文本读写（验证：现有媒体导入辅助函数在桌面环境运行通过）
- [x] 4.4 受控媒体协议 `stillalive-media://` 与 URI 转换，拦截越权路径并映射 MIME（验证：图片/音频从桌面数据目录可加载，越权测试拒绝）
- [x] 4.5 桌面启动冒烟：从空白数据目录启动、执行迁移、加载 AppState、无崩溃并显示真实页面（验证：Electron 启动日志与窗口截图）

## 5. 桌面壳与核心页面

- [x] 5.1 桌面检测与根布局分流，`DesktopShell` + 固定侧栏（空间/日历/人物/我的/AI）+ 顶部上下文栏（验证：桌面不渲染底部 Tab 与 safe area）
- [x] 5.2 桌面通用组件：Dialog、ContextMenu、SplitPane、CommandMenu 与焦点/hover 规范（验证：组件单测/Story 不必要，E2E 验证 Esc 与焦点返回）
- [x] 5.3 空间与日历桌面布局（验证：双栏可见、导航切换保持状态）
- [x] 5.4 编辑器桌面布局与元数据/关联侧栏（验证：最小窗口 1024×720 下仍可完成新建、输入、保存）
- [x] 5.5 人物列表/详情与关系图桌面布局（验证：列表与详情并排、右侧关系图可缩放）
- [x] 5.6 键盘快捷键、菜单栏动作、窗口焦点与右键菜单接入核心页面（验证：E2E 覆盖新建、搜索、保存、关闭弹层）

## 6. 备份互操作

- [x] 6.1 复用 `local-backup.ts` 在桌面的文件 IO，完成导出备份 UI（标准对话框选路径、进度与结果）（验证：导出 ZIP 的文件结构与 manifest 校验通过）
- [x] 6.2 完成桌面导入备份 UI 与合并/覆盖、密码本流程（验证：校验失败时不破坏当前数据）
- [ ] 6.3 建立 v17 备份互导 fixture：手机导出样本 → 桌面导入 → 桌面导出 → 手机格式兼容断言（验证：记录、人物、媒体数量与校验和一致）
- [ ] 6.4 桌面导出备份用手机端校验函数检查（验证：桌面导出的备份通过移动端 parse 与校验逻辑）

## 7. 完整功能移植

- [x] 7.1 书架与阅读器：桌面书架网格、pdf.js 与 epub.js 阅读器、目录/笔记三栏（验证：打开真实 PDF 与 EPUB、进度与摘抄读写）
- [x] 7.2 音乐：曲库、队列、桌面常驻播放器；Rust 解码 crate 的 napi 绑定（验证：导入与播放普通音频及解锁音频，播放状态跨页面保持）
- [x] 7.3 图片/文件选择、相册、剪贴板、拖放导入的桌面实现（验证：从系统选择器导入图片并显示）
- [x] 7.4 AI 页桌面布局：会话侧栏 + 对话区，AI 请求走主进程或允许的网络通道（验证：发送一条本地配置的请求可用）
- [x] 7.5 账本桌面表格与筛选、键盘编辑（验证：新增/修改/筛选数据正确）
- [x] 7.6 密码本桌面流程与系统钥匙串存储适配（验证：设置主密码、锁定解锁、导入 vault 备份）
- [x] 7.7 通知与提醒：系统通知、应用内调度、托盘/登录启动可选设置（验证：提醒时间到达触发通知并点击跳转）
- [x] 7.8 系统字体、定位与设置页的桌面适配；移动专属入口隐藏（验证：桌面设置无 APK/Play 更新入口）
- [ ] 7.9 阅读器、音频、图片等本地媒体协议加载在 Windows/Linux 的 CI 冒烟（验证：三端 smoke 通过）

## 8. 打包、更新与三端验证

- [ ] 8.1 electron-builder 配置，产出 macOS dmg/zip、Windows NSIS、Linux AppImage/deb（验证：macOS 本机构建成功，三端 CI 构建成功）
- [x] 8.2 electron-updater 接入与更新源配置说明、签名/公证条件（验证：更新检查流程可在测试源上运行）
- [ ] 8.3 GitHub Actions 三端矩阵：typecheck、单测、web export、桌面构建与 smoke（验证：工作流在三个 runner 通过）
- [ ] 8.4 三端冒烟清单：启动、数据库迁移、读写、导入导出、媒体加载、退出重启（验证：三端记录结果）
- [ ] 8.5 更新 `docs/DESKTOP_PLAN.md` 与根 README 的最终状态、安装与开发命令（验证：文档命令可复现）

## Workflow follow-up

- 完成所有任务并通过 `openspec validate add-desktop-app --strict` 后归档该 change。
- 归档前确认移动端行为未回归：`pnpm typecheck`、`pnpm test`、`pnpm build`、`git diff --check`。
