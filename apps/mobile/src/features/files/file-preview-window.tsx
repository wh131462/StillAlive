import { StyleSheet, Text, View } from 'react-native';

export default function FilePreviewWindowFallback() {
  return <View style={styles.root}><Text style={styles.text}>文件预览窗口仅在桌面端可用</Text></View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: 13, color: '#666C63' }
});
