import type { ViewStyle } from 'react-native';

/**
 * 桌面端正文的阅读宽度。移动端的单列卡片不能直接拉满宽窗口，
 * 统一在内容层收口，避免每个页面各写一套尺寸。
 */
export const DESKTOP_CONTENT_MAX_WIDTH = 1080;
export const DESKTOP_HEADER_HEIGHT = 52;
export const DESKTOP_SIDEBAR_WIDTH = 220;
export const DESKTOP_SIDEBAR_COLLAPSED_WIDTH = 64;
export const DESKTOP_SECONDARY_RAIL_WIDTH = 248;
export const DESKTOP_READING_MAX_WIDTH = 760;
export const DESKTOP_WINDOW_CONTROLS_WIDTH = 138;

export const desktopContentStyle: ViewStyle = {
  width: '100%',
  maxWidth: DESKTOP_CONTENT_MAX_WIDTH,
  alignSelf: 'center',
};

/** 文章详情、隐私政策等长文本在桌面端使用舒适的阅读栏宽。 */
export const desktopReadingStyle: ViewStyle = {
  width: '100%',
  maxWidth: DESKTOP_READING_MAX_WIDTH,
  alignSelf: 'center',
};

/** 设置、密码本等单列表单在桌面端使用更窄的阅读宽度。 */
export const desktopFormStyle: ViewStyle = {
  width: '100%',
  maxWidth: 760,
  alignSelf: 'center',
};
