import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
let cached: Promise<string[]> | null = null;

function dedupeSort(names: string[]): string[] {
  return [...new Set(names.map((name) => name.trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right));
}

async function run(command: string, args: string[], timeout = 20_000): Promise<string> {
  const result = await execFileAsync(command, args, { timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  return String(result.stdout ?? '');
}

async function listWithFontconfig(): Promise<string[]> {
  const output = await run('fc-list', [':', 'family']);
  return output.split(/\r?\n/u).flatMap((line) => line.split(','));
}

async function listOnMac(): Promise<string[]> {
  try {
    const output = await run('/usr/sbin/system_profiler', ['SPFontsDataType', '-json'], 25_000);
    const parsed = JSON.parse(output) as { SPFontsDataType?: Array<{ typefaces?: Array<{ family?: string }> }> };
    return (parsed.SPFontsDataType ?? []).flatMap((entry) => (entry.typefaces ?? []).map((typeface) => typeface.family ?? ''));
  } catch {
    return [];
  }
}

async function listOnWindows(): Promise<string[]> {
  const script = "Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name }";
  return (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])).split(/\r?\n/u);
}

async function listSystemFontsUncached(): Promise<string[]> {
  try {
    if (process.platform === 'darwin') {
      try {
        const fromFontconfig = await listWithFontconfig();
        if (fromFontconfig.length) return dedupeSort(fromFontconfig);
      } catch {
        // Homebrew fontconfig is optional on macOS.
      }
      const fromProfiler = await listOnMac();
      if (fromProfiler.length) return dedupeSort(fromProfiler);
      return ['PingFang SC', 'Songti SC', 'Hiragino Sans GB', 'Georgia', 'Helvetica Neue'].sort((a, b) => a.localeCompare(b));
    }
    if (process.platform === 'win32') return dedupeSort(await listOnWindows());
    return dedupeSort(await listWithFontconfig());
  } catch {
    return [];
  }
}

export function listSystemFonts(): Promise<string[]> {
  if (!cached) cached = listSystemFontsUncached().catch(() => []);
  return cached;
}
