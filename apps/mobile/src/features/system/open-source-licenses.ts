export interface OpenSourceLicenseGroup {
  license: string;
  components: readonly string[];
  sources?: readonly string[];
}

/**
 * 应用直接使用的开源组件。分组与许可证名称取自当前安装包的 license 字段；
 * 原生内置组件按实际分发库补充，传递依赖遵循各自发行包中的许可证。
 */
export const OPEN_SOURCE_LICENSES: readonly OpenSourceLicenseGroup[] = [
  {
    license: 'MIT',
    components: [
      '@epubjs-react-native/core',
      '@eternalheart/react-file-preview',
      '@expo/dom-webview',
      '@noble/hashes',
      '@react-native-masked-view/masked-view',
      '@siteed/sherpa-onnx.rn',
      '@xmldom/xmldom',
      'buffer',
      'electron',
      'expo',
      'expo-asset',
      'expo-audio',
      'expo-battery',
      'expo-blur',
      'expo-build-properties',
      'expo-clipboard',
      'expo-constants',
      'expo-crypto',
      'expo-document-picker',
      'expo-file-system',
      'expo-font',
      'expo-haptics',
      'expo-image',
      'expo-image-picker',
      'expo-location',
      'expo-media-library',
      'expo-modules-autolinking',
      'expo-modules-core',
      'expo-notifications',
      'expo-router',
      'expo-screen-capture',
      'expo-secure-store',
      'expo-sharing',
      'expo-sqlite',
      'expo-status-bar',
      'expo-symbols',
      'expo-system-ui',
      'expo-video',
      'fflate',
      'marked',
      'react',
      'react-dom',
      'react-native',
      'react-native-blob-util',
      'react-native-gesture-handler',
      'react-native-pdf',
      'react-native-safe-area-context',
      'react-native-svg',
      'react-native-view-shot',
      'react-native-web',
      'react-native-webview',
      'react-native-worklets',
      'rebook',
      'turndown',
      'turndown-plugin-gfm',
      'tyme4ts',
    ],
  },
  {
    license: 'Apache-2.0',
    components: [
      'pdfjs-dist',
      'sherpa-onnx',
      'sherpa-onnx-node',
      'X-ASR-zh-en 语音模型',
    ],
    sources: [
      'sherpa-onnx · github.com/k2-fsa/sherpa-onnx',
      'X-ASR · github.com/Gilgamesh-J/X-ASR',
    ],
  },
  {
    license: 'MIT AND Apache-2.0',
    components: ['@expo-google-fonts/material-symbols'],
  },
  {
    license: '(MPL-2.0 OR Apache-2.0)',
    components: ['dompurify'],
  },
  {
    license: 'BSD-2-Clause',
    components: ['epubjs'],
  },
  {
    license: 'Bouncy Castle Licence',
    components: ['org.bouncycastle:bcprov-jdk18on'],
  },
];
