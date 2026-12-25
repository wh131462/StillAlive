# Tasks

> 实现代码已于 2026-12-25 落盘。勾选只代表对应验证已通过；未勾选项的代码可能已存在，但必须按验收步骤补齐记录。
> 移动端最终采用 `@siteed/sherpa-onnx.rn@3.0.0` 预编译原生库 + `expo-audio` 的 `useAudioStream`，未新增自研 Expo Module。

## 1. POC 与依赖确认

- [ ] 1.1 用 `@siteed/sherpa-onnx.rn` + `useAudioStream` 在 iOS 开发构建内跑通「16k 单声道 PCM → OnlineRecognizer → partial/final」（X-ASR 480ms streaming int8）；用一条 20–60 秒中文真实录音记录首字延迟、RTF、峰值内存。验证：真机打印预期中文并带标点，无崩溃。
- [ ] 1.2 在 Android 真机重复同一链路，覆盖 Android 16KB 页与低端机内存表现。验证：APK 可安装并返回预期文本，内存峰值记录在 POC 结果里。
- [ ] 1.3 在 Electron 主进程用 sherpa-onnx-node 跑通同一模型，由渲染层 getUserMedia/Web Audio 送 16k PCM。验证：桌面窗口显示流式文本且主进程不卡顿；记录 RTF。当前进度：主进程 Node 层已用真实模型与 TTS WAV 跑通 partial/final（init 约 0.87s、3.7s 音频 decode 约 18ms）；窗口内麦克风与界面流畅度未验证。
- [x] 1.4 核对并固定模型与 sherpa-onnx 的版本、下载 URL、文件清单、字节数、SHA-256 与 Apache-2.0 许可；把模型归属写入应用内许可/关于页。验证：清单已通过桌面端完整下载 + 逐文件 SHA-256 校验；关于页已更新。
- [ ] 1.5 根据 POC 数据确认 480ms chunk 与单次听写时长上限。验证：结论写回 design.md 的 Decisions/Risks，并可通过 typecheck 与构建。
- [ ] 1.6 为三个平台准备真机/桌面验收样本（中文日记、中英混说、安静与嘈杂各一条）。验证：录音样本可直接复跑并附预期文本。

## 2. 移动端语音基础设施

- [ ] 2.1 接入 `@siteed/sherpa-onnx.rn@3.0.0`（原生侧持有 OnlineRecognizer）与 `expo-audio` 的 `useAudioStream` PCM 采集；确认 postinstall 预编译原生库可用。验证：iOS、Android 开发构建均能 autolink 并运行。
- [ ] 2.2 接入现有麦克风权限与音频模式：开始前申请、结束后恢复，权限拒绝不启动听写。验证：拒绝/允许两条真机路径与旧的「插入语音」互斥。
- [ ] 2.3 新增 `infrastructure/voice-input` 模型清单、下载器、SHA-256 校验与状态推导（磁盘文件 + 清单，不写 settings 表）。验证：成功、断网、篡改文件、删除后四种状态可复现。
- [ ] 2.4 实现 `application/voice-input` 的统一会话控制器与纯状态 reducer：idle/preparing/listening/finishing/error，带 session id 丢弃过期事件。验证：typecheck 通过；模拟 partial/final 顺序不串会话。
- [ ] 2.5 实现共享 `VoiceInputButton` 与 54px 高的 `DictationBar`（计时、波形、取消、结束；不承载流式文本）；下载中三个入口的语音按钮原地回显百分比。验证：在 iOS/Android 上不遮挡安全区与工具条，听写期间目标输入区锁定并出现原地预览。
- [ ] 2.6 实现 `VoiceModelSheet` 与 `VoiceSettingsScreen`（未下载 / 下载中 / 已就绪 / 错误；版本、安装时间、重新下载更新、删除），补 `app/voice-settings.tsx` 薄路由与设置页入口；下载开始后可收起说明或离开设置页继续后台下载，语音按钮回显进度；下载前并发实测各源前 512KB 速度并自动选最快源。验证：后台下载不被关闭打断；取消后清理临时文件（旧模型存在时保留）；删除后入口回到下载说明。
- [ ] 2.7 更新 `app.json` 麦克风权限文案，加入语音输入语义；验证：iOS/Android 系统权限提示文字已更新，且不新增多余系统权限。

## 3. 移动端三个入口

- [ ] 3.1 为编辑器命令新增听写预览命令组 `dictationPreview` / `dictationCommit` / `dictationCancel`：用保存选区插入并更新纯文本 span，不能按 Markdown 解析，结束时提交一次 change/undo。验证：含 `#`、`*`、`[ ]` 的口述按字面预览并可撤销。
- [ ] 3.2 接入日记编辑器入口：工具栏新增「语音转文字」，保持原「插入语音」；听写中文字在光标处原地预览，结束时转正。验证：旧入口回归通过、取消后恢复原内容。
- [ ] 3.3 接入 AI 问答的 `VoiceInputButton`（标准麦克风图标，带文字线条的图标只留编辑器）：桌面端参考 ChatGPT 语音模式——点按后在输入框位置出现与普通输入框等高的深色语音面板（不撑高布局），实时显示识别文字，底部提供取消、结束听写与发送；取消/Esc 丢弃并关闭，结束回填光标处草稿，已有文字且 AI 启用时发送按钮直接提交。移动端点按后进入按住说话语音模式——按住录音、上滑取消，录音时底部遮罩显示实时文字、真实声纹与「松手转文字，上滑取消」；松手后遮罩显示「正在转成文字…」，等完整转写结果回填输入框并退出语音模式，由用户确认后发送。验证：两端各自的取消、结束/发送状态正确，移动端松手不会自动发送，空结果提示「没有听到声音」且不修改输入，已有草稿保留。
- [ ] 3.4 接入账本「一句话记账」输入框：听写中原地预览，结束只回填，不自动解析。桌面端按 macOS HIG 做成带标签、示例、主次按钮的 scoped 表单 sheet，支持 Cmd/Ctrl+Enter 与 Esc、hover/按下反馈。验证：解析前是可编辑的文本；取消不修改草稿。
- [ ] 3.5 补齐移动端边界：空结果「没有听到声音」、权限拒绝、识别报错、离页/后台取消、与「插入语音」互斥。验证：逐项真机操作通过，无预览文字或媒体残留。

## 4. 桌面端

- [x] 4.1 在 `apps/desktop/src/main` 新增语音推理服务与模型路径，扩展 `shared/channels.ts`、preload 与 `DesktopBridge` 类型；验证：typecheck 通过，受信渲染层才能调用。
- [ ] 4.2 实现桌面端 Web Audio 采集到 16k PCM 的上行通道与 partial/final 事件。验证：Electron 窗口内出现流式中文，停止后返回 final。
- [ ] 4.3 接入桌面端日记编辑器、AI 问答与一句话记账三个入口（编辑器听写条、AI 问答输入框区域的深色语音面板）。验证：编辑器与一句话记账原地预览落字；AI 遮罩支持取消/Esc、结束回填与发送按钮直接提交，不自动完成/解析。
- [ ] 4.4 接入桌面端设置入口、模型下载/删除与麦克风权限文案；验证：下载状态与移动端一致，权限拒绝不启动。
- [ ] 4.5 验证打包后的桌面应用能加载 sherpa-onnx-node 原生依赖并从 app 数据目录读取模型；验证：至少 macOS 打包产物运行通过，并记录 Windows/Linux 的构建结果。

## 5. 集成验收与文档

- [ ] 5.1 运行 `pnpm typecheck`、`pnpm test`、`pnpm build`、`git diff --check`；验证：全部通过，无新增未使用代码。当前：`pnpm typecheck`、`pnpm test`、`pnpm --filter @still-alive/desktop build`、`git diff --check` 通过；`pnpm --filter @still-alive/mobile build` 在既有 `app/file-preview-window.web.tsx` → `ag-psd` → `util` 的模块解析处失败，需在干净环境确认是否为基线问题。
- [ ] 5.2 真机验收矩阵：三入口 × iOS/Android × 功能启用/未启用 AI、离线听写、飞行模式下载失败、权限拒绝、后台退出、与插入语音互斥。验证：结果逐项记录。
- [ ] 5.3 桌面端 e2e（或主进程集成测试）覆盖 start → partial → stop → final 与取消；验证：在现有桌面测试命令下通过。
- [ ] 5.4 验证数据边界：ZIP 备份不含模型、新设备恢复后为未安装、删除全部数据移除模型、已落字文本随正文正常备份与搜索。验证：导出 ZIP 检查与恢复演练通过。
- [x] 5.5 实现完成后同步 `docs/PRD_V3.md`、`docs/AI_INTEGRATION_PLAN.md` 的边界说明与 `docs/README.md` 索引；验证：链接与描述一致。
- [ ] 5.6 清理临时 UI 评审稿（或确认归档位置），并确认没有把设计稿临时文件并入源码；验证：`git status` 只含实现与文档改动。
