export type TabId = 'updates' | 'calls' | 'chats' | 'contacts' | 'communities' | 'settings' | 'search';

export type AppThemeMode = 'dark' | 'light' | 'auto';
export type AppLanguage = 'pt-BR' | 'en-US' | 'es-ES' | 'fr-FR' | 'de-DE' | 'it-IT' | 'ja-JP' | 'zh-CN' | 'ru-RU' | 'ar-SA';

export interface UserProfile {
  id: string;
  inconId: string;
  username?: string | null;
  email: string | null;
  emailVerified?: boolean;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  bannerUrl?: string | null;
  statusEmoji?: string | null;
  statusText?: string | null;
  isGuest: boolean;
  isOwner?: boolean;
  isOnline?: boolean;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface UserSettings {
  userId: string;
  privacyLastSeen: 'everyone' | 'contacts' | 'nobody';
  privacyOnline: 'everyone' | 'same_as_last_seen';
  privacyPhoto: 'everyone' | 'contacts' | 'nobody';
  privacyAbout: 'everyone' | 'contacts' | 'nobody';
  privacyGroups: 'everyone' | 'contacts' | 'nobody';
  privacyStories: 'contacts' | 'everyone' | 'except' | 'only';
  privacyReadReceipts: boolean;
  profileVisibility: 'public' | 'private';
  notificationsEnabled: boolean;
  notificationsGroups: boolean;
  notificationsCalls: boolean;
  notificationsSound: boolean;
  notificationsVibration: boolean;
  notificationsPreview: boolean;
  appTheme: AppThemeMode;
  accentColor: string;
  language: AppLanguage;
  fontScale: 'small' | 'medium' | 'large';
  highContrast: boolean;
  reduceMotion: boolean;
  boldText?: boolean;
  largeTouchTargets?: boolean;
  toggleLabels?: boolean;
  enterToSend: boolean;
  saveToGallery: boolean;
  autoArchiveMuted: boolean;
  autoDownloadWifi: boolean;
  autoDownloadMobile: boolean;
  compressMedia: boolean;
  lowDataCalls: boolean;
  securityAlerts: boolean;
  pinEnabled?: boolean;
  pinAutoLockMinutes?: number;
  e2eePublicKey: string | null;
}

export interface ChatThemeConfig {
  wallpaperType: 'none' | 'solid' | 'minimal' | 'image';
  wallpaperValue: string;
  wallpaperOpacity: number;
  sentBubbleColor: string;
  sentTextColor: string;
  receivedBubbleColor: string;
  receivedTextColor: string;
  textSize: 'small' | 'medium' | 'large' | 'xlarge';
  bubbleStyle: 'ios' | 'classic' | 'compact';
  themeMode: 'inherit' | 'dark' | 'light';
  groupWallpaperType?: 'none' | 'solid' | 'minimal' | 'image';
  groupWallpaperValue?: string;
}

export interface StorageStats {
  totalBytes: number;
  imagesBytes: number;
  videosBytes: number;
  audioBytes: number;
  filesBytes: number;
  messagesCount: number;
  storiesCount: number;
  archivedCount: number;
}

export interface SessionInfo {
  id: string;
  deviceLabel: string;
  deviceType: 'mobile' | 'tablet' | 'desktop';
  osName: string;
  browserName: string;
  customName: string | null;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent: boolean;
  isOnlineNow?: boolean;
}

export interface ContactItem {
  user: UserProfile;
  isFavorite: boolean;
  nickname: string | null;
  createdAt: string;
}

export interface ContactRequestItem {
  id: string;
  sender: UserProfile;
  receiver: UserProfile;
  status: 'pending' | 'accepted' | 'declined';
  message: string;
  createdAt: string;
}

export interface ConversationParticipant {
  user: UserProfile;
  role: 'owner' | 'admin' | 'member';
  joinedAt: string;
  e2eePublicKey: string | null;
}

export interface MessageReactionReactor {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  inconId: string | null;
}

export interface MessageReaction {
  emoji: string;
  userIds: string[];
  count: number;
  reactedByMe: boolean;
  reactors?: MessageReactionReactor[];
}

export type ScreenShareQuality = '480p' | '720p' | '1080p' | '4k';

export interface PollOption {
  id: string;
  text: string;
  voterIds: string[];
}

export interface PollPayload {
  question: string;
  allowMultiple: boolean;
  options: PollOption[];
}

export interface MessageItem {
  id: string;
  conversationId: string;
  conversationTitle?: string;
  senderId: string;
  senderName: string;
  senderAvatar: string | null;
  replyToId: string | null;
  replyToPreview?: {
    id: string;
    senderName: string;
    content: string;
    type: string;
  } | null;
  forwardedFromId: string | null;
  type: 'text' | 'image' | 'video' | 'audio' | 'file' | 'gif' | 'sticker' | 'location' | 'contact' | 'poll' | 'system' | 'e2ee';
  content: string;
  mediaUrl: string | null;
  mediaMime: string | null;
  mediaSize: number | null;
  mediaName: string | null;
  isEdited: boolean;
  isDeleted: boolean;
  isPinned: boolean;
  isStarred?: boolean;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  deliveredAt?: string | null;
  readAt?: string | null;
  reactions: MessageReaction[];
  deliveryStatus: 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
  errorText?: string;
}

export interface GroupPermissions {
  sendMessages: 'all' | 'admins';
  sendMedia: 'all' | 'admins';
  editInfo: 'all' | 'admins';
  addMembers: 'all' | 'admins';
  requireJoinApproval: boolean;
}

export interface GroupJoinRequestItem {
  id: string;
  conversationId: string;
  user: UserProfile;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  type: 'direct' | 'group';
  title: string;
  description: string;
  privacy?: 'public' | 'private' | 'closed';
  avatarUrl: string | null;
  inviteCode: string | null;
  inviteExpiresAt?: string | null;
  disappearingSeconds: number | null;
  isArchived: boolean;
  isMuted: boolean;
  mutedUntil?: string | null;
  isFavorite: boolean;
  isPinned: boolean;
  draftText: string;
  unreadCount: number;
  participants: ConversationParticipant[];
  lastMessage: MessageItem | null;
  e2eeReady: boolean;
  permissions?: GroupPermissions;
  pendingJoinRequestsCount?: number;
  bannedUsersCount?: number;
  createdAt?: string;
  updatedAt: string;
}

export interface GroupBanItem {
  user: UserProfile;
  reason: string;
  bannedByName: string;
  createdAt: string;
}

export interface GroupAuditLogItem {
  id: string;
  actorName: string;
  action: string;
  details: string;
  createdAt: string;
}

export interface StoryOverlay {
  id: string;
  kind: 'text' | 'emoji';
  content: string;
  x: number; // percentage 0-100
  y: number; // percentage 0-100
  scale?: number;
  color?: string;
}

export interface StoryItem {
  id: string;
  userId: string;
  authorName: string;
  authorAvatar: string | null;
  authorInconId: string;
  type: 'image' | 'video' | 'text';
  mediaUrl: string | null;
  textContent: string | null;
  bgColor: string | null;
  filterCss?: string | null;
  overlays?: StoryOverlay[];
  privacy: 'contacts' | 'public';
  expiresAt: string;
  createdAt: string;
  viewedByMe: boolean;
  viewCount: number;
  viewers?: Array<{ id: string; displayName: string; avatarUrl: string | null; viewedAt: string }>;
  reactions: Array<{ emoji: string; count: number; reactedByMe: boolean }>;
}

export interface StoryGroup {
  user: UserProfile;
  stories: StoryItem[];
  hasUnseen: boolean;
  isMuted?: boolean;
  latestAt: string;
}

export interface CallRecord {
  id: string;
  conversationId: string | null;
  callerId: string;
  calleeId: string;
  peer: UserProfile;
  direction: 'incoming' | 'outgoing';
  type: 'audio' | 'video';
  status: 'ringing' | 'active' | 'ended' | 'missed' | 'declined' | 'failed';
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
}

export interface NotificationItem {
  id: string;
  type: 'message' | 'mention' | 'reply' | 'contact_request' | 'group_join' | 'call' | 'reaction';
  title: string;
  body: string;
  refId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ActiveCallState {
  callId: string;
  peer: UserProfile;
  direction: 'incoming' | 'outgoing';
  type: 'audio' | 'video';
  status: 'ringing' | 'connecting' | 'connected' | 'reconnecting' | 'ended' | 'failed';
  errorMessage?: string;
  startedAt: number;
  connectedAt?: number;
  isScreenSharing?: boolean;
  screenShareQuality?: ScreenShareQuality;
}

export interface StickerItem {
  id: string;
  packId: string;
  kind: 'emoji' | 'image' | 'gif';
  label: string;
  content: string;
  mediaUrl: string | null;
  createdAt: string;
}

export interface StickerPackItem {
  id: string;
  userId: string | null;
  name: string;
  kind: 'sticker' | 'gif';
  isSystem: boolean;
  items: StickerItem[];
  createdAt: string;
}

export interface CommunityGroupLink {
  conversationId: string;
  title: string;
  description: string;
  avatarUrl: string | null;
  memberCount: number;
  isJoined: boolean;
  isLockedForAnnouncements?: boolean;
}

export interface CommunityMemberItem {
  user: UserProfile;
  role: 'owner' | 'admin' | 'member';
  joinedAt: string;
}

export interface CommunityItem {
  id: string;
  name: string;
  description: string;
  avatarUrl: string | null;
  inviteCode: string;
  announcementConversationId: string | null;
  myRole: 'owner' | 'admin' | 'member';
  membersCount: number;
  groups: CommunityGroupLink[];
  members: CommunityMemberItem[];
  createdAt: string;
  updatedAt: string;
}

export interface AnnouncementCommentItem {
  id: string;
  messageId: string;
  userId: string;
  userName: string;
  userAvatar: string | null;
  userInconId: string;
  content: string;
  createdAt: string;
}

export interface CommunityAnnouncementItem {
  message: MessageItem;
  comments: AnnouncementCommentItem[];
}

export interface ConversationMediaGallery {
  media: MessageItem[];
  audios: MessageItem[];
  files: MessageItem[];
  links: Array<{
    messageId: string;
    senderName: string;
    url: string;
    snippet: string;
    createdAt: string;
  }>;
}

