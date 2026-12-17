export function buildTrustedPrefixes(appOrigin: string, devServerUrl: string | null): string[] {
  const prefixes = [`${appOrigin.replace(/\/+$/, '')}/`];
  if (devServerUrl) prefixes.push(devServerUrl.endsWith('/') ? devServerUrl : `${devServerUrl}/`);
  return prefixes;
}

export function isTrustedRendererUrl(url: string, allowedPrefixes: readonly string[]): boolean {
  return allowedPrefixes.some((prefix) => url.startsWith(prefix));
}
