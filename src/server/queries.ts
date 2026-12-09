import type Database from 'better-sqlite3';
import type {
  CallRecord,
  ChatThemeConfig,
  ConversationMediaGallery,
  ConversationParticipant,
  ConversationSummary,
  MessageItem,
  MessageReaction,
  MessageReactionReactor,
  StoryGroup,
  StoryItem,
  StoryOverlay,
  UserProfile,
  UserSettings,
} from '../types.ts';
import type { RealtimeHub } from './realtime.ts';
import { isOwnerEmail } from './security.ts';

export const DEFAULT_CHAT_THEME: ChatThemeConfig = {
  wallpaperType: 'none',
  wallpaperValue: '#000000',
  wallpaperOpacity: 1,
  sentBubbleColor: '#FFFFFF',
  sentTextColor: '#000000',
  receivedBubbleColor: '#1C1C1E',
  receivedTextColor: '#FFFFFF',
  textSize: 'medium',
  bubbleStyle: 'ios',
  themeMode: 'inherit',
  groupWallpaperType: 'none',
  groupWallpaperValue: '#000000',
};

export function canViewerSeePolicy(
  policy: string | null | undefined,
  viewerIsSelf: boolean,
  isContact: boolean
): boolean {
  if (viewerIsSelf) return true;
  if (policy === 'nobody') return false;
  if (policy === 'contacts') return isContact;
  return true;
}

export function mapUserRow(
  row: Record<string, unknown>,
  hub?: RealtimeHub,
  viewerIsSelf = false,
  isContact = false
): UserProfile {
  const id = String(row.id);
  const privacyLastSeen = typeof row.privacy_last_seen === 'string' ? row.privacy_last_seen : 'everyone';
  const privacyOnline = typeof row.privacy_online === 'string' ? row.privacy_online : 'everyone';
  const privacyPhoto = typeof row.privacy_photo === 'string' ? row.privacy_photo : 'everyone';
  const privacyAbout = typeof row.privacy_about === 'string' ? row.privacy_about : 'everyone';

  const canSeeLastSeen = canViewerSeePolicy(privacyLastSeen, viewerIsSelf, isContact);
  const canSeeOnline = viewerIsSelf
    ? true
    : privacyOnline === 'same_as_last_seen'
      ? canSeeLastSeen
      : true;
  const canSeePhoto = canViewerSeePolicy(privacyPhoto, viewerIsSelf, isContact);
  const canSeeAbout = canViewerSeePolicy(privacyAbout, viewerIsSelf, isContact);

  const online = hub ? hub.isUserOnline(id) : false;

  return {
    id,
    inconId: String(row.incon_id),
    username: row.username ? String(row.username) : null,
    email: viewerIsSelf ? (row.email ? String(row.email) : null) : null,
    emailVerified: viewerIsSelf ? Number(row.email_verified ?? 0) === 1 : undefined,
    displayName: String(row.display_name),
    bio: canSeeAbout ? String(row.bio || '') : '',
    avatarUrl: canSeePhoto ? (row.avatar_url ? String(row.avatar_url) : null) : null,
    bannerUrl: canSeePhoto ? (row.banner_url ? String(row.banner_url) : null) : null,
    statusEmoji: canSeeAbout && row.status_emoji ? String(row.status_emoji) : null,
    statusText: canSeeAbout && row.status_text ? String(row.status_text) : null,
    isGuest: Number(row.is_guest) === 1,
    ...(viewerIsSelf ? { isOwner: isOwnerEmail(row.email) } : {}),
    isOnline: canSeeOnline ? online : false,
    lastSeenAt: canSeeLastSeen && row.last_seen_at ? String(row.last_seen_at) : null,
    createdAt: String(row.created_at),
  };
}

export function getUserSettings(db: Database.Database, userId: string): UserSettings {
  const row = db
    .prepare('SELECT * FROM user_settings WHERE user_id = ?')
    .get(userId) as Record<string, unknown> | undefined;
  const userPinRow = db
    .prepare('SELECT pin_hash FROM users WHERE id = ?')
    .get(userId) as { pin_hash?: string | null } | undefined;
  const pinEnabled = Boolean(userPinRow?.pin_hash);

  if (!row) {
    return {
      userId,
      privacyLastSeen: 'everyone',
      privacyOnline: 'everyone',
      privacyPhoto: 'everyone',
      privacyAbout: 'everyone',
      privacyGroups: 'everyone',
      privacyStories: 'contacts',
      privacyReadReceipts: true,
      profileVisibility: 'public',
      notificationsEnabled: true,
      notificationsGroups: true,
      notificationsCalls: true,
      notificationsSound: true,
      notificationsVibration: true,
      notificationsPreview: true,
      appTheme: 'dark',
      accentColor: '#20C878',
      language: 'pt-BR',
      fontScale: 'medium',
      highContrast: false,
      reduceMotion: false,
      boldText: false,
      largeTouchTargets: false,
      toggleLabels: false,
      enterToSend: true,
      saveToGallery: false,
      autoArchiveMuted: false,
      autoDownloadWifi: true,
      autoDownloadMobile: false,
      compressMedia: true,
      lowDataCalls: false,
      securityAlerts: true,
      pinEnabled,
      pinAutoLockMinutes: 0,
      e2eePublicKey: null,
    };
  }

  return {
    userId,
    privacyLastSeen: (row.privacy_last_seen as UserSettings['privacyLastSeen']) || 'everyone',
    privacyOnline: (row.privacy_online as UserSettings['privacyOnline']) || 'everyone',
    privacyPhoto: (row.privacy_photo as UserSettings['privacyPhoto']) || 'everyone',
    privacyAbout: (row.privacy_about as UserSettings['privacyAbout']) || 'everyone',
    privacyGroups: (row.privacy_groups as UserSettings['privacyGroups']) || 'everyone',
    privacyStories: (row.privacy_stories as UserSettings['privacyStories']) || 'contacts',
    privacyReadReceipts: Number(row.privacy_read_receipts ?? 1) === 1,
    profileVisibility: row.profile_visibility === 'private' ? 'private' : 'public',
    notificationsEnabled: Number(row.notifications_enabled ?? 1) === 1,
    notificationsGroups: Number(row.notifications_groups ?? 1) === 1,
    notificationsCalls: Number(row.notifications_calls ?? 1) === 1,
    notificationsSound: Number(row.notifications_sound ?? 1) === 1,
    notificationsVibration: Number(row.notifications_vibration ?? 1) === 1,
    notificationsPreview: Number(row.notifications_preview ?? 1) === 1,
    appTheme: (row.app_theme as UserSettings['appTheme']) || 'dark',
    accentColor: typeof row.accent_color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(row.accent_color) ? row.accent_color : '#20C878',
    language: (row.language as UserSettings['language']) || 'pt-BR',
    fontScale: (row.font_scale as UserSettings['fontScale']) || 'medium',
    highContrast: Number(row.high_contrast ?? 0) === 1,
    reduceMotion: Number(row.reduce_motion ?? 0) === 1,
    boldText: Number(row.bold_text ?? 0) === 1,
    largeTouchTargets: Number(row.large_touch_targets ?? 0) === 1,
    toggleLabels: Number(row.toggle_labels ?? 0) === 1,
    enterToSend: Number(row.enter_to_send ?? 1) === 1,
    saveToGallery: Number(row.save_to_gallery ?? 0) === 1,
    autoArchiveMuted: Number(row.auto_archive_muted ?? 0) === 1,
    autoDownloadWifi: Number(row.auto_download_wifi ?? 1) === 1,
    autoDownloadMobile: Number(row.auto_download_mobile ?? 0) === 1,
    compressMedia: Number(row.compress_media ?? 1) === 1,
    lowDataCalls: Number(row.low_data_calls ?? 0) === 1,
    securityAlerts: Number(row.security_alerts ?? 1) === 1,
    pinEnabled,
    pinAutoLockMinutes: Number(row.pin_auto_lock_minutes ?? 0),
    e2eePublicKey: row.e2ee_public_key ? String(row.e2ee_public_key) : null,
  };
}

export function getGlobalChatTheme(db: Database.Database, userId: string): ChatThemeConfig {
  const row = db.prepare('SELECT * FROM chat_themes WHERE user_id = ?').get(userId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return { ...DEFAULT_CHAT_THEME };

  return {
    wallpaperType: (row.wallpaper_type as ChatThemeConfig['wallpaperType']) || 'none',
    wallpaperValue: String(row.wallpaper_value || '#000000'),
    wallpaperOpacity: Number(row.wallpaper_opacity ?? 1),
    sentBubbleColor: String(row.sent_bubble_color || '#FFFFFF'),
    sentTextColor: String(row.sent_text_color || '#000000'),
    receivedBubbleColor: String(row.received_bubble_color || '#1C1C1E'),
    receivedTextColor: String(row.received_text_color || '#FFFFFF'),
    textSize: (row.text_size as ChatThemeConfig['textSize']) || 'medium',
    bubbleStyle: (row.bubble_style as ChatThemeConfig['bubbleStyle']) || 'ios',
    themeMode: (row.theme_mode as ChatThemeConfig['themeMode']) || 'inherit',
    groupWallpaperType: (row.group_wallpaper_type as ChatThemeConfig['groupWallpaperType']) || 'none',
    groupWallpaperValue: String(row.group_wallpaper_value || '#000000'),
  };
}

export function getChatPreferencesMap(
  db: Database.Database,
  userId: string
): Record<string, ChatThemeConfig> {
  const rows = db
    .prepare('SELECT * FROM chat_preferences WHERE user_id = ?')
    .all(userId) as Array<Record<string, unknown>>;

  const map: Record<string, ChatThemeConfig> = {};
  for (const row of rows) {
    map[String(row.conversation_id)] = {
      wallpaperType: (row.wallpaper_type as ChatThemeConfig['wallpaperType']) || 'none',
      wallpaperValue: String(row.wallpaper_value || '#000000'),
      wallpaperOpacity: Number(row.wallpaper_opacity ?? 1),
      sentBubbleColor: String(row.sent_bubble_color || '#FFFFFF'),
      sentTextColor: String(row.sent_text_color || '#000000'),
      receivedBubbleColor: String(row.received_bubble_color || '#1C1C1E'),
      receivedTextColor: String(row.received_text_color || '#FFFFFF'),
      textSize: (row.text_size as ChatThemeConfig['textSize']) || 'medium',
      bubbleStyle: (row.bubble_style as ChatThemeConfig['bubbleStyle']) || 'ios',
      themeMode: (row.theme_mode as ChatThemeConfig['themeMode']) || 'inherit',
    };
  }
  return map;
}

export function hydrateMessageRow(
  db: Database.Database,
  row: Record<string, unknown>,
  viewerId: string,
  participantCount: number
): MessageItem {
  const messageId = String(row.id);

  const reactionRows = db
    .prepare(`
      SELECT mr.emoji, mr.user_id, u.display_name, u.avatar_url, u.incon_id,
             COALESCE(us.privacy_photo, 'everyone') AS privacy_photo,
             COALESCE(us.profile_visibility, 'public') AS profile_visibility,
             EXISTS(SELECT 1 FROM contacts c WHERE c.user_id = ? AND c.contact_user_id = mr.user_id) AS is_contact
      FROM message_reactions mr
      JOIN users u ON u.id = mr.user_id
      LEFT JOIN user_settings us ON us.user_id = mr.user_id
      WHERE mr.message_id = ?
      ORDER BY mr.created_at ASC
    `)
    .all(viewerId, messageId) as Array<{
      emoji: string;
      user_id: string;
      display_name: string;
      avatar_url: string | null;
      incon_id: string;
      privacy_photo: string;
      profile_visibility: string;
      is_contact: number;
    }>;

  const reactionMap = new Map<string, { userIds: string[]; reactors: MessageReactionReactor[] }>();
  for (const r of reactionRows) {
    const entry = reactionMap.get(r.emoji) || { userIds: [], reactors: [] };
    entry.userIds.push(r.user_id);
    const isSelf = r.user_id === viewerId;
    const isContact = Number(r.is_contact) === 1;
    const canSeePhoto = canViewerSeePolicy(r.privacy_photo, isSelf, isContact);
    const isPrivateNonContact = !isSelf && !isContact && r.profile_visibility === 'private';
    entry.reactors.push({
      userId: r.user_id,
      displayName: r.display_name,
      avatarUrl: !isPrivateNonContact && canSeePhoto ? r.avatar_url : null,
      inconId: isPrivateNonContact ? null : r.incon_id,
    });
    reactionMap.set(r.emoji, entry);
  }
  const reactions: MessageReaction[] = Array.from(reactionMap.entries()).map(([emoji, data]) => ({
    emoji,
    userIds: data.userIds,
    count: data.userIds.length,
    reactedByMe: data.userIds.includes(viewerId),
    reactors: data.reactors,
  }));

  let deliveryStatus: 'sent' | 'delivered' | 'read' = 'sent';
  let deliveredAt: string | null = null;
  let readAt: string | null = null;
  if (String(row.sender_id) === viewerId) {
    const receipts = db
      .prepare('SELECT delivered_at, read_at FROM message_receipts WHERE message_id = ? AND user_id != ?')
      .all(messageId, viewerId) as Array<{ delivered_at: string | null; read_at: string | null }>;
    const deliveredTimes = receipts.map((r) => r.delivered_at).filter((v): v is string => Boolean(v));
    const readTimes = receipts.map((r) => r.read_at).filter((v): v is string => Boolean(v));
    if (deliveredTimes.length > 0) deliveredAt = deliveredTimes.sort()[0];
    if (readTimes.length > 0) readAt = readTimes.sort()[0];

    if (readTimes.length > 0) {
      deliveryStatus = 'read';
    } else if (deliveredTimes.length > 0) {
      deliveryStatus = 'delivered';
    } else if (participantCount <= 1) {
      deliveryStatus = 'read';
    }
  } else {
    const myReceipt = db
      .prepare('SELECT delivered_at, read_at FROM message_receipts WHERE message_id = ? AND user_id = ?')
      .get(messageId, viewerId) as { delivered_at: string | null; read_at: string | null } | undefined;
    deliveredAt = myReceipt?.delivered_at || null;
    readAt = myReceipt?.read_at || null;
  }

  let replyToPreview: MessageItem['replyToPreview'] = null;
  if (row.reply_to_id) {
    const rep = db
      .prepare(`
        SELECT m.id, m.type, m.content, m.is_deleted, u.display_name AS sender_name
        FROM messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.id = ?
      `)
      .get(String(row.reply_to_id)) as Record<string, unknown> | undefined;
    if (rep) {
      let previewContent = 'Mensagem apagada';
      if (Number(rep.is_deleted) !== 1) {
        const repType = String(rep.type);
        const rawText = String(rep.content || '');
        if (repType === 'location') {
          try {
            const loc = JSON.parse(rawText) as { label?: string };
            previewContent = loc.label ? `Localização: ${loc.label}` : 'Localização compartilhada';
          } catch {
            previewContent = 'Localização compartilhada';
          }
        } else if (repType === 'audio') {
          previewContent = 'Mensagem de voz';
        } else if (repType === 'image') {
          previewContent = rawText || 'Fotografia';
        } else if (repType === 'video') {
          previewContent = rawText || 'Vídeo';
        } else if (repType === 'sticker') {
          previewContent = `Figurinha ${rawText}`;
        } else if (repType === 'poll') {
          try {
            const poll = JSON.parse(rawText) as { question?: string };
            previewContent = poll.question ? `Enquete: ${poll.question}` : 'Enquete';
          } catch {
            previewContent = 'Enquete';
          }
        } else if (repType === 'contact') {
          try {
            const c = JSON.parse(rawText) as { displayName?: string };
            previewContent = c.displayName ? `Contato: ${c.displayName}` : 'Cartão de contato';
          } catch {
            previewContent = 'Cartão de contato';
          }
        } else {
          previewContent = rawText || `[${repType}]`;
        }
      }
      replyToPreview = {
        id: String(rep.id),
        senderName: String(rep.sender_name),
        content: previewContent,
        type: String(rep.type),
      };
    }
  }

  const isDeleted = Number(row.is_deleted) === 1;
  const starredRow = db
    .prepare('SELECT 1 FROM starred_messages WHERE user_id = ? AND message_id = ?')
    .get(viewerId, messageId);

  return {
    id: messageId,
    conversationId: String(row.conversation_id),
    senderId: String(row.sender_id),
    senderName: String(row.sender_name || 'Usuário'),
    senderAvatar: row.sender_avatar ? String(row.sender_avatar) : null,
    replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
    replyToPreview,
    forwardedFromId: row.forwarded_from_id ? String(row.forwarded_from_id) : null,
    type: isDeleted ? 'text' : (String(row.type) as MessageItem['type']),
    content: isDeleted ? 'Mensagem apagada' : String(row.content || ''),
    mediaUrl: isDeleted ? null : row.media_url ? String(row.media_url) : null,
    mediaMime: isDeleted ? null : row.media_mime ? String(row.media_mime) : null,
    mediaSize: isDeleted ? null : row.media_size != null ? Number(row.media_size) : null,
    mediaName: isDeleted ? null : row.media_name ? String(row.media_name) : null,
    isEdited: Number(row.is_edited) === 1,
    isDeleted,
    isPinned: Number(row.is_pinned) === 1,
    isStarred: Boolean(starredRow),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    createdAt: String(row.created_at),
    updatedAt: row.updated_at ? String(row.updated_at) : null,
    deliveredAt,
    readAt,
    reactions,
    deliveryStatus,
  };
}

export function getViewerContactIds(db: Database.Database, viewerId: string): Set<string> {
  const rows = db
    .prepare('SELECT contact_user_id FROM contacts WHERE user_id = ?')
    .all(viewerId) as Array<{ contact_user_id: string }>;
  return new Set(rows.map((r) => r.contact_user_id));
}

export function getUserConversations(
  db: Database.Database,
  userId: string,
  hub?: RealtimeHub
): ConversationSummary[] {
  const nowIso = new Date().toISOString();
  const contactSet = getViewerContactIds(db, userId);

  const convRows = db
    .prepare(`
      SELECT c.*, cp.role, cp.is_archived, cp.is_muted, cp.muted_until, cp.is_favorite, cp.is_pinned, cp.is_marked_unread, cp.draft_text
      FROM conversations c
      JOIN conversation_participants cp ON cp.conversation_id = c.id
      WHERE cp.user_id = ?
        AND COALESCE(cp.is_hidden_for_user, 0) = 0
      ORDER BY c.updated_at DESC
    `)
    .all(userId) as Array<Record<string, unknown>>;

  return convRows.map((c) => {
    const convId = String(c.id);
    const participantRows = db
      .prepare(`
        SELECT cp.role, cp.joined_at, u.*, us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about, us.e2ee_public_key
        FROM conversation_participants cp
        JOIN users u ON u.id = cp.user_id
        LEFT JOIN user_settings us ON us.user_id = u.id
        WHERE cp.conversation_id = ?
      `)
      .all(convId) as Array<Record<string, unknown>>;

    const participants: ConversationParticipant[] = participantRows.map((p) => {
      const pId = String(p.id);
      return {
        user: mapUserRow(p, hub, pId === userId, contactSet.has(pId)),
        role: String(p.role) as ConversationParticipant['role'],
        joinedAt: String(p.joined_at),
        e2eePublicKey: p.e2ee_public_key ? String(p.e2ee_public_key) : null,
      };
    });

    const otherParticipant = participants.find((p) => p.user.id !== userId);
    const title =
      c.type === 'direct'
        ? otherParticipant?.user.displayName || 'Conversa Privada'
        : String(c.title || 'Grupo sem nome');
    const avatarUrl =
      c.type === 'direct'
        ? otherParticipant?.user.avatarUrl || null
        : c.avatar_url
          ? String(c.avatar_url)
          : null;

    const lastMsgRow = db
      .prepare(`
        SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar
        FROM messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.conversation_id = ?
          AND (m.expires_at IS NULL OR m.expires_at > ?)
          AND NOT EXISTS (SELECT 1 FROM hidden_messages hm WHERE hm.message_id = m.id AND hm.user_id = ?)
        ORDER BY m.created_at DESC
        LIMIT 1
      `)
      .get(convId, nowIso, userId) as Record<string, unknown> | undefined;

    const lastMessage = lastMsgRow
      ? hydrateMessageRow(db, lastMsgRow, userId, participants.length)
      : null;

    const unreadRow = db
      .prepare(`
        SELECT COUNT(*) AS cnt
        FROM messages m
        LEFT JOIN message_receipts mr ON mr.message_id = m.id AND mr.user_id = ?
        WHERE m.conversation_id = ?
          AND m.sender_id != ?
          AND m.is_deleted = 0
          AND (m.expires_at IS NULL OR m.expires_at > ?)
          AND NOT EXISTS (SELECT 1 FROM hidden_messages hm WHERE hm.message_id = m.id AND hm.user_id = ?)
          AND (mr.read_at IS NULL)
      `)
      .get(userId, convId, userId, nowIso, userId) as { cnt: number };

    const e2eeReady =
      c.type === 'direct' &&
      participants.length === 2 &&
      participants.every((p) => Boolean(p.e2eePublicKey));

    const myRole = String(c.role || 'member');
    let pendingJoinRequestsCount = 0;
    let bannedUsersCount = 0;
    if (c.type === 'group' && (myRole === 'owner' || myRole === 'admin')) {
      const pendingRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM group_join_requests WHERE conversation_id = ? AND status = 'pending'`)
        .get(convId) as { cnt: number };
      pendingJoinRequestsCount = Number(pendingRow?.cnt || 0);
      const bannedRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM group_bans WHERE conversation_id = ?`)
        .get(convId) as { cnt: number };
      bannedUsersCount = Number(bannedRow?.cnt || 0);
    }

    let effectiveIsMuted = Number(c.is_muted) === 1;
    let effectiveMutedUntil = c.muted_until ? String(c.muted_until) : null;
    if (effectiveIsMuted && effectiveMutedUntil && effectiveMutedUntil <= nowIso) {
      effectiveIsMuted = false;
      effectiveMutedUntil = null;
      db.prepare('UPDATE conversation_participants SET is_muted = 0, muted_until = NULL WHERE conversation_id = ? AND user_id = ?').run(
        convId,
        userId
      );
    }

    const permissions =
      c.type === 'group'
        ? {
            sendMessages: (c.perm_send_messages === 'admins' ? 'admins' : 'all') as 'all' | 'admins',
            sendMedia: (c.perm_send_media === 'admins' ? 'admins' : 'all') as 'all' | 'admins',
            editInfo: (c.perm_edit_info === 'all' ? 'all' : 'admins') as 'all' | 'admins',
            addMembers: (c.perm_add_members === 'all' ? 'all' : 'admins') as 'all' | 'admins',
            requireJoinApproval: Number(c.require_join_approval ?? 0) === 1,
          }
        : undefined;

    const groupPrivacy: 'public' | 'private' | 'closed' =
      c.privacy === 'closed'
        ? 'closed'
        : c.privacy === 'private' || Number(c.require_join_approval ?? 0) === 1
          ? 'private'
          : 'public';

    return {
      id: convId,
      type: c.type as 'direct' | 'group',
      title,
      description: String(c.description || ''),
      privacy: c.type === 'group' ? groupPrivacy : undefined,
      avatarUrl,
      inviteCode: c.invite_code ? String(c.invite_code) : null,
      inviteExpiresAt: c.invite_expires_at ? String(c.invite_expires_at) : null,
      disappearingSeconds: c.disappearing_seconds != null ? Number(c.disappearing_seconds) : null,
      isArchived: Number(c.is_archived) === 1,
      isMuted: effectiveIsMuted,
      mutedUntil: effectiveMutedUntil,
      isFavorite: Number(c.is_favorite) === 1,
      isPinned: Number(c.is_pinned) === 1,
      draftText: String(c.draft_text || ''),
      unreadCount: Number(unreadRow?.cnt || 0) > 0 ? Number(unreadRow?.cnt || 0) : Number(c.is_marked_unread) === 1 ? 1 : 0,
      participants,
      lastMessage,
      e2eeReady,
      permissions,
      pendingJoinRequestsCount,
      bannedUsersCount,
      createdAt: String(c.created_at),
      updatedAt: String(c.updated_at),
    };
  });
}

export function getActiveStoriesForUser(
  db: Database.Database,
  viewerId: string,
  isGuest: boolean,
  hub?: RealtimeHub
): StoryGroup[] {
  const nowIso = new Date().toISOString();
  const contactSet = getViewerContactIds(db, viewerId);

  const rows = db
    .prepare(`
      SELECT s.*, u.incon_id, u.username, u.display_name, u.avatar_url, u.status_emoji, u.status_text, u.bio, u.is_guest, u.last_seen_at, u.created_at AS user_created_at,
             us.privacy_last_seen, us.privacy_online, us.privacy_photo, us.privacy_about, us.privacy_stories AS author_privacy_stories,
             EXISTS(SELECT 1 FROM muted_stories ms WHERE ms.user_id = ? AND ms.muted_user_id = s.user_id) AS is_muted
      FROM stories s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN user_settings us ON us.user_id = u.id
      WHERE s.expires_at > ?
        AND u.is_guest = ?
        AND NOT EXISTS (
          SELECT 1 FROM blocks b
          WHERE (b.blocker_id = ? AND b.blocked_id = s.user_id)
             OR (b.blocker_id = s.user_id AND b.blocked_id = ?)
        )
        AND NOT EXISTS (
          SELECT 1 FROM story_privacy_targets spt
          WHERE spt.user_id = s.user_id AND spt.target_user_id = ? AND spt.mode = 'except'
        )
        AND (
          s.user_id = ?
          OR (
            COALESCE(us.privacy_stories, 'contacts') = 'only'
            AND EXISTS (SELECT 1 FROM story_privacy_targets spt WHERE spt.user_id = s.user_id AND spt.target_user_id = ? AND spt.mode = 'only')
          )
          OR (
            COALESCE(us.privacy_stories, 'contacts') != 'only'
            AND (
              s.privacy = 'public'
              OR EXISTS (SELECT 1 FROM contacts c WHERE c.user_id = ? AND c.contact_user_id = s.user_id)
            )
          )
        )
      ORDER BY s.created_at ASC
    `)
    .all(viewerId, nowIso, isGuest ? 1 : 0, viewerId, viewerId, viewerId, viewerId, viewerId, viewerId) as Array<
    Record<string, unknown>
  >;

  const groupsMap = new Map<string, StoryGroup>();

  for (const row of rows) {
    const storyId = String(row.id);
    const authorId = String(row.user_id);

    const viewedRow = db
      .prepare('SELECT 1 FROM story_views WHERE story_id = ? AND viewer_id = ?')
      .get(storyId, viewerId);
    const viewCountRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM story_views WHERE story_id = ?')
      .get(storyId) as { cnt: number };

    let viewers: StoryItem['viewers'] = undefined;
    if (authorId === viewerId) {
      const viewerRows = db
        .prepare(`
          SELECT u.id, u.display_name, u.avatar_url, sv.viewed_at
          FROM story_views sv
          JOIN users u ON u.id = sv.viewer_id
          WHERE sv.story_id = ?
          ORDER BY sv.viewed_at DESC
        `)
        .all(storyId) as Array<{ id: string; display_name: string; avatar_url: string | null; viewed_at: string }>;
      viewers = viewerRows.map((v) => ({
        id: v.id,
        displayName: v.display_name,
        avatarUrl: v.avatar_url,
        viewedAt: v.viewed_at,
      }));
    }

    const reactRows = db
      .prepare('SELECT emoji, user_id FROM story_reactions WHERE story_id = ?')
      .all(storyId) as Array<{ emoji: string; user_id: string }>;
    const reactMap = new Map<string, { count: number; reactedByMe: boolean }>();
    for (const r of reactRows) {
      const prev = reactMap.get(r.emoji) || { count: 0, reactedByMe: false };
      prev.count += 1;
      if (r.user_id === viewerId) prev.reactedByMe = true;
      reactMap.set(r.emoji, prev);
    }

    let overlays: StoryOverlay[] = [];
    if (row.overlays_json) {
      try {
        overlays = JSON.parse(String(row.overlays_json)) as StoryOverlay[];
      } catch {
        overlays = [];
      }
    }

    const authorUser = mapUserRow(
      {
        id: authorId,
        incon_id: row.incon_id,
        username: row.username,
        email: null,
        display_name: row.display_name,
        bio: row.bio,
        avatar_url: row.avatar_url,
        status_emoji: row.status_emoji,
        status_text: row.status_text,
        is_guest: row.is_guest,
        last_seen_at: row.last_seen_at,
        created_at: row.user_created_at,
        privacy_last_seen: row.privacy_last_seen,
        privacy_online: row.privacy_online,
        privacy_photo: row.privacy_photo,
        privacy_about: row.privacy_about,
      },
      hub,
      authorId === viewerId,
      contactSet.has(authorId)
    );

    const story: StoryItem = {
      id: storyId,
      userId: authorId,
      authorName: authorUser.displayName,
      authorAvatar: authorUser.avatarUrl,
      authorInconId: authorUser.inconId,
      type: String(row.type) as StoryItem['type'],
      mediaUrl: row.media_url ? String(row.media_url) : null,
      textContent: row.text_content ? String(row.text_content) : null,
      bgColor: row.bg_color ? String(row.bg_color) : null,
      filterCss: row.filter_css ? String(row.filter_css) : null,
      overlays,
      privacy: String(row.privacy) as StoryItem['privacy'],
      expiresAt: String(row.expires_at),
      createdAt: String(row.created_at),
      viewedByMe: Boolean(viewedRow) || authorId === viewerId,
      viewCount: Number(viewCountRow?.cnt || 0),
      viewers,
      reactions: Array.from(reactMap.entries()).map(([emoji, info]) => ({
        emoji,
        count: info.count,
        reactedByMe: info.reactedByMe,
      })),
    };

    let group = groupsMap.get(authorId);
    if (!group) {
      group = {
        user: authorUser,
        stories: [],
        hasUnseen: false,
        isMuted: Number(row.is_muted) === 1,
        latestAt: story.createdAt,
      };
      groupsMap.set(authorId, group);
    }

    group.stories.push(story);
    if (!story.viewedByMe) group.hasUnseen = true;
    if (story.createdAt > group.latestAt) group.latestAt = story.createdAt;
  }

  return Array.from(groupsMap.values()).sort((a, b) => {
    if (a.user.id === viewerId) return -1;
    if (b.user.id === viewerId) return 1;
    if (Boolean(a.isMuted) !== Boolean(b.isMuted)) return a.isMuted ? 1 : -1;
    if (a.hasUnseen !== b.hasUnseen) return a.hasUnseen ? -1 : 1;
    return b.latestAt.localeCompare(a.latestAt);
  });
}

export function getUserCalls(db: Database.Database, userId: string, hub?: RealtimeHub): CallRecord[] {
  const contactSet = getViewerContactIds(db, userId);
  const rows = db
    .prepare(`
      SELECT c.*,
             u.id AS peer_id, u.incon_id AS peer_incon_id, u.username AS peer_username, u.display_name AS peer_display_name,
             u.bio AS peer_bio, u.avatar_url AS peer_avatar_url, u.is_guest AS peer_is_guest,
             u.last_seen_at AS peer_last_seen_at, u.created_at AS peer_created_at,
             us.privacy_last_seen AS peer_privacy_last_seen, us.privacy_online AS peer_privacy_online,
             us.privacy_photo AS peer_privacy_photo, us.privacy_about AS peer_privacy_about
      FROM calls c
      JOIN users u ON u.id = CASE WHEN c.caller_id = ? THEN c.callee_id ELSE c.caller_id END
      LEFT JOIN user_settings us ON us.user_id = u.id
      WHERE c.caller_id = ? OR c.callee_id = ?
      ORDER BY c.started_at DESC
      LIMIT 100
    `)
    .all(userId, userId, userId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const peerId = String(r.peer_id);
    return {
      id: String(r.id),
      conversationId: r.conversation_id ? String(r.conversation_id) : null,
      callerId: String(r.caller_id),
      calleeId: String(r.callee_id),
      peer: mapUserRow(
        {
          id: peerId,
          incon_id: r.peer_incon_id,
          username: r.peer_username,
          email: null,
          display_name: r.peer_display_name,
          bio: r.peer_bio,
          avatar_url: r.peer_avatar_url,
          is_guest: r.peer_is_guest,
          last_seen_at: r.peer_last_seen_at,
          created_at: r.peer_created_at,
          privacy_last_seen: r.peer_privacy_last_seen,
          privacy_online: r.peer_privacy_online,
          privacy_photo: r.peer_privacy_photo,
          privacy_about: r.peer_privacy_about,
        },
        hub,
        false,
        contactSet.has(peerId)
      ),
      direction: String(r.caller_id) === userId ? 'outgoing' : 'incoming',
      type: String(r.type) as 'audio' | 'video',
      status: String(r.status) as CallRecord['status'],
      startedAt: String(r.started_at),
      answeredAt: r.answered_at ? String(r.answered_at) : null,
      endedAt: r.ended_at ? String(r.ended_at) : null,
      durationSeconds: Number(r.duration_seconds || 0),
    };
  });
}

export function getConversationMediaGallery(
  db: Database.Database,
  conversationId: string,
  userId: string
): ConversationMediaGallery {
  const nowIso = new Date().toISOString();
  const participantCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM conversation_participants WHERE conversation_id = ?').get(conversationId) as {
      cnt: number;
    }
  ).cnt;

  const rows = db
    .prepare(`
      SELECT m.*, u.display_name AS sender_name, u.avatar_url AS sender_avatar
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ?
        AND m.is_deleted = 0
        AND (m.expires_at IS NULL OR m.expires_at > ?)
        AND NOT EXISTS (SELECT 1 FROM hidden_messages hm WHERE hm.message_id = m.id AND hm.user_id = ?)
      ORDER BY m.created_at DESC
      LIMIT 300
    `)
    .all(conversationId, nowIso, userId) as Array<Record<string, unknown>>;

  const media: MessageItem[] = [];
  const audios: MessageItem[] = [];
  const files: MessageItem[] = [];
  const links: ConversationMediaGallery['links'] = [];
  const urlRegex = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi;

  for (const row of rows) {
    const msg = hydrateMessageRow(db, row, userId, participantCount);
    if (msg.type === 'image' || msg.type === 'video' || msg.type === 'gif') {
      if (msg.mediaUrl) media.push(msg);
    } else if (msg.type === 'audio') {
      if (msg.mediaUrl) audios.push(msg);
    } else if (msg.type === 'file') {
      if (msg.mediaUrl) files.push(msg);
    } else if (msg.type === 'text' && msg.content) {
      const matches = msg.content.match(urlRegex);
      if (matches) {
        for (const u of matches) {
          links.push({
            messageId: msg.id,
            senderName: msg.senderName,
            url: u,
            snippet: msg.content.slice(0, 140),
            createdAt: msg.createdAt,
          });
        }
      }
    }
  }

  return { media, audios, files, links };
}
