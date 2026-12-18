import { useEffect, useMemo, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { configurePdfjs, FilePreviewEmbed } from '@eternalheart/react-file-preview';
import '@eternalheart/react-file-preview/style.css';
import type { SelectedPreviewFile } from './file-preview.types';

configurePdfjs({
  workerSrc: '/pdfjs/pdf.worker.min.mjs',
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/'
});

function parsePreviewFiles(value: string | string[] | undefined): SelectedPreviewFile[] {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SelectedPreviewFile => Boolean(item) && typeof item === 'object'
      && typeof (item as SelectedPreviewFile).name === 'string'
      && typeof (item as SelectedPreviewFile).type === 'string'
      && typeof (item as SelectedPreviewFile).url === 'string');
  } catch {
    return [];
  }
}

function clampIndex(value: string | string[] | undefined, length: number): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number.parseInt(raw ?? '0', 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(length - 1, parsed));
}

export default function FilePreviewWindowScreen() {
  const params = useLocalSearchParams<{ files?: string; index?: string }>();
  const files = useMemo(() => parsePreviewFiles(params.files), [params.files]);
  const [currentIndex, setCurrentIndex] = useState(() => clampIndex(params.index, files.length));

  useEffect(() => {
    setCurrentIndex(clampIndex(params.index, files.length));
  }, [files.length, params.index]);

  const current = files.length ? files[clampIndex(String(currentIndex), files.length)] : null;

  useEffect(() => {
    if (current?.name) document.title = current.name;
  }, [current?.name]);

  if (!files.length) {
    return <View style={styles.empty}><Text style={styles.emptyText}>没有可预览的文件</Text></View>;
  }

  const isMedia = Boolean(current && (current.type.startsWith('image/') || current.type.startsWith('video/')));
  return (
    <View style={styles.screen}>
      <FilePreviewEmbed
        currentIndex={currentIndex}
        files={files.map((file) => ({ name: file.name, type: file.type, url: file.url, size: file.size }))}
        height="100%"
        locale="zh-CN"
        onNavigate={setCurrentIndex}
        showClose={false}
        theme={isMedia ? 'dark' : 'light'}
        width="100%"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, backgroundColor: '#141815' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#141815' },
  emptyText: { color: '#9AA49B', fontSize: 13 }
});
