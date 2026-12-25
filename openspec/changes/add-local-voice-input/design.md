# Design

## Context

- 需求见 [proposal.md](proposal.md) 与 [local-voice-input/spec.md](specs/local-voice-input/spec.md)；本文只记录实现路线与取舍。
- 现有语音只有日记编辑器的「插入语音」：`expo-audio` 录制 m4a/AAC，保存为本地媒体，再以 `audio://` 节点插入正文。没有转写能力，也没有模型或下载设施。
- AI 能力是可选、默认关闭的云端能力（`ai.enabled`），只发送纯文本（见 `docs/AI_INTEGRATION_PLAN.md`）。本地听写不得依赖它，也不得把录音发给它。
- 编辑器是 WebView 内的 contenteditable，通过 `EditorCommand` 消息驱动；命令执行前会恢复保存的选区，已有 `insertMarkdown` 等插入命令。AI 问答与一句话记账使用普通 `TextInput`。
- 桌面端是 Electron + 同一套 Expo Web 渲染层，主进程已有麦克风权限处理与 preload/IPC 桥。移动端已有本地 Expo Module 先例（Swift/Kotlin，music unlocker 带 Rust N-API）。
- 2026-12-25 实现更新：移动端用 `@siteed/sherpa-onnx.rn@3.0.0`（sherpa-onnx 2.0.4 预编译原生库）做推理、`expo-audio` 的 `useAudioStream` 取 16k 单声道 PCM；桌面端主进程用 `sherpa-onnx-node@2.0.4`，渲染层用 `getUserMedia` + `AudioContext` 采集；未新增自研 Expo Module。
- 验证现状：桌面主进程用真实模型与 macOS TTS 生成的 16k WAV 跑通 partial/final；Android 真机的 AI 问答按住说话已走通进入语音模式、按住录音、真实声纹随语音起伏、上滑取消、切回键盘，以及松手后等待完整转写回填输入框（不自动发送，用户可编辑后发送）。Electron 中已用假麦克风验证桌面语音面板（仅输入框位置、与普通输入框等高）显示、Esc/X 取消、结束/空结果处理与声纹随输入起伏；假音频未被识别，真实桌面麦克风转写与发送按钮直接提交仍待验收。其余入口与 iOS 尚未验收。移动端目前没有自动化测试；验收依赖 typecheck、构建与真机清单。

## Goals / Non-Goals

**Goals:**

- iOS、Android、macOS、Windows、Linux 桌面端使用同一套听写状态与文案；移动端和桌面端都可以完成「开始听写 → 流式显示 → 落字」。
- 模型、麦克风采集与推理完全在本机完成；网络只用于用户主动确认的模型下载。
- 不修改现有「插入语音」；听写生成普通可编辑文本，直接进入既有草稿、保存、备份与 AI 文本流程。
- 首期只接日记编辑器、AI 问答输入区与账本「一句话记账」三个入口。

**Non-Goals:**

- 不做系统级听写、全局热键、悬浮听写窗或输入法替换。
- 不做实时字幕翻译、说话人分离、时间戳、摘要/润色、语音唤醒词。
- 不保存听写音频，不把模型放进安装包或 ZIP 备份，不新增云端转写接口。
- 不改 AI 请求格式，只发送纯文本；桌面端 AI 问答通过面板内的发送按钮提交，移动端松手只完成转写并回填输入，编辑器、一句话记账与移动端 AI 都仍由用户主动发送。
- 不改变现有「插入语音」的录音与媒体行为，也不覆盖其它未列出的文本输入。

## Decisions

### D1. 运行时与模型：sherpa-onnx + X-ASR-zh-en 480ms int8 流式模型

- 运行时选用 **sherpa-onnx**：C/C++ 核心，ONNX Runtime，CPU 推理；官方提供 iOS/Android 和 Node.js API，和仓库现有的本地模块/Electron 主进程路径吻合。不引入 Python 服务、WebSocket 本地服务或 WASM 播放器。
- 模型固定为 sherpa-onnx 官方导出的  
  `sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05`  
  （中文/英文混合、带标点与大小写、480ms chunk、int8；归档 133,895,136 字节，约 134 MB；解压后四个模型文件共 169,227,953 字节，约 169 MB）。这是 X-ASR-zh-en 的流式导出，来源与许可为 Apache-2.0（模型仓库 <https://github.com/Gilgamesh-J/X-ASR>，导出说明 <https://k2-fsa.github.io/sherpa/onnx/x-asr/index.html>）。
- 选 480ms 而非 160ms：160ms latency 仅少约 130ms，但已有第三方评测的 CER 明显更差。960/1920ms 延迟更高。选 int8 而非 fp32（约 584MB）。首期不提供模型选择器。
- 模型文件四个：`encoder.int8.onnx`、`decoder.onnx`、`joiner.int8.onnx` 与 `tokens.txt`，必须来自同一目录。文件清单、字节数与 SHA-256 固定写在模型清单常量中；校验失败按未安装处理。模型更新需要显式改版本与哈希。
- 许可与归属：X-ASR 与 sherpa-onnx 代码均为 Apache-2.0；实现时把第三方许可与模型来源写入应用内开源许可/关于页（若现有关于页无此区，按最小改动补充）。

### D2. 音频采集与推理位置

- **移动端**：引入 `@siteed/sherpa-onnx.rn@3.0.0`（sherpa-onnx 2.0.4 的预编译原生库）承接推理；`expo-audio` 57 的 `useAudioStream` 提供 16k、单声道、float32 的 PCM 回调。`infrastructure/voice-input/voice-recognizer.ts` 在 JS 侧调用 `ASR.initialize` / `createOnlineStream` / `acceptWaveform` / `finishInput` / `getResult`，把约 0.1s 的 PCM 块按队列串行送入；`sampleRate` 不是 16k 时先在 JS 线性重采样。结束前补 0.6s 静音以吐出 480ms 右上下文里的末尾文字。
- 使用前复用 `ensureAppPermission('microphone')`（现有 `expo-audio` 权限路径）；通过后设置录音音频模式，结束时恢复。现有「插入语音」的录音器与听写互斥，不能同时占用麦克风。
- **桌面端**：渲染层用 `getUserMedia` + `AudioContext`（优先请求 16k sampleRate，`ScriptProcessorNode` 4096 帧）采集单声道 float32 PCM，按块通过 preload/IPC 发送 `Float32Array`；主进程用 `sherpa-onnx-node@2.0.4` 的 `OnlineRecognizer` 识别并回传 partial/final。模型与识别器只在主进程，渲染层不做推理。本机 Node 实测：模型 init 约 869ms，3.7s 音频的 decode 计算约 18ms（仅 TTS 样本、Apple Silicon）；若真机主进程同步推理造成卡顿，再迁到 utility process/worker。
- 桌面复用现有 `setPermissionRequestHandler` 的受信渲染层麦克风授权与 Electron 主进程权限处理；`electron-builder` 的麦克风文案改为同时提到语音输入与语音记录。原生 Node 依赖需加入打包清单（asar unpack / extraResources），模型文件放应用数据目录而非 asar。
- **不修改**现有 `expo-audio` 录音文件流：听写不生成 m4a/webm，不写 media 表，不插入 `audio://` 节点；退出/取消后内存中的 PCM 丢弃。

### D3. 会话状态与共享 UI

- 一个统一的听写控制器放在 `apps/mobile/src/application/voice-input/`（hook + 纯 reducer），由三个入口分别调用，输入区各自负责「保存开始时的光标」与「把最终文本写回」。控制器不写入任何全局数据库。
- 状态：`idle → preparing → listening → finishing → idle`，另有 `cancelling`/`error` 分支；每次开始生成一个 session id，过期 session 的事件必须被丢弃。`onPartial` 更新当前会话的预览文本（由当前输入区显示在开始听写时的光标位置）；`finishing` 等 final 结果；`stop` 只结束一次，`cancel` 丢弃结果。
- 真实声纹：移动端与桌面端 hook 在各自 PCM 回调中按约 64ms 窗口计算真实 RMS 响度（映射到 0–1，保留最近 64 个窗口），经控制器 `waveform` 暴露给界面。`DictationBar`、移动端录音遮罩与桌面语音面板都按这份历史绘制，不使用固定图案；桌面 dock 根据可用宽度自动调整柱数。
- 共享组件放 `apps/mobile/src/shared/components/`：
  - `VoiceInputButton`：标准麦克风图标按钮，提供 `accessibilityLabel="语音转文字"`、忙碌状态与禁用状态；带文字线条的语音图标只在日记编辑器里使用。
  - `DictationBar`：统一的听写条（正在听写、时长、波形、取消、结束），54px 高；不承载流式文本。移动端在键盘收起后占底部工具栏位置，桌面端在编辑器底部同宽呈现。纯展示组件，不持有识别会话。
- 桌面端 AI 问答参考 ChatGPT 语音模式：点按标准麦克风图标后，输入框区域展开深色语音面板，与普通输入框等高、仅覆盖输入框且不撑高布局，不遮挡上方消息、侧栏与页头；面板中央实时显示识别文字，底部 dock 依次是取消、波形、结束听写与发送。取消（含 Esc）丢弃并关闭；结束听写关闭面板并把文字回填到开始听写时的光标位置，供继续编辑；已有识别文字且 AI 启用时，发送按钮直接结束听写并提交为当前对话的用户消息。实时预览不再嵌在 composer footer 内。
- 移动端 AI 问答参考 DeepSeek / 微信的按住说话：点按语音按钮后进入语音模式（composer 显示「按住说话」与切换键盘入口，键盘收起）；按住按钮开始本地听写，底部出现带实时文字、真实声纹与「松手转文字，上滑取消」的录音遮罩；松手后停止采集，遮罩保留并显示「正在转成文字…」，等所有 PCM 与识别器最终结果完成后把文字插回开始听写时的光标位置，退出语音模式回到输入框，由用户确认后发送。上滑松手取消并留在语音模式；空结果提示「没有听到声音」且不修改输入。切回键盘恢复文字输入并保留草稿；模型未安装时先复用既有下载弹层。
- 新 `features/voice-input/` 只拥有设置页与模型下载 sheet；不拥有其它功能的页面。设置入口路由 `app/voice-settings.tsx` 只导出一层屏幕。
- 错误统一走现有 `feedback`（`apps/mobile/src/shared/feedback.ts`）；不要扩散新的 toast/alert 通道。

### D4. 落字：原地预览，结束才转正

- 听写期间识别结果 SHALL 显示在开始听写时的光标位置，以未落字的预览样式随说话更新（浅金高亮 + 光标）。预览不属于已提交内容：不进入 Markdown 值、不触发草稿保存、发送或解析；结束才转正，取消即消失。
- 日记编辑器：新增一组听写命令（`dictationPreview` / `dictationCommit` / `dictationCancel`），复用现有的保存选区与命令通道。首次非空 Preview 在选区插入带 `.dictation-preview` 标记的 `span`（用 `textContent` 显示纯文本，不走 Markdown 渲染）；之后的 Preview 只改这个 `span` 的文本；Commit 去掉预览样式、替换为普通文本节点并提交一次 change/undo；Cancel 移除 `span`。听写期间编辑器只读，其它命令与输入不进入历史。口述里的 `#`、`*`、`[ ]` 按字面保留。
- 一句话记账：听写期间用只读的预览 `Text` 替换 `TextInput`，以同一套预览样式显示文字；结束回写开始听写时的 value/光标，取消恢复原值。听写期间输入被锁定（`editable={false}` / 预览层），避免选区变化。
- AI 问答是例外：听写时文字只出现在语音遮罩里。桌面端结束听写后回填到开始听写时的光标位置，也可点发送按钮直接提交；移动端松手后等待完整转写回填输入框，上滑取消。切回键盘或 AI 未启用时，草稿仍保留在文字输入框。
- 结束后恢复可编辑，保持原有提交动作：编辑器仍需要「完成」，一句话记账仍需「解析」，移动端 AI 问答仍需用户点「发送」；桌面端 AI 问答的结束听写回填草稿，发送按钮是明确的提交手势。预览文本是普通文字，可继续编辑。
- 取消、空结果、权限/模型错误、页面离开或应用进后台都不产生落字；空结果只提示「没有听到声音」。听写期间离开页面取消本次会话（与现有录音离开拦截不同：听写没有需要保存的内容）。若用户需要留存音频，仍用原「插入语音」。

### D5. 模型管理

- 模型首次使用时按需下载，不随安装包。点无模型时的「语音转文字」出现 `VoiceModelSheet`：模型名称、下载约 169 MB（压缩归档约 134 MB）、只在本机识别/不保存音频说明，主按钮「下载并开始听写」。确认开始下载后，说明层可以「收起，后台下载」继续保留在后台；离开设置页/切换入口不中断下载。下载中所有语音按钮原地显示百分比（进度未知时显示省略号），设置页与说明层显示当前下载速率；再次点按可打开说明层看进度或取消下载。说明层关闭不再自动取消下载；用户明确点「取消下载」时才中止并清理临时文件。
- 下载源候选：① HF 镜像 `hf-mirror.com/lorneluo/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05` 的分文件（与官方归档逐文件同 SHA-256，合计约 169 MB，免解压）；② `huggingface.co` 同名分文件；③ `gh-proxy.com` 的官方归档镜像（约 134 MB）；④ 官方 GitHub release 归档。每次下载开始时并发读取各源前 512KB 的真实响应流测持续速度（达到阈值后等 180ms 比较，最多 2.6s；测速文件不落盘，移动端用临时文件并在结束后删除），按速度排序后取最快源；失败时按该顺序回退。文件清单、字节数与 SHA-256 固定在 `infrastructure/voice-input/voice-model-meta.ts`；下载到 cache 临时文件，逐文件校验大小与 SHA-256 后才移入 `Paths.cache/voice-input-models/x-asr-zh-en-480ms-streaming-int8-2026-06-05/`（桌面端对应 Electron cache 目录）。失败/取消清理临时文件，不会把半成品当已安装。选择 cache 也避免进入 iOS iCloud 与 Android 自动备份；系统极低存储下被回收后需重新下载。
- 设置 → 新增「语音转文字」入口（VOICE 分组；无独立设置存储）与模型下载/更新管理页：状态（未下载 / 下载中 / 已就绪 / 错误）、模型名称与版本、安装时间、大小、实时下载速率、下载/取消/重试、重新下载（更新）、删除、只在本机识别说明。下载中离开设置页不会中止；重新进入可继续看到进度。重复点按下载/重复 IPC 调用复用同一个进行中的下载 Promise，不抛「正在下载」错误；桌面 IPC 错误字符串在渲染层去掉 Electron 的 'Error invoking remote method' 前缀。重新下载失败或取消时保留旧模型；成功并校验通过后才替换。删除后下次点入口回到下载说明；不影响已落字的正文。模型目录在应用私有 cache，不进入 ZIP 备份；`deleteAllLocalData` 时一并移除模型目录。
- 状态从磁盘文件/清单推导，不写 `settings` 表，不新增 SQLite 表或备份格式字段；恢复备份到新设备时应天然是「未安装」。
- 模型下载是唯一新增网络请求；听写模型已就绪时必须在断网/飞行模式下可用。`ai.enabled` 既不是听写的前提，也不参与模型状态。

### D6. 入口与视觉接入

- 日记编辑器：在原「插入语音」按钮旁新增「语音转文字」`ToolButton`（图标使用带文本线条的麦克风，和原麦克风区分；这个图标只在这里使用）。AI 问答：`VoiceInputButton` 使用标准麦克风图标并紧邻发送按钮左侧；桌面端点按后输入框展开深色语音面板（仅覆盖输入框，实时文字 + 取消/波形/结束/发送，Esc 取消）；移动端点按后进入「按住说话」语音模式，按住录音、松手完整转写回填输入、上滑取消，录音时底部显示实时文字、真实声纹与手势提示，footer 保留深度思考与切回键盘入口。一句话记账：输入框右侧加同一个标准麦克风按钮。桌面端使用同一组按钮组件，按桌面间距呈现。
- 桌面端账本「一句话记账」按 macOS HIG 做成 scoped 的表单 sheet：560px 上限、28px 内边距、标题与简短说明、`花销描述` 标签、文本区 + 语音按钮、示例 chips、右下角「取消 / 解析」主次按钮；空输入时解析禁用，Cmd/Ctrl+Enter 解析、Esc 关闭，按钮与 chips 有 hover 与按下反馈，文本框自动聚焦。窗口窄于 560px 时随可用宽度收缩。
- 听写激活时隐藏/禁用对应输入区工具栏的其它操作；`DictationBar` 使用现有 `lifeDeep` / `sun` / `onLife` token，听写中的预览使用浅金高亮，不使用新色板或大图。状态细节与文案以评审稿为准（评审稿在临时目录，未进仓库）。
- 仅 `isDesktopShell()` 或原生移动端显示入口；`Platform.OS === 'web' && !isDesktopShell()` 不显示（沿用现有「插入语音」的 Web 限制）。桌面端不能照搬移动底部 Tab/底 sheet，听写条按桌面布局呈现。

### D7. 平台与打包

- 移动端依赖 `@siteed/sherpa-onnx.rn@3.0.0` 的 iOS/Android 预编译原生库（postinstall 从 deeeed/audiolab release 下载）；安装依赖后需重新构建开发客户端，Expo Go 不可用。已更新 `app.json` 的麦克风权限文案（加入语音输入）。
- 桌面端需在 `CHANNELS`、preload 的 `DesktopBridge` 类型与主进程 handler 三处成对新增通道；渲染层用同一 TS 契约。按 `desktop-platform-bridge` 的信任边界执行：只允许受信渲染层请求麦克风与语音服务。
- 不扩大桌面窗口最小宽度要求（既有 1024×720）；听写条在该尺寸仍可达。键盘：Esc 取消听写，Enter/Space 激活按钮的既有语义需在实现时验证。

## Risks / Trade-offs

- **原生兼容性** [Expo 57 / RN 0.86 新架构、Android 16KB 页、iOS 部署目标、Electron 45 的 Node ABI] → 先做最小 POC：用同一个模型跑通 iOS/Android/桌面各一条真实录音，再铺 UI；若 prebuilt 不兼容，用 sherpa-onnx C API 源码构建或更换绑定。
- **内存与耗时** [第三方 iPhone 实测 X-ASR offline int8 峰值约 0.54GB、RTF 0.021；首字约 1 秒] → 原生侧单会话、听写期间不创建第二份 buffer；限制单次听写时长并在到时自动结束；在低端 Android 真机测内存/RTF；必要时用 VAD/分片。
- **准确率与自报数据** [X-ASR 是新模型，技术报告 Coming Soon，官方评测自报；第三方 AISHELL 测试中 SenseVoice CER 更低、首字更快] → POC 以我们自己的中文口语句子测 CER/首字/RTF，保留切换模型的接口（模型清单与 runtime 适配层隔离）；不承诺超过系统听写。
- **下载体积与网络** [直接分文件约 169 MB、归档约 134 MB；源站速度随时段/网络剧烈波动] → 只在用户确认后下载、显示进度与大小、可取消/重试；实现为每次下载前并发实测前 512KB 的真实速度，自动选最快源并按速度回退，逐文件 SHA-256 固定校验。
- **错误/一致性** [WebView contenteditable 的选区与 undo、TextInput 的 selection 在录音期间变化、部分更新顺序] → 听写期间锁定输入区；编辑器用一组听写预览 span 命令管理原地预览；给会话加 id 与过期事件保护；取消/离页统一清理。
- **麦克风冲突** [原「插入语音」在录制，或系统被其它应用占用] → 入口互斥、开始前检查状态、统一 `setAudioModeAsync` 恢复，失败给明确提示。
- **许可与合规** [模型/运行时的开源许可需随应用分发声明；训练数据清单未公开] → 核对 Apache-2.0 文本并加入关于/许可页；保留来源说明；法务确认前不做额外模型捆绑。
- **无移动自动化测试** [已有 `test` 脚本为占位] → 以 `pnpm typecheck`、双端 build、Electron e2e 与真机清单验收；纯状态 reducer 若存在可测路径则补最小单测。

## Migration Plan

1. POC/验收：桌面主进程已用真实模型与 TTS 样本跑通 partial/final；仍需 iOS/Android 真机、Electron 窗口内麦克风与打包验收，并记录 RTF、峰值内存、Android 16KB 页。若移动端原生库不兼容，按失败处理并更换绑定。
2. 移动端：共享控制器与听写条 → 日记编辑器 → AI 问答 → 一句话记账 → 设置/下载。原有「插入语音」保持回归验证。
3. 桌面端：主进程适配与 preload 类型 → 三个入口与听写条 → 设置/模型下载 → 打包验收。
4. 文档：实现后把决策同步进 `docs/PRD_V3.md`、`docs/AI_INTEGRATION_PLAN.md` 的边界说明与 `docs/README.md` 索引；删除临时评审稿（如已归档则更新路径）。
5. 回滚：入口只由 `voice-model` 状态与平台开关控制；若运行时/模型有阻断，隐藏入口即可恢复原流程；模型与听写状态无数据库迁移，用户已插入的文字是普通内容，无需回滚。

## Open Questions

- 下载源固定为 HF 镜像分文件、HuggingFace 分文件、gh-proxy 归档、官方归档；每次下载前并发实测速度自动选最快并回退。若全部源长期不可用，需在后续版本更新下载源清单。
- 是否在后续版本开放 160ms 模型或模型选择器；首期只固定 480ms。
- 是否把「语音转文字」扩展到更多文本输入（评论、搜索、人物字段等）；本次明确不接，后续按需求另开变更。
