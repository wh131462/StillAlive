# 桌面端三端冒烟清单

自动化入口：`pnpm desktop:test:e2e:ci`（桌面壳、媒体协议、EPUB/TXT/PDF 阅读），以及 `pnpm typecheck` / `pnpm test`。完整本地 E2E 列表见根 README。

| 平台 | CI runner | 类型检查/单测/导出 | 启动与数据库迁移 | 读写重启 | 备份导入导出 | 媒体协议 | 结果 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| macOS arm64 | `macos-latest` + 本地 macOS | 通过 | 通过 | 通过 | 通过（本地） | 通过 | CI + 本地通过 |
| Linux x64 | `ubuntu-latest` + 本地 Docker（arm64） | 通过 | 通过 | 通过 | 本地未执行 | 通过 | CI 通过 |
| Windows x64 | `windows-latest` | 通过 | 通过 | 通过 | 本地未执行 | 通过 | CI 通过 |

## 手工检查项

- [ ] 启动：`pnpm desktop:web && pnpm desktop:build && pnpm desktop:start`，窗口显示侧栏、顶栏与空间双栏。
- [ ] 数据库迁移：切换到新 userData 后首次启动，`still-alive.db` 的 `user_version` 为 49，已有记录可见。
- [ ] 读写：新建记录、人物、账本条目，退出并重新启动后数据仍在。
- [ ] 导入导出：桌面导出 ZIP 后在全新 userData 中导入，记录、人物与媒体恢复。
- [ ] 媒体：通过系统选择器导入图片，图片通过 `stillalive-data://` 显示；导入 WAV 可播放；导入 PDF/EPUB 可翻页。
- [ ] 退出重启：正常关闭窗口再启动，窗口尺寸/位置与本地数据恢复，音乐播放状态不要求跨进程保留。

CI 工作流：`.github/workflows/desktop-ci.yml`。CI 跑通后在这里记录三个 runner 的结果与构建产物名称。


- 2026-12-17 本地容器通过记录：在 `node:22-bookworm-slim` 容器中执行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`、`pnpm desktop:web`、`pnpm desktop:build`、`xvfb-run -a ... pnpm desktop:test:e2e:ci`，三个 smoke 套件全部通过（`LINUX_CI_OK`）。


## 2026-12-17 GitHub Actions 结果

- Run: https://github.com/wh131462/StillAlive/actions/runs/49983867288 （commit `a17eb23`），conclusion `success`。
- `macos-latest`：通过，产物 `desktop-macos`（245,498,155 B）。
- `windows-latest`：通过，产物 `desktop-windows-x64`（124,636,156 B）。
- `ubuntu-latest`：通过，产物 `desktop-linux-x64`（234,711,864 B）。
- 三个 job 均跑通：typecheck、unit tests、desktop web export、desktop main build、Rust native music unlocker build、`desktop:test:e2e:ci`（桌面壳、媒体协议、EPUB/TXT/PDF 阅读）、当前架构打包和 artifact 上传。
- 已知 Windows 修复：Metro 的 `InitializeCore` prelude 过滤在 Windows 上需要路径分隔符归一化，`a17eb23` 已修复后续跑通过。
