import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      'react-native': new URL('./tests/mocks/react-native.ts', import.meta.url).pathname,
      'expo-file-system': new URL('./tests/mocks/expo-file-system.ts', import.meta.url).pathname,
      'expo-crypto': new URL('./tests/mocks/empty.ts', import.meta.url).pathname,
      'expo-modules-core': new URL('./tests/mocks/expo-modules-core.ts', import.meta.url).pathname,
    },
  },
});
