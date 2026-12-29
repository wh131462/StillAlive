import { writePersistentError, type LogDetails } from '../../infrastructure/platform/persistent-log';

const READABLE_ERROR_RULES: Array<{ pattern: RegExp; message: string }> = [
  {
    pattern: /\b(EHOSTUNREACH|ENETUNREACH)\b|No route to host|Host is down|Network is unreachable/i,
    message: '无法访问对方设备，请确认对方已开启互联，且与本机处于同一局域网。',
  },
  {
    pattern: /\bECONNREFUSED\b|Connection refused/i,
    message: '对方未开启互联，或端口不正确，请确认后重试。',
  },
  {
    pattern: /\bETIMEDOUT\b|Operation timed out|timed out/i,
    message: '连接超时，请确认对方已开启互联，且与本机处于同一局域网。',
  },
  {
    pattern: /\b(ECONNRESET|ECONNABORTED|EPIPE)\b|Connection reset|Broken pipe/i,
    message: '连接被中断，请稍后重试。',
  },
  {
    pattern: /\bEADDRINUSE\b|Address already in use/i,
    message: '端口已被占用，请更换端口后重试。',
  },
  {
    pattern: /\b(EADDRNOTAVAIL|ENOTFOUND|EAI_AGAIN)\b|Cannot assign requested address/i,
    message: '地址无效或无法访问，请检查 IP 地址和端口。',
  },
  {
    pattern: /\bEACCES\b|Permission denied/i,
    message: '没有权限使用该网络，请检查系统设置。',
  },
];

const TECHNICAL_ERROR_PATTERN = /Error invoking remote method|^Error:|Exception|\berrno\b|\bsocket\b|\bstack\b|TypeError|ReferenceError/i;

function stripTechnicalPrefix(message: string): string {
  return message
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^(?:Error:\s*)+/i, '')
    .trim();
}

export function readableLanError(cause: unknown, fallback: string): string {
  const raw = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
  const matched = READABLE_ERROR_RULES.find((rule) => rule.pattern.test(raw));
  if (matched) return matched.message;
  const message = stripTechnicalPrefix(raw);
  if (message && message.length <= 160 && /[\u4e00-\u9fff]/u.test(message) && !TECHNICAL_ERROR_PATTERN.test(message)) {
    return message;
  }
  return fallback;
}

export function reportLanError(event: string, cause: unknown, fallback: string, details: LogDetails = {}): string {
  writePersistentError(event, cause, details);
  return readableLanError(cause, fallback);
}
