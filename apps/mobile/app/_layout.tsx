import 'react-native-gesture-handler';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SQLiteProvider } from 'expo-sqlite';
import type { NotificationResponse } from 'expo-notifications';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ReaderProvider } from '@epubjs-react-native/core';
import { FontDisplay, loadAsync as loadFontAsync } from 'expo-font';
import { MaterialSymbols_400Regular } from '@expo-google-fonts/material-symbols/400Regular';
import { colors } from '@still-alive/tokens';
import { AppStateProvider, useAppState } from '../src/application/state/app-state';
import { AiProvider } from '../src/application/ai/ai-provider';
import { VoiceModelProvider } from '../src/application/voice-input/voice-model-provider';
import { ChatHistoryProvider } from '../src/application/ai/chat-history-provider';
import { KnowledgeProvider } from '../src/application/knowledge/knowledge-provider';
import { LanSyncProvider } from '../src/application/lan-sync/lan-sync-provider';
import { migrateDatabase } from '../src/infrastructure/database/sqlite-schema';
import { addBirthdayNotificationResponseListener, getLastBirthdayNotificationResponse } from '../src/infrastructure/notifications/expo-notifications';
import { applyColorTheme } from '../src/shared/theme/app-theme';
import { setHapticsEnabled } from '../src/shared/haptics';
import { AutomaticUpdateChecker } from '../src/features/system/automatic-update-checker';
import { NotificationReminderPrompt } from '../src/application/components/notification-reminder-prompt';
import { LaunchScreen } from '../src/features/onboarding/launch-screen';
import { installGlobalErrorLogging, writePersistentError, writePersistentLog } from '../src/infrastructure/platform/persistent-log';
import { MusicPlayerProvider } from '../src/features/music/music-player-state';
import { AndroidUpdateProvider } from '../src/features/system/android-update-provider';
import { FeedbackProvider } from '../src/application/feedback-provider';
import { MediaLibraryPickerProvider } from '../src/application/components/media-library-picker';
import { DesktopShell } from '../src/application/components/desktop-shell';
import { isDesktopShell } from '../src/infrastructure/platform/desktop/desktop-bridge';

// SymbolView 首次挂载才加载图标字体会触发 Chrome 的 Slow network/fallback 提示。
// 提前用 block 策略加载，避免字体下载期间先用回退字形渲染。
void loadFontAsync({
  MaterialSymbols_400Regular: { uri: MaterialSymbols_400Regular, display: FontDisplay.BLOCK }
});

function isFilePreviewWindow(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('previewWindow') === '1';
}

export default function RootLayout() {
  if (isFilePreviewWindow()) return <FilePreviewWindowRoot />;
  return <MainLayout />;
}

function FilePreviewWindowRoot() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <FeedbackProvider>
        <Stack screenOptions={{ contentStyle: { backgroundColor: 'transparent' }, headerShown: false }} />
      </FeedbackProvider>
    </GestureHandlerRootView>
  );
}

function MainLayout() {
  const router = useRouter();
  const segments = useSegments();
  const route = segments.join('/') || 'index';
  useEffect(() => {
    installGlobalErrorLogging();
    writePersistentLog('INFO', 'app.session.started', { platform: Platform.OS, development: __DEV__ });
    const subscription = AppState.addEventListener('change', (state) => writePersistentLog('INFO', 'app.state.changed', { state }));
    return () => {
      subscription.remove();
      writePersistentLog('INFO', 'app.session.ended');
    };
  }, []);
  useEffect(() => writePersistentLog('INFO', 'navigation.changed', { route }), [route]);
  useEffect(() => {
    const openNotification = (response: NotificationResponse | null) => {
      try {
        const data = response?.notification.request.content.data;
        writePersistentLog('INFO', 'notification.response.received', { data });
        const postId = data?.postId;
        if (typeof postId === 'string' && postId) {
          router.push({ pathname: '/post/[id]', params: { id: postId } });
          return;
        }
        const personId = data?.personId;
        if (typeof personId === 'string' && personId) router.push({ pathname: '/person/[id]', params: { id: personId } });
      } catch (cause) {
        writePersistentError('notification.response.open.failed', cause);
      }
    };
    openNotification(getLastBirthdayNotificationResponse());
    const subscription = addBirthdayNotificationResponseListener(openNotification);
    return () => subscription.remove();
  }, [router]);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <FeedbackProvider>
        <MediaLibraryPickerProvider>
          <SQLiteProvider databaseName="still-alive.db" onInit={initializeDatabase}>
            <AppStateProvider>
              <AiProvider>
                <VoiceModelProvider>
                  <ChatHistoryProvider>
                    <KnowledgeProvider>
                      <LanSyncProvider>
                        <ReaderProvider>
                          <MusicPlayerProvider>
                            <AndroidUpdateProvider>
                              <ThemedNavigator />
                            </AndroidUpdateProvider>
                          </MusicPlayerProvider>
                        </ReaderProvider>
                      </LanSyncProvider>
                    </KnowledgeProvider>
                  </ChatHistoryProvider>
                </VoiceModelProvider>
              </AiProvider>
            </AppStateProvider>
          </SQLiteProvider>
        </MediaLibraryPickerProvider>
      </FeedbackProvider>
    </GestureHandlerRootView>
  );
}

async function initializeDatabase(database: Parameters<typeof migrateDatabase>[0]): Promise<void> {
  writePersistentLog('INFO', 'database.migration.started');
  try {
    await migrateDatabase(database);
    writePersistentLog('INFO', 'database.migration.finished');
  } catch (cause) {
    writePersistentError('database.migration.failed', cause);
    throw cause;
  }
}

function ThemedNavigator() {
  const { preferences, ready } = useAppState();
  const desktop = isDesktopShell();
  const [launchScreenVisible, setLaunchScreenVisible] = useState(!desktop);
  const finishLaunch = useCallback(() => setLaunchScreenVisible(false), []);
  applyColorTheme(preferences.appearanceTheme);
  setHapticsEnabled(!desktop && preferences.hapticsEnabled);
  const navigator = (
    <Stack screenOptions={{ contentStyle: { backgroundColor: colors.paper }, headerShown: false }}>
      <Stack.Screen name="ai" options={{ animation: 'slide_from_bottom', animationDuration: 280, gestureEnabled: false }} />
      <Stack.Screen
        name="music-player"
        options={{ animation: 'slide_from_bottom', animationDuration: 280, gestureDirection: 'vertical', gestureEnabled: true }}
      />
    </Stack>
  );
  return (
    <>
      <StatusBar
       style={launchScreenVisible || preferences.appearanceTheme === 'midnight' ? 'light' : 'dark'}
      />
      {desktop ? <DesktopShell>{navigator}</DesktopShell> : navigator}
      {ready && !launchScreenVisible ? <AutomaticUpdateChecker /> : null}
      {ready && !launchScreenVisible ? <NotificationReminderPrompt /> : null}
      {launchScreenVisible ? <LaunchScreen onFinish={finishLaunch} ready={ready} /> : null}
    </>
  );
}
