# Proposal

## Why

写字、问 AI、记账时，键盘输入仍是主要方式；现有的「插入语音」只保留音频，不能把说出的内容变成可编辑的文字。用户已确认在移动端和桌面端使用本地流式 ASR，把口述直接转成可修改的文字，进入当前已有的记录、对话与账本输入流程。

## What Changes

- 新增「语音转文字」：在支持的文字入口点按后开始听写，说话过程中在本机把识别文本以未落字预览显示在开始听写时的光标位置；结束后转成普通文字。
- 使用 sherpa-onnx 运行时和 X-ASR-zh-en 流式 int8 模型（480ms chunk，带标点、中英混合）。模型下载完成后全程离线，不经过任何云端 AI 或服务端。
- 首批覆盖三个入口：日记编辑器、AI 问答输入、一句话记账；移动端与桌面端都覆盖。原「插入语音」保留不变，听写默认不保存音频。
- 新增「语音转文字」设置页：显示模型状态与大小，下载或删除模型；首次从麦克风入口使用时也可以开始下载。
- 移动端通过 `@siteed/sherpa-onnx.rn` 的原生库推理，并用 `expo-audio` 的 PCM 流采集；桌面端由 Electron 主进程用 `sherpa-onnx-node` 推理，渲染层用 `getUserMedia` + `AudioContext` 采集和展示。模型文件与听写状态不进入备份，不新增数据库表或备份字段。
- 同步更新 UI 设计稿与相关方案文档；不新增云端能力。

## Capabilities

### New Capabilities

- `local-voice-input`: 本地语音输入能力，包括模型下载与就绪状态、麦克风与流式识别、听写条、文字落字、取消与错误边界、入口覆盖与隐私约束。

### Modified Capabilities

## Impact

- 移动端：日记编辑器、AI 问答、账本「一句话记账」、设置页；新增 `application/voice-input` 与 `infrastructure/voice-input`；引入 `@siteed/sherpa-onnx.rn@3.0.0`。
- 桌面端：Electron 主进程与 preload/IPC 新增语音推理通道；编辑器、AI 问答、一句话记账与设置页复用同一套入口与听写条。
- 依赖与资源：`@siteed/sherpa-onnx.rn@3.0.0`（移动端）与 `sherpa-onnx-node@2.0.4`（桌面端）；约 169 MB（压缩归档约 134 MB）的 X-ASR-zh-en 流式 int8 模型（首次使用时下载，不进安装包、不进备份）。
- 文档：本次 OpenSpec 变更与临时 UI 设计稿；实现后同步 PRD 与 AI 集成方案中的相关边界说明。
