/**
 * 本地语音模型清单。模型是 X-ASR-zh-en 的 sherpa-onnx 流式 int8 导出：
 * 中英混说、480ms chunk、带标点与大小写；归档约 134 MB，四个文件约 169 MB。
 * 版本、字节数与 SHA-256 必须一起修改；其它模块只依赖这里的常量。
 */
export const VOICE_MODEL = {
  title: 'X-ASR-zh-en',
  version: '2026-06-05',
  folder: 'x-asr-zh-en-480ms-streaming-int8-2026-06-05',
  archiveName: 'sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2',
  archiveUrl:
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2',
  /**
   * 官方 release 在部分网络下很慢/会中断；优先走固定镜像，失败再回退官方源。
   * 两者使用同一归档；最终仍以逐文件 SHA-256 为准，镜像只影响下载速度。
   */
  archiveUrls: [
    'https://gh-proxy.com/https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2',
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05.tar.bz2',
  ],
  /** 官方 release 归档大小。 */
  fallbackBytes: 133895136,
  /** 四个模型文件下载与安装的总大小。 */
  totalBytes: 169227953,
  /** 优先级最高：按文件从 HF 镜像下载；文件同哈希，仍由 sha256 校验兜底。 */
  directFileBaseUrls: [
    'https://hf-mirror.com/lorneluo/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05/resolve/main/',
    'https://huggingface.co/lorneluo/sherpa-onnx-x-asr-480ms-streaming-zipformer-transducer-zh-en-punct-int8-2026-06-05/resolve/main/',
  ],
  files: [
    { name: 'encoder.int8.onnx', bytes: 155278641, sha256: '908596dcc137a73b95be908ca55e88caa1b3dbbe8027c171615f4b0609c5eb1e' },
    { name: 'decoder.onnx', bytes: 11309084, sha256: 'a1cbc9eac2d5e3fb6617a218c67ad6daaa7f4e0fd225f08b2c22ab0413c8c257' },
    { name: 'joiner.int8.onnx', bytes: 2581422, sha256: 'aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3' },
    { name: 'tokens.txt', bytes: 58806, sha256: 'b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c' },
  ],
} as const;

export const VOICE_MODEL_ROOT = 'voice-input-models';
export const VOICE_MODEL_INSTALL_MARKER = 'installed.json';

export interface VoiceModelStatus {
  ready: boolean;
  bytes: number;
  installedAt: string | null;
  version: string | null;
}

export interface VoiceModelDownloadProgress {
  bytesWritten: number;
  totalBytes: number | null;
}

export interface VoiceModelDownloadOptions {
  onProgress?: (progress: VoiceModelDownloadProgress) => void;
  signal?: AbortSignal;
}

export class VoiceModelDownloadCancelledError extends Error {
  constructor() {
    super('已取消下载语音模型');
    this.name = 'VoiceModelDownloadCancelledError';
  }
}
