import { describe, expect, it } from 'vitest';
import { buildTrustedPrefixes, isTrustedRendererUrl } from '../src/main/trust';

describe('renderer trust boundary', () => {
  it('accepts only the application origin and the configured dev server', () => {
    const prefixes = buildTrustedPrefixes('app://stillalive', 'http://localhost:8081');
    expect(isTrustedRendererUrl('app://stillalive/index.html', prefixes)).toBe(true);
    expect(isTrustedRendererUrl('http://localhost:8081/', prefixes)).toBe(true);
    expect(isTrustedRendererUrl('app://stillalive.evil.example/index.html', prefixes)).toBe(false);
    expect(isTrustedRendererUrl('http://localhost:80811/', prefixes)).toBe(false);
    expect(isTrustedRendererUrl('https://example.com/', prefixes)).toBe(false);
  });

  it('accepts the app origin when no dev server is configured', () => {
    const prefixes = buildTrustedPrefixes('app://stillalive', null);
    expect(prefixes).toEqual(['app://stillalive/']);
    expect(isTrustedRendererUrl('http://localhost:8081/', prefixes)).toBe(false);
  });
});
