import { forwardRef } from 'react';
import type { ReaderSurfaceHandle } from './book-reader';
import type { BookReaderProps } from './book-reader-view';

// 原生端不会进入这个分支；.web.tsx 文件提供实际的桌面阅读器。
export const DesktopBookReader = forwardRef<ReaderSurfaceHandle, BookReaderProps>(function DesktopBookReader() {
  return null;
});
