// 截屏保护属于移动端专属能力；桌面端直接使用系统窗口，
// 不需要也不应调用原生截屏拦截 API。
export function usePreventScreenCapture(_key?: string): void {}

export async function enableAppSwitcherProtectionAsync(_privacyLevel?: number): Promise<void> {}

export async function disableAppSwitcherProtectionAsync(): Promise<void> {}

export async function preventScreenCaptureAsync(_key?: string): Promise<void> {}

export async function allowScreenCaptureAsync(_key?: string): Promise<void> {}
