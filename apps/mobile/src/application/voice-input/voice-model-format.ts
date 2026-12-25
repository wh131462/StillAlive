export function formatDownloadSpeed(bytesPerSecond: number | null): string | null {
  if (bytesPerSecond === null || !Number.isFinite(bytesPerSecond) || bytesPerSecond < 0) return null;
  if (bytesPerSecond >= 1_000_000) return `${(bytesPerSecond / 1_000_000).toFixed(1)} MB/s`;
  if (bytesPerSecond >= 1_000) return `${Math.max(1, Math.round(bytesPerSecond / 1_000))} KB/s`;
  return `${Math.round(bytesPerSecond)} B/s`;
}
