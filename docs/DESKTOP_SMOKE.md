# 桌面端三端冒烟清单

自动化入口：`pnpm desktop:test:e2e:ci`（桌面壳、媒体协议、EPUB/TXT/PDF 阅读），以及 `pnpm typecheck` / `pnpm test`。完整本地 E2E 列表见根 README。

| 平台 | CI runner | 类型检查/单测/导出 | 启动与数据库迁移 | 读写重启 | 备份导入导出 | 媒体协议 | 结果 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| macOS arm64 | 本地 macOS | 通过 | 通过（打包应用 smoke 启动） | 通过（E2E 进程内重开） | 通过 | 图片/音频/EPUB/TXT/PDF 通过 | 本地通过 |
| Linux arm64 | 本地 Docker（Debian 12 / Node 22.24） | 通过 | 通过（E2E 窗口启动） | 通过（E2E 进程内重开） | 本地未执行 | 图片/音频/EPUB/TXT/PDF 通过 | 本地容器通过；CI x64 待运行 |
| Windows x64 | GitHub Actions `windows-latest` | 由 Desktop CI 执行 | 由 Desktop CI 执行 | 由 Desktop CI 执行 | 本地未执行 | 由 Desktop CI 执行 | 待 CI 运行 |

## 手工检查项

- [ ] 启动：`pnpm desktop:web && pnpm desktop:build && pnpm desktop:start`，窗口显示侧栏、顶栏与空间双栏。
- [ ] 数据库迁移：切换到新 userData 后首次启动，`still-alive.db` 的 `user_version` 为 49，已有记录可见。
- [ ] 读写：新建记录、人物、账本条目，退出并重新启动后数据仍在。
- [ ] 导入导出：桌面导出 ZIP 后在全新 userData 中导入，记录、人物与媒体恢复。
- [ ] 媒体：通过系统选择器导入图片，图片通过 `stillalive-data://` 显示；导入 WAV 可播放；导入 PDF/EPUB 可翻页。
- [ ] 退出重启：正常关闭窗口再启动，窗口尺寸/位置与本地数据恢复，音乐播放状态不要求跨进程保留。

CI 工作流：`.github/workflows/desktop-ci.yml`。CI 跑通后在这里记录三个 runner 的结果与构建产物名称。


- 2026-12-17 本地容器通过记录：在 `node:22-bookworm-slim` 容器中执行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`、`pnpm desktop:web`、`pnpm desktop:build`、`xvfb-run -a ... pnpm desktop:test:e2e:ci`，三个 smoke 套件全部通过（`LINUX_CI_OK`）。
