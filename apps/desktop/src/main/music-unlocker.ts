import { existsSync } from 'node:fs';
import path from 'node:path';
import type { DesktopMusicUnlockResult } from '@still-alive/types';

interface NativeMusicUnlocker {
  unlock(inputPath: string, outputPath: string): string;
}

let loaded = false;
let native: NativeMusicUnlocker | null = null;

function nativeCandidates(): string[] {
  const candidates: string[] = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'native', 'music-unlocker', 'stillalive_music_unlocker.node'));
  }
  candidates.push(path.resolve(__dirname, '../../native/music-unlocker/bin/stillalive_music_unlocker.node'));
  return candidates;
}

function loadNativeUnlocker(): NativeMusicUnlocker {
  if (loaded) {
    if (!native) throw new Error('桌面音乐解锁组件不可用，请先构建原生绑定');
    return native;
  }
  loaded = true;
  for (const candidate of nativeCandidates()) {
    if (!existsSync(candidate)) continue;
    try {
      const module = require(candidate) as NativeMusicUnlocker;
      if (typeof module.unlock === 'function') {
        native = module;
        return module;
      }
    } catch {
      // 尝试下一个候选路径；最终由错误提示用户重新构建。
    }
  }
  throw new Error('桌面音乐解锁组件不可用，请先构建原生绑定');
}

interface RawUnlockMetadata {
  extension: string;
  mime_type: string;
  size_bytes: number;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  cover_mime_type?: string | null;
  cover_path?: string | null;
}

export function unlockDesktopMusic(inputPath: string, outputPath: string): DesktopMusicUnlockResult {
  const module = loadNativeUnlocker();
  const metadata = JSON.parse(module.unlock(inputPath, outputPath)) as RawUnlockMetadata;
  return {
    extension: metadata.extension,
    mimeType: metadata.mime_type,
    sizeBytes: metadata.size_bytes,
    title: metadata.title ?? null,
    artist: metadata.artist ?? null,
    album: metadata.album ?? null,
    coverMimeType: metadata.cover_mime_type ?? null,
    coverPath: metadata.cover_path ?? null
  };
}
