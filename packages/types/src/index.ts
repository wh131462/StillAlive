export type DayKey = `${number}-${number}-${number}`;
export type LedgerTransactionType = 'expense' | 'income';

export interface LedgerTransaction {
  id: string;
  type: LedgerTransactionType;
  amountCents: number;
  category: string;
  dayKey: DayKey;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export type BirthdayCalendar = 'solar' | 'lunar';
export type BirthdayReminderMode = BirthdayCalendar | 'both';
export type BuiltInTagSystem = 'mbti' | 'constellation' | 'zodiac' | 'custom';
export type Gender = 'female' | 'male' | 'other';
export type AppThemeId = 'moss' | 'sand' | 'midnight';
export type NameStyleId = 'fresh' | 'journal' | 'sunlit' | 'colorful' | 'iridescent' | 'quiet' | 'mono' | 'ember' | 'brush' | 'poem' | 'petal' | 'neon';
export const PROFILE_COLLECTION_FIELDS = ['name', 'nickname', 'bio', 'gender', 'birthday', 'mbti', 'customTags', 'contacts', 'customFields', 'importantDates'] as const;
export type ProfileCollectionField = typeof PROFILE_COLLECTION_FIELDS[number];
export const PERSON_CUSTOM_FIELD_VALUE_MAX_LENGTH = 2000;
export type ProfileCollectionRequestStatus = 'pending' | 'consumed';
export type MusicCollectionTargetType = 'self' | 'person';
export type MusicPlaybackMode = 'list' | 'shuffle' | 'single';
export type MusicQuality = 'SQ' | 'HQ';
export type BookFormat = 'pdf' | 'epub' | 'mobi' | 'txt' | 'html' | 'fb2' | 'azw' | 'azw3';
export type BookParseStatus = 'ready' | 'protected' | 'unsupported' | 'failed';
export type BookLocationType = 'epub-cfi' | 'reflow-cfi' | 'pdf-page' | 'manual';
export type ReaderTheme = 'paper' | 'warm' | 'green' | 'night';
export type ReaderFontFamily = 'serif' | 'sans';
export type ReaderFlow = 'paginated' | 'scrolled';
export type ReaderSpread = 'single' | 'double';
export type ReaderPageTurnMode = 'curl' | 'slide' | 'scroll';
export type PersonRelationshipKind = 'parent' | 'child' | 'partner' | 'sibling' | 'other';
export type PersonRelationshipNodeKind = 'self' | 'person' | 'placeholder';
export type PersonPrivacyMode = 'normal' | 'private';

export interface ReaderTocItem {
  href: string;
  label: string;
  depth: number;
}

export interface ReadingPreferences {
  theme: ReaderTheme;
  showStatusBar: boolean;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  firstLineIndent: boolean;
  pageMargin: number;
  fontFamily: ReaderFontFamily;
  fontName: string | null;
  flow: ReaderFlow;
  spread?: ReaderSpread;
  pageTurnMode?: ReaderPageTurnMode;
  pdfScale: number;
  pdfHorizontal: boolean;
  pdfThemeEnabled: boolean;
}

export interface Birthday {
  calendar: BirthdayCalendar;
  year: number;
  month: number;
  day: number;
  isLeapMonth: boolean;
  reminderMode: BirthdayReminderMode;
  reminderEnabled: boolean;
  reminderHour: number | null;
  reminderMinute: number | null;
}

export interface CheckIn {
  id: string;
  dayKey: DayKey;
  city: string | null;
  createdAt: string;
}

export interface PostComment {
  id: string;
  body: string;
  mediaIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Post {
  id: string;
  dayKey: DayKey;
  bodyMarkdown: string;
  comments: PostComment[];
  locationName: string | null;
  pinned: boolean;
  liked: boolean;
  likedUpdatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Person {
  id: string;
  name: string;
  nickname: string;
  bio: string | null;
  avatarMediaId: string | null;
  gender: Gender | null;
  relationToMe: string | null;
  impression: string | null;
  birthday: Birthday | null;
  contacts: PersonContact[];
  customFields: Record<string, string>;
  importantDates: PersonImportantDate[];
  privacyMode: PersonPrivacyMode;
  memoryEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PersonImportantDate {
  id: string;
  name: string;
  date: string;
  note: string | null;
  reminderEnabled: boolean;
}

export interface PersonEvent {
  id: string;
  personId: string;
  title: string;
  description: string | null;
  timeText: string | null;
  participantIds: string[];
  pinned: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PersonContact {
  id: string;
  type: string;
  value: string;
}

export interface PersonRelationship {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: PersonRelationshipKind;
  createdAt: string;
  updatedAt: string;
}

export interface PersonRelationshipNode {
  id: string;
  kind: PersonRelationshipNodeKind;
  personId: string | null;
  label: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileCollectionRequest {
  id: string;
  personId: string;
  fields: ProfileCollectionField[];
  tagMap: Record<string, string>;
  expiresAt: string;
  status: ProfileCollectionRequestStatus;
  invitationUrl?: string | null;
  createdAt: string;
  consumedAt: string | null;
}

export interface TagSystemSetting {
  system: BuiltInTagSystem;
  enabled: boolean;
  sortOrder: number;
}

export interface TagDefinition {
  id: string;
  name: string;
  normalizedName: string;
  groupId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TagGroup {
  id: string;
  name: string;
  kind: 'group';
  createdAt: string;
  updatedAt: string;
}

export interface PersonTagAssignment {
  personId: string;
  kind: 'mbti' | 'custom';
  value: string;
}

export interface PersonBook {
  personId: string;
  bookId: string;
  createdAt: string;
}

export interface PersonAlbum {
  id: string;
  personId: string | null;
  name: string;
  coverMediaId: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AlbumMedia {
  albumId: string;
  mediaId: string;
  sortOrder: number;
  addedAt: string;
}

export interface BirthdayNotificationPreferences {
  enabled: boolean;
  reminderHour: number;
  reminderMinute: number;
  lastError: string | null;
}

export interface BirthdayNotificationSchedule {
  id: string;
  personId: string;
  eventType: 'advance' | 'today' | 'important-date';
  birthdayDayKey: DayKey;
  importantDateId: string | null;
  scheduledAt: string;
  platformIdentifier: string;
}

export interface Media {
  id: string;
  localPath: string;
  /**
   * Original picker URI kept only for the active import operation. It is
   * intentionally omitted by database mappers and backup serializers.
   */
  importSourceUri?: string | null;
  mimeType: string;
  width: number | null;
  height: number | null;
  checksum: string;
  createdAt: string;
  kind?: 'image' | 'video' | 'audio' | 'book';
  originalName?: string | null;
  sizeBytes?: number | null;
}

export interface MusicTrack {
  id: string;
  mediaId: string;
  coverMediaId: string | null;
  title: string;
  artist: string | null;
  album: string | null;
  durationMs: number | null;
  quality: MusicQuality | null;
  playCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MusicCollectionEntry {
  trackId: string;
  targetType: MusicCollectionTargetType;
  targetId: string | null;
  createdAt: string;
}

export interface MusicPlaylist {
  id: string;
  name: string;
  coverMediaId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MusicPlaylistEntry {
  playlistId: string;
  trackId: string;
  addedAt: string;
}

export interface BookList {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface BookListEntry {
  listId: string;
  bookId: string;
  addedAt: string;
}

export interface MusicPlaybackPreferences {
  mode: MusicPlaybackMode;
  miniPlayerX: number;
  miniPlayerY: number;
}

export interface Book {
  id: string;
  fileMediaId: string;
  coverMediaId: string | null;
  title: string;
  author: string | null;
  format: BookFormat;
  parseStatus: BookParseStatus;
  parseMessage: string | null;
  progress: number;
  lastReadAt: string | null;
  location: string | null;
  locationType?: BookLocationType | null;
  chapterHref?: string | null;
  chapterTitle?: string | null;
  engineVersion?: string | null;
  pageCount?: number | null;
  chapterCache?: ReaderTocItem[];
  createdAt: string;
  updatedAt: string;
}

export interface BookExcerpt {
  id: string;
  bookId: string | null;
  bookTitle?: string | null;
  text: string;
  location: string | null;
  note: string | null;
  locationType?: BookLocationType | null;
  chapterTitle?: string | null;
  contextBefore?: string | null;
  contextAfter?: string | null;
  sourceKind?: 'selection' | 'manual';
  createdAt: string;
}

export interface ReadingNoteSource {
  postId: string;
  bookId: string | null;
  excerptIds: string[];
  quoteSnapshots: Array<{ bookTitle: string; text: string; location: string | null }>;
}

export interface Draft {
  id: string;
  dayKey: DayKey;
  bodyMarkdown: string;
  updatedAt: string;
}

export type DesktopSqlParam = string | number | boolean | null | Uint8Array;

export interface DesktopSqlRunResult {
  changes: number;
  lastInsertRowId: number;
}

export interface DesktopSqlValueRow {
  [column: string]: unknown;
}

export interface DesktopSqliteBridge {
  open(databaseName: string): Promise<{ path: string; sqliteVersion: string }>;
  close(): Promise<void>;
  run(sql: string, params: DesktopSqlParam[]): Promise<DesktopSqlRunResult>;
  get(sql: string, params: DesktopSqlParam[]): Promise<DesktopSqlValueRow | null>;
  all(sql: string, params: DesktopSqlParam[]): Promise<DesktopSqlValueRow[]>;
  exec(sql: string): Promise<void>;
}

export interface DesktopPaths {
  document: string;
  cache: string;
}

export interface DesktopFileStat {
  exists: boolean;
  isDirectory: boolean;
  size: number;
  modificationTime: number;
  creationTime: number;
}

export interface DesktopDirectoryEntry {
  uri: string;
  name: string;
  isDirectory: boolean;
}

export interface DesktopFileHandleInfo {
  id: number;
  size: number;
}

export interface DesktopFsBridge {
  stat(uri: string): DesktopFileStat;
  list(uri: string): DesktopDirectoryEntry[];
  mkdir(uri: string, options?: { intermediates?: boolean; idempotent?: boolean }): void;
  remove(uri: string, options?: { recursive?: boolean; idempotent?: boolean }): void;
  copy(fromUri: string, toUri: string, options?: { overwrite?: boolean }): void;
  move(fromUri: string, toUri: string, options?: { overwrite?: boolean }): void;
  rename(uri: string, newName: string): string;
  createFile(uri: string, options?: { intermediates?: boolean; overwrite?: boolean }): void;
  write(uri: string, data: string | Uint8Array, options?: { append?: boolean; encoding?: 'utf8' | 'base64' }): void;
  readText(uri: string): Promise<string>;
  readTextSync(uri: string): string;
  readBase64(uri: string): Promise<string>;
  readBase64Sync(uri: string): string;
  readBytes(uri: string): Promise<Uint8Array>;
  readBytesSync(uri: string): Uint8Array;
  md5(uri: string): string;
  openHandle(uri: string, mode: 'r' | 'rw' | 'w' | 'wa' | 'wt'): DesktopFileHandleInfo;
  handleRead(handleId: number, length: number): { bytes: Uint8Array; offset: number };
  handleWrite(handleId: number, bytes: Uint8Array): { offset: number };
  handleSeek(handleId: number, offset: number): void;
  handleClose(handleId: number): void;
}

export interface DesktopAppInfo {
  version: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  platform: 'darwin' | 'win32' | 'linux' | string;
}

export interface DesktopDialogFileFilter {
  name: string;
  extensions: string[];
}

export interface DesktopPickFilesOptions {
  title?: string;
  filters?: DesktopDialogFileFilter[];
  multiple?: boolean;
}

export interface DesktopPickedFile {
  name: string;
  uri: string;
  size: number;
}

export interface DesktopPickFilesResult {
  canceled: boolean;
  files: DesktopPickedFile[];
}

export interface DesktopPickDirectoryOptions {
  title?: string;
  filters?: DesktopDialogFileFilter[];
}

export type DesktopPickDirectoryResult = DesktopPickFilesResult;

export interface DesktopSaveFileOptions {
  title?: string;
  defaultName?: string;
  filters?: DesktopDialogFileFilter[];
  sourceUri: string;
}

export interface DesktopSaveFileResult {
  canceled: boolean;
  filePath?: string;
}

export interface DesktopDialogBridge {
  pickFiles(options?: DesktopPickFilesOptions): Promise<DesktopPickFilesResult>;
  pickDirectory(options?: DesktopPickDirectoryOptions): Promise<DesktopPickDirectoryResult>;
  saveFile(options: DesktopSaveFileOptions): Promise<DesktopSaveFileResult>;
}

export interface DesktopSecureStoreBridge {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  isAvailable(): Promise<boolean>;
  canUseBiometricAuthentication(): boolean;
}

export type DesktopNotificationPermission = 'granted' | 'denied' | 'undetermined';

export interface DesktopNotificationInput {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  triggerAt: number;
}

export interface DesktopScheduledNotification {
  identifier: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  triggerAt: number;
}

export interface DesktopNotificationBridge {
  getPermission(): Promise<DesktopNotificationPermission>;
  requestPermission(): Promise<DesktopNotificationPermission>;
  schedule(input: DesktopNotificationInput): Promise<string>;
  cancel(identifier: string): Promise<void>;
  list(): Promise<DesktopScheduledNotification[]>;
  getLastResponse(): { data: Record<string, unknown> } | null;
  onResponse(listener: (data: Record<string, unknown>) => void): () => void;
}

/**
 * preload 通过 contextBridge 暴露到 window.stillAliveDesktop 的唯一接口。
 * 主进程侧必须对每个方法再次校验来源与参数。
 */
export interface DesktopMusicUnlockResult {
  extension: string;
  mimeType: string;
  sizeBytes: number;
  title: string | null;
  artist: string | null;
  album: string | null;
  coverMimeType: string | null;
  coverPath: string | null;
}

export interface DesktopMusicBridge {
  unlock(inputUri: string, outputUri: string): Promise<DesktopMusicUnlockResult>;
}

export interface DesktopClipboardAttachment {
  name: string;
  uri: string;
  mimeType: string;
  size: number;
}

export interface DesktopClipboardBridge {
  writeText(text: string): Promise<void>;
  writeImage(dataUrl: string): Promise<void>;
  readText(): Promise<string>;
  readAttachments(): Promise<DesktopClipboardAttachment[]>;
}

export interface DesktopSystemBridge {
  getLoginItemEnabled(): Promise<boolean>;
  setLoginItemEnabled(enabled: boolean): Promise<boolean>;
}

export interface DesktopFontBridge {
  list(): Promise<string[]>;
}

export interface DesktopWindowBridge {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  onMaximizedChange(listener: (maximized: boolean) => void): () => void;
}

export interface DesktopLocationResult {
  city: string;
  region: string;
  country: string;
  countryCode: string;
}

export interface DesktopLocationBridge {
  locate(): Promise<DesktopLocationResult>;
}

export type UpdateHistoryPlatform = 'android' | 'desktop' | 'shared';

export interface UpdateHistoryEntry {
  tag: string;
  version: string;
  platform: UpdateHistoryPlatform;
  publishedAt: string;
  notes: string;
}

export type DesktopUpdateStatus = 'available' | 'current' | 'error';

export interface DesktopUpdateCheckResult {
  status: DesktopUpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string;
  releaseUrl: string | null;
  downloadUrl: string | null;
  message: string;
}

export interface DesktopUpdateDownloadProgress {
  bytesDownloaded: number;
  totalBytes: number | null;
}

export interface DesktopUpdateDownloadResult {
  version: string;
  filePath: string;
}

export interface DesktopUpdaterBridge {
  check(): Promise<DesktopUpdateCheckResult>;
  history(): Promise<UpdateHistoryEntry[]>;
  download(): Promise<DesktopUpdateDownloadResult>;
  cancelDownload(): Promise<void>;
  openDownloaded(): Promise<boolean>;
  onDownloadProgress(listener: (progress: DesktopUpdateDownloadProgress) => void): () => void;
  onUpdateAvailable(listener: (result: DesktopUpdateCheckResult) => void): () => void;
}

export interface DesktopVoiceInputModelStatus {
  ready: boolean;
  bytes: number;
  installedAt: string | null;
  version: string | null;
}

export interface DesktopVoiceInputDownloadProgress {
  bytesWritten: number;
  totalBytes: number | null;
}

export interface DesktopVoiceInputBridge {
  modelStatus(): Promise<DesktopVoiceInputModelStatus>;
  downloadModel(): Promise<void>;
  cancelModelDownload(): Promise<void>;
  deleteModel(): Promise<void>;
  onModelDownloadProgress(listener: (progress: DesktopVoiceInputDownloadProgress) => void): () => void;
  start(): Promise<{ sessionId: string }>;
  accept(sessionId: string, sampleRate: number, samples: Float32Array): Promise<{ text: string }>;
  finish(sessionId: string): Promise<{ text: string }>;
  cancel(sessionId: string): Promise<void>;
}

export interface DesktopPreviewFile {
  createdAt?: string;
  height?: number;
  name: string;
  size?: number;
  type: string;
  url: string;
  width?: number;
}

export interface DesktopPreviewOptions {
  theme?: AppThemeId;
}

export interface DesktopPreviewBridge {
  open(files: DesktopPreviewFile[], index?: number, options?: DesktopPreviewOptions): Promise<void>;
}

export interface DesktopMenuPageCommand {
  id: string;
  label: string;
}

export type LanPlatform = 'ios' | 'android' | 'macos' | 'windows' | 'linux' | 'unknown';
export type LanSyncScope = 'journal' | 'people' | 'bookshelf' | 'music' | 'ledger' | 'memory';
export type LanConnectionState = 'disconnected' | 'connecting' | 'pairing_outgoing' | 'pairing_incoming' | 'connected';
export type LanMessageKind = 'text' | 'file' | 'share_item' | 'sync';
export type LanMessageDirection = 'incoming' | 'outgoing';
export type LanMessageStatus = 'pending' | 'sending' | 'receiving' | 'sent' | 'received' | 'failed' | 'cancelled' | 'imported';

export interface LanNodeInfo {
  running: boolean;
  deviceId: string;
  deviceName: string;
  platform: LanPlatform;
  appVersion: string;
  port: number;
  addresses: string[];
  fingerprint: string;
}

export interface LanDiscoveredPeer {
  deviceId: string;
  deviceName: string;
  platform: LanPlatform;
  appVersion: string;
  host: string;
  port: number;
  lastSeenAt: string;
}

export interface LanStartConfig {
  deviceId: string;
  deviceName: string;
  platform: LanPlatform;
  appVersion: string;
  identityPrivateKeyBase64: string;
  identityPublicKeyBase64: string;
  preferredPort?: number;
  trustedDevices: Record<string, string>;
}

export interface LanSessionInfo {
  sessionId: string;
  peerDeviceId: string;
  peerDeviceName: string;
  peerPlatform: LanPlatform;
  peerAppVersion: string;
  peerHost: string;
  peerPort: number;
  peerFingerprint: string;
  state: LanConnectionState;
  pairingCode: string | null;
  trusted: boolean;
  isInitiator: boolean;
}

export interface LanSendFileRequest {
  sessionId: string;
  transferId: string;
  fileUri: string;
  fileName: string;
  mimeType: string;
  purpose: 'file' | 'sync_media';
  metaJson?: string;
}

export type LanTransportEvent =
  | { type: 'node_state'; node: LanNodeInfo }
  | { type: 'peer_discovered'; peer: LanDiscoveredPeer }
  | { type: 'peer_lost'; deviceId: string }
  | { type: 'session_state'; session: LanSessionInfo }
  | { type: 'session_closed'; sessionId: string; peerDeviceId: string | null; reason: string }
  | { type: 'json_received'; sessionId: string; peerDeviceId: string; payload: string }
  | { type: 'file_started'; sessionId: string; peerDeviceId: string; transferId: string; direction: LanMessageDirection; fileName: string; mimeType: string; sizeBytes: number; sha256: string; purpose: 'file' | 'sync_media'; metaJson?: string }
  | { type: 'file_progress'; sessionId: string; peerDeviceId: string; transferId: string; direction: LanMessageDirection; bytesDone: number; bytesTotal: number }
  | { type: 'file_received'; sessionId: string; peerDeviceId: string; transferId: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; localUri: string; purpose: 'file' | 'sync_media'; metaJson?: string }
  | { type: 'file_sent'; sessionId: string; peerDeviceId: string; transferId: string; sizeBytes: number; sha256: string }
  | { type: 'file_failed'; sessionId: string; peerDeviceId: string; transferId: string; direction: LanMessageDirection; reason: string }
  | { type: 'error'; message: string };

export interface LanPeerRecord {
  deviceId: string;
  deviceName: string;
  platform: LanPlatform;
  fingerprint: string;
  lastHost: string | null;
  lastPort: number | null;
  trusted: boolean;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface LanMessageRecord {
  id: string;
  peerDeviceId: string;
  direction: LanMessageDirection;
  kind: LanMessageKind;
  status: LanMessageStatus;
  textContent: string | null;
  payloadJson: string | null;
  fileName: string | null;
  fileUri: string | null;
  fileMimeType: string | null;
  fileSizeBytes: number | null;
  fileSha256: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DesktopLanBridge {
  generateIdentityKeyPair(): Promise<{ privateKeyBase64: string; publicKeyBase64: string }>;
  start(config: LanStartConfig): Promise<LanNodeInfo>;
  stop(): Promise<void>;
  getNodeInfo(): Promise<LanNodeInfo | null>;
  getSessions(): Promise<LanSessionInfo[]>;
  refreshDiscovery(): Promise<void>;
  connect(host: string, port: number): Promise<void>;
  respondPairing(sessionId: string, accept: boolean, trust: boolean): Promise<void>;
  disconnect(sessionId: string): Promise<void>;
  sendJson(sessionId: string, payload: string): Promise<void>;
  sendFile(request: LanSendFileRequest): Promise<void>;
  cancelTransfer(sessionId: string, transferId: string): Promise<void>;
  setTrustedDevices(trustedDevices: Record<string, string>): Promise<void>;
  onEvent(listener: (event: LanTransportEvent) => void): () => void;
}

export interface DesktopBridge {
  apiVersion: 1;
  paths: DesktopPaths;
  app: DesktopAppInfo;
  db: DesktopSqliteBridge;
  fs: DesktopFsBridge;
  dialog: DesktopDialogBridge;
  secure: DesktopSecureStoreBridge;
  notifications: DesktopNotificationBridge;
  music: DesktopMusicBridge;
  clipboard: DesktopClipboardBridge;
  system: DesktopSystemBridge;
  fonts: DesktopFontBridge;
  window: DesktopWindowBridge;
  location: DesktopLocationBridge;
  updater: DesktopUpdaterBridge;
  voiceInput: DesktopVoiceInputBridge;
  preview: DesktopPreviewBridge;
  lan: DesktopLanBridge;
  menu: {
    setPageCommands(commands: DesktopMenuPageCommand[]): void;
  };
  onMenuAction(listener: (action: string) => void): () => void;
}
