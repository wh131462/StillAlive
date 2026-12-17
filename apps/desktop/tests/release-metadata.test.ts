import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(desktopRoot, '../..');
const latest = JSON.parse(readFileSync(path.join(root, 'release/latest.json'), 'utf8'));

describe('desktop release metadata', () => {
  it('publishes per-platform downloads in the shared latest.json', () => {
    expect(latest.desktop?.versionName).toBe(latest.versionName);
    expect(latest.desktop?.releaseUrl).toContain(`/releases/tag/v${latest.versionName}`);
    expect(latest.desktop?.downloads?.['darwin-arm64']).toMatch(/StillAlive-.*-mac-arm64\.dmg$/u);
    expect(latest.desktop?.downloads?.['darwin-x64']).toMatch(/StillAlive-.*-mac-x64\.dmg$/u);
    expect(latest.desktop?.downloads?.['win32-x64']).toMatch(/StillAlive-.*-win-x64\.exe$/u);
    expect(latest.desktop?.downloads?.['linux-x64']).toMatch(/StillAlive-.*-linux-x64\.AppImage$/u);
  });

  it('adds unsigned macOS installation instructions to the GitHub release notes', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'stillalive-release-notes-'));
    try {
      const output = path.join(directory, 'notes.md');
      execFileSync(process.execPath, [path.join(root, 'scripts/release-notes.mjs'), output], { cwd: root });
      const notes = readFileSync(output, 'utf8');
      expect(notes).toContain('sudo spctl --master-disable');
      expect(notes).toContain('任何来源');
      expect(notes).toContain('xattr -dr com.apple.quarantine');
      expect(notes).toContain('| 平台 | 下载 |');
      expect(notes).toContain('| macOS（Apple 芯片） | [DMG](');
      expect(notes).toMatch(/StillAlive-.*-mac-arm64\.dmg/u);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
