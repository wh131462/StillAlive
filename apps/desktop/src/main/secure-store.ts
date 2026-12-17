import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';

function encryptionAvailable(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  if (process.platform === 'linux') {
    try {
      if (safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * 使用 Electron safeStorage 把敏感值加密后保存在用户数据目录下。
 * 明文从不落盘；加密密钥由系统钥匙串/凭据管理器持有。
 */
export class SecureStoreService {
  private entries: Record<string, string> = {};

  constructor(private readonly filePath: string) {
    this.load();
  }

  isAvailable(): boolean {
    return encryptionAvailable();
  }

  get(key: string): string | null {
    if (typeof key !== 'string' || key.length === 0 || key.length > 512) throw new Error('无效的密钥名');
    const encrypted = this.entries[key];
    if (encrypted === undefined) return null;
    if (!encryptionAvailable()) throw new Error('系统安全存储当前不可用');
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  }

  set(key: string, value: string): void {
    if (typeof key !== 'string' || key.length === 0 || key.length > 512) throw new Error('无效的密钥名');
    if (!encryptionAvailable()) throw new Error('系统安全存储当前不可用，无法保存敏感信息');
    this.entries[key] = safeStorage.encryptString(value).toString('base64');
    this.save();
  }

  delete(key: string): void {
    if (typeof key !== 'string' || key.length === 0 || key.length > 512) throw new Error('无效的密钥名');
    if (!(key in this.entries)) return;
    delete this.entries[key];
    this.save();
  }

  private load(): void {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        this.entries = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === 'string')) as Record<string, string>;
      }
    } catch {
      this.entries = {};
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.entries), { mode: 0o600 });
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Windows 上不适用 POSIX 权限位。
    }
  }
}
