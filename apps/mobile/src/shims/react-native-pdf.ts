export {};

// react-native-pdf 只有原生实现；桌面端使用 pdfjs-dist，`book-reader-view` 中的
// 可选 require 依赖这里的抛错走 catch 分支。
throw new Error('react-native-pdf 仅支持移动端原生平台');
