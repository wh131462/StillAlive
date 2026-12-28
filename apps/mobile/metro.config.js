const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const avifShim = path.resolve(__dirname, 'src/shims/jsquash-avif.ts');
const pdfShim = path.resolve(__dirname, 'src/shims/react-native-pdf.ts');
const desktopPlatformRoot = path.resolve(__dirname, 'src/infrastructure/platform/desktop');

const originalGetModulesRunBeforeMainModule = config.serializer.getModulesRunBeforeMainModule;
config.serializer.getModulesRunBeforeMainModule = (entryFilePath) => {
  const modules = originalGetModulesRunBeforeMainModule ? originalGetModulesRunBeforeMainModule(entryFilePath) : [];
  if (process.env.STILL_ALIVE_DESKTOP_WEB !== '1') return modules;
  // Expo 57 的 web 导出仍会把 React Native 的 InitializeCore 放进 prelude，
  // 它要求原生 bridge 配置，在 Electron WebView 中必然抛出。
  return modules.filter((filePath) => !filePath.replace(/\\/g, '/').endsWith('/Libraries/Core/InitializeCore.js'));
};
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@jsquash/avif') return { filePath: avifShim, type: 'sourceFile' };
  if (platform === 'web') {
    if (process.env.STILL_ALIVE_DESKTOP_WEB === '1' && moduleName === 'react-native-pdf') {
      return { filePath: pdfShim, type: 'sourceFile' };
    }
    if (moduleName === 'expo-sqlite') return { filePath: path.join(desktopPlatformRoot, 'expo-sqlite.web.tsx'), type: 'sourceFile' };
    if (moduleName === 'expo-secure-store') return { filePath: path.join(desktopPlatformRoot, 'expo-secure-store.web.ts'), type: 'sourceFile' };
    if (moduleName === 'expo-screen-capture') return { filePath: path.join(desktopPlatformRoot, 'expo-screen-capture.web.ts'), type: 'sourceFile' };
    if (moduleName === 'expo-notifications') return { filePath: path.join(desktopPlatformRoot, 'expo-notifications.web.ts'), type: 'sourceFile' };
    if (moduleName === 'expo-document-picker') return { filePath: path.join(desktopPlatformRoot, 'expo-document-picker.web.ts'), type: 'sourceFile' };
    if (moduleName === 'expo-battery') return { filePath: path.join(desktopPlatformRoot, 'expo-battery.web.ts'), type: 'sourceFile' };
    if (moduleName === 'expo-clipboard') return { filePath: path.join(desktopPlatformRoot, 'expo-clipboard.web.ts'), type: 'sourceFile' };
    if (moduleName === 'expo-file-system/legacy') return { filePath: path.join(desktopPlatformRoot, 'expo-file-system-legacy.web.ts'), type: 'sourceFile' };
    if (moduleName === 'expo-file-system') return { filePath: path.join(desktopPlatformRoot, 'expo-file-system.web.ts'), type: 'sourceFile' };
  }
  const resolved = context.resolveRequest(context, moduleName, platform);
  // tslib@2.3.0 的 exports.import 指向 modules/index.js，其 `import tslib from '../tslib.js'`
  // 经 Metro/Babel 转换后会读取 tslib.default.__extends；但 tslib.js 标记了 __esModule 却无 default 导出。
  if (resolved?.type === 'sourceFile' && /[\\/]tslib[\\/]modules[\\/]index\.js$/u.test(resolved.filePath)) {
    const packageRoot = path.resolve(path.dirname(resolved.filePath), '..');
    const es6Entry = [path.join(packageRoot, 'tslib.es6.mjs'), path.join(packageRoot, 'tslib.es6.js')].find((candidate) => fs.existsSync(candidate));
    if (es6Entry) return { filePath: es6Entry, type: 'sourceFile' };
  }
  return resolved;
};

module.exports = config;
