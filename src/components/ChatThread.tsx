import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowUp,
  BarChart3,
  BellOff,
  Bold,
  Camera,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  Forward,
  HelpCircle,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Maximize2,
  MessageSquare,
  Mic,
  MoreVertical,
  Palette,
  Pause,
  Pencil,
  Phone,
  Pin,
  Play,
  Plus,
  Reply,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Smile,
  Square,
  Star,
  Sticker,
  Terminal,
  Trash2,
  Unlock,
  User,
  Video,
  X,
} from 'lucide-react';
import { apiFetch, isAbortError, uploadFileWithProgress } from '../lib/api.ts';
import { shareContent } from '../lib/nativeBridge.ts';
import { decryptMessagePayload, deriveSharedAesKey, encryptMessagePayload } from '../lib/e2ee.ts';
import {
  formatCallDuration,
  formatChatDayDivider,
  formatFileSize,
  formatLastSeen,
  formatTime,
  isSameCalendarDay,
  parseContactPayload,
  parseLocationPayload,
} from '../lib/format.ts';
import { fetchAuthorizedMediaUrl, isMediaCached, useAuthorizedMediaUrl } from '../lib/media.ts';
import { compressImageFile } from '../lib/mediaCompress.ts';
import { playMessageSentSound } from '../lib/sounds.ts';
import { getWallpaperStyle, resolveBubblePalette } from '../lib/wallpapers.ts';
import type { ChatThemeConfig, ContactItem, ConversationSummary, MessageItem, PollPayload, UserProfile } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { ConversationMediaModal } from './ConversationMediaModal.tsx';
import { DocumentPreviewModal } from './DocumentPreviewModal.tsx';
import { EmojiPicker } from './EmojiPicker.tsx';
import { GroupInfoSheet } from './GroupInfoSheet.tsx';
import { IOSCameraModal } from './IOSCameraModal.tsx';
import { LocationShareModal } from './LocationShareModal.tsx';
import { StickerDrawer, type StickerSelectPayload } from './StickerDrawer.tsx';
import { VoiceMessagePlayer } from './VoiceMessagePlayer.tsx';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';

interface ChatThreadProps {
  conversation: ConversationSummary;
  allConversations: ConversationSummary[];
  contacts: ContactItem[];
  currentUser: UserProfile;
  identityPrivateKey: CryptoKey | null;
  effectiveTheme: ChatThemeConfig;
  appIsDark: boolean;
  enterToSend: boolean;
  compressMedia?: boolean;
  notificationsSound?: boolean;
  autoDownloadWifi?: boolean;
  autoDownloadMobile?: boolean;
  saveToGallery?: boolean;
  focusMessageId?: string | null;
  onConsumedFocusMessage?: () => void;
  typingUserName?: string;
  incomingMessagesVersion: number;
  onBack?: () => void;
  onTyping: (isTyping: boolean) => void;
  onStartCall: (peer: UserProfile, type: 'audio' | 'video', conversationId: string) => void;
  onConversationUpdated: () => void;
  onLeaveConversation: () => void;
  onOpenChatTheme: (conversationId: string) => void;
  onOpenDirectUser?: (userId: string) => void;
  onOpenUserProfile?: (userId: string) => void;
  onOpenPrivacySettings?: () => void;
}

const MAX_RECORD_SECONDS = 300;
const PLAYED_AUDIO_STORAGE_KEY = 'inconchat_played_audio';

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '🔥', '😢'];

function isLightHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return false;
  return 0.299 * r + 0.587 * g + 0.114 * b > 145;
}

function getFileBadge(name: string | null, mime: string | null): string {
  if (name && name.includes('.')) {
    const ext = name.split('.').pop()?.trim().toUpperCase();
    if (ext && ext.length <= 5) return ext;
  }
  if (mime?.includes('pdf')) return 'PDF';
  if (mime?.includes('zip')) return 'ZIP';
  if (mime?.includes('word')) return 'DOC';
  if (mime?.includes('sheet')) return 'XLS';
  if (mime?.includes('csv')) return 'CSV';
  return 'ARQ';
}

function shouldAutoDownloadMedia(wifi: boolean, mobile: boolean): boolean {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & { connection?: { type?: string } };
  const connType = nav.connection?.type;
  if (connType === 'cellular') return mobile;
  if (connType === 'wifi' || connType === 'ethernet') return wifi;
  return wifi || mobile;
}

function ChatAuthorizedImage({
  src,
  alt,
  className,
  autoDownload = true,
  mediaSize,
  onError,
}: {
  src: string;
  alt: string;
  className?: string;
  autoDownload?: boolean;
  mediaSize?: number | null;
  onError?: () => void;
}) {
  const [manualLoad, setManualLoad] = useState(false);
  const canFetch = autoDownload || manualLoad || isMediaCached(src);
  const { resolvedUrl, failed } = useAuthorizedMediaUrl(canFetch ? src : null);

  useEffect(() => {
    if (failed) onError?.();
  }, [failed, onError]);

  if (!canFetch) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={(e) => {
          e.stopPropagation();
          setManualLoad(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            setManualLoad(true);
          }
        }}
        className="flex h-36 w-52 flex-col items-center justify-center gap-1.5 rounded-xl bg-black/15 px-3 text-center text-xs font-semibold dark:bg-white/10"
      >
        <Download className="h-5 w-5" />
        <span>Toque para baixar foto</span>
        {mediaSize ? <span className="font-mono-tabular text-[10px] opacity-75">{formatFileSize(mediaSize)}</span> : null}
      </div>
    );
  }

  if (!resolvedUrl) {
    return <div className="h-44 w-56 animate-pulse rounded-xl bg-black/10 dark:bg-white/10" />;
  }

  return <img src={resolvedUrl} alt={alt} referrerPolicy="no-referrer" onError={onError} className={className} />;
}

function ChatAuthorizedVideo({
  src,
  className,
  autoPlay = false,
  autoDownload = true,
  mediaSize,
  onClick,
}: {
  src: string;
  className?: string;
  autoPlay?: boolean;
  autoDownload?: boolean;
  mediaSize?: number | null;
  onClick?: (e: React.MouseEvent<HTMLVideoElement>) => void;
}) {
  const [manualLoad, setManualLoad] = useState(false);
  const canFetch = autoDownload || manualLoad || isMediaCached(src);
  const { resolvedUrl } = useAuthorizedMediaUrl(canFetch ? src : null);

  if (!canFetch) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setManualLoad(true);
        }}
        className="flex h-44 w-60 flex-col items-center justify-center gap-1.5 rounded-xl bg-black/80 px-4 text-xs font-semibold text-white"
      >
        <Download className="h-5 w-5" />
        <span>Toque para baixar vídeo</span>
        {mediaSize ? <span className="font-mono-tabular text-[10px] text-white/75">{formatFileSize(mediaSize)}</span> : null}
      </button>
    );
  }

  if (!resolvedUrl) {
    return (
      <div className="flex h-48 w-64 items-center justify-center rounded-xl bg-black/80 text-white/70">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  return <video src={resolvedUrl} controls autoPlay={autoPlay} playsInline onClick={onClick} className={className} />;
}

async function triggerAuthorizedDownload(url: string, filename: string) {
  try {
    const resolved = await fetchAuthorizedMediaUrl(url);
    const a = document.createElement('a');
    a.href = resolved;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    // ignore download failure
  }
}

function pickSupportedAudioMime(): { mimeType?: string; ext: string } {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { ext: 'webm' };
  }
  const candidates: Array<{ mime: string; ext: string }> = [
    { mime: 'audio/mp4', ext: 'm4a' },
    { mime: 'audio/webm;codecs=opus', ext: 'webm' },
    { mime: 'audio/webm', ext: 'webm' },
    { mime: 'audio/ogg;codecs=opus', ext: 'ogg' },
    { mime: 'audio/ogg', ext: 'ogg' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mime)) {
      return { mimeType: c.mime, ext: c.ext };
    }
  }
  return { ext: 'webm' };
}

function loadPlayedAudioIds(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(PLAYED_AUDIO_STORAGE_KEY);
    if (!raw) return {};
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return {};
    const map: Record<string, boolean> = {};
    for (const id of arr) {
      if (typeof id === 'string') map[id] = true;
    }
    return map;
  } catch {
    return {};
  }
}

function highlightPlainText(text: string, highlightTerm: string, keyPrefix: string): ReactNode {
  const q = highlightTerm.trim();
  if (!q || !text) return <IosEmojiText key={keyPrefix} text={text} enableFormatting={false} />;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  if (parts.length === 1) return <IosEmojiText key={keyPrefix} text={text} enableFormatting={false} />;
  return (
    <Fragment key={keyPrefix}>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark
            key={`${keyPrefix}-hl-${idx}`}
            className="rounded-[3px] bg-[#FFE600]/85 px-0.5 text-black dark:bg-[#FFD60A] dark:text-black"
          >
            <IosEmojiText text={part} enableFormatting={false} />
          </mark>
        ) : (
          <IosEmojiText key={`${keyPrefix}-txt-${idx}`} text={part} enableFormatting={false} />
        )
      )}
    </Fragment>
  );
}

const CHAT_BOLD_REGEX = /(\*\*[^\s*](?:[^*\n]*?[^\s*])?\*\*|\*[^\s*](?:[^*\n]*?[^\s*])?\*)/g;

function highlightSearchFragment(text: string, highlightTerm: string, keyPrefix: string): ReactNode {
  if (!text) return null;
  if (!text.includes('*')) return highlightPlainText(text, highlightTerm, keyPrefix);
  const boldParts = text.split(CHAT_BOLD_REGEX);
  if (boldParts.length === 1) return highlightPlainText(text, highlightTerm, keyPrefix);
  return (
    <Fragment key={keyPrefix}>
      {boldParts.map((part, idx) => {
        if (!part) return null;
        if (idx % 2 === 1) {
          const inner = part.startsWith('**') && part.endsWith('**') ? part.slice(2, -2) : part.slice(1, -1);
          return (
            <strong key={`${keyPrefix}-b-${idx}`} className="font-bold">
              {highlightPlainText(inner, highlightTerm, `${keyPrefix}-b-${idx}`)}
            </strong>
          );
        }
        return highlightPlainText(part, highlightTerm, `${keyPrefix}-n-${idx}`);
      })}
    </Fragment>
  );
}

function parsePollPayload(raw: string): PollPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PollPayload>;
    if (!parsed || typeof parsed.question !== 'string' || !Array.isArray(parsed.options)) return null;
    return {
      question: parsed.question,
      allowMultiple: Boolean(parsed.allowMultiple),
      options: parsed.options.map((o, idx) => ({
        id: typeof o?.id === 'string' ? o.id : `opt_${idx}`,
        text: typeof o?.text === 'string' ? o.text : '',
        voterIds: Array.isArray(o?.voterIds) ? o.voterIds.map(String) : [],
      })),
    };
  } catch {
    return null;
  }
}

function renderMentionsSegment(
  content: string,
  mentionTokens: string[],
  highlightTerm: string,
  keyPrefix: string
): ReactNode {
  if (!content) return content;
  if (mentionTokens.length === 0) {
    return highlightSearchFragment(content, highlightTerm, `${keyPrefix}-plain`);
  }
  const escaped = mentionTokens
    .filter((t) => t.trim().length > 0)
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return highlightSearchFragment(content, highlightTerm, `${keyPrefix}-plain`);
  const regex = new RegExp(`(@(?:${escaped.join('|')}))(?![\\p{L}\\p{N}_])`, 'giu');
  const parts = content.split(regex);
  if (parts.length === 1) return highlightSearchFragment(content, highlightTerm, `${keyPrefix}-plain`);
  return parts.map((part, i) => {
    if (i % 2 === 1) {
      return (
        <span key={`${keyPrefix}-m-${i}`} className="font-semibold underline decoration-current/45 underline-offset-2">
          {highlightSearchFragment(part, highlightTerm, `${keyPrefix}-m-${i}`)}
        </span>
      );
    }
    return highlightSearchFragment(part, highlightTerm, `${keyPrefix}-t-${i}`);
  });
}

function renderMessageTextWithMentions(
  content: string,
  mentionTokens: string[],
  highlightTerm = ''
): ReactNode {
  if (!content) return content;
  const urlRegex = /(https?:\/\/[^\s<>()]+)/gi;
  const segments = content.split(urlRegex);
  if (segments.length === 1) {
    return renderMentionsSegment(content, mentionTokens, highlightTerm, 'seg-0');
  }
  return segments.map((seg, idx) => {
    if (idx % 2 === 1 && /^https?:\/\//i.test(seg)) {
      const cleanUrl = seg.replace(/[.,;!?):]+$/, '');
      const trailing = seg.slice(cleanUrl.length);
      return (
        <span key={`url-wrap-${idx}`}>
          <a
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="break-all text-[#007AFF] underline underline-offset-2 dark:text-[#0A84FF]"
          >
            {highlightSearchFragment(cleanUrl, highlightTerm, `url-${idx}`)}
          </a>
          {trailing}
        </span>
      );
    }
    return <span key={`txt-${idx}`}>{renderMentionsSegment(seg, mentionTokens, highlightTerm, `seg-${idx}`)}</span>;
  });
}

export function ChatThread({
  conversation,
  allConversations,
  contacts,
  currentUser,
  identityPrivateKey,
  effectiveTheme,
  appIsDark,
  enterToSend,
  compressMedia = true,
  notificationsSound = true,
  autoDownloadWifi = true,
  autoDownloadMobile = false,
  saveToGallery = false,
  focusMessageId = null,
  onConsumedFocusMessage,
  typingUserName,
  incomingMessagesVersion,
  onBack,
  onTyping,
  onStartCall,
  onConversationUpdated,
  onLeaveConversation,
  onOpenChatTheme,
  onOpenDirectUser,
  onOpenUserProfile,
  onOpenPrivacySettings,
}: ChatThreadProps) {
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [decryptedMap, setDecryptedMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState(conversation.draftText || '');
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageItem | null>(null);
  const [forwardingMsgs, setForwardingMsgs] = useState<MessageItem[]>([]);
  const [contextMsgId, setContextMsgId] = useState<string | null>(null);
  const [reactingMsgId, setReactingMsgId] = useState<string | null>(null);
  const [reactionDetailsMsgId, setReactionDetailsMsgId] = useState<string | null>(null);
  const [reactionFilterEmoji, setReactionFilterEmoji] = useState<string>('all');
  const [reactionBusyMsgId, setReactionBusyMsgId] = useState<string | null>(null);
  const [holdingMsgId, setHoldingMsgId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [commandBusy, setCommandBusy] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiTab, setEmojiTab] = useState<'emojis' | 'stickers'>('emojis');
  const [showAttachSheet, setShowAttachSheet] = useState(false);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [showContactPicker, setShowContactPicker] = useState(false);
  const [showPollModal, setShowPollModal] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollAllowMultiple, setPollAllowMultiple] = useState(false);
  const [creatingPoll, setCreatingPoll] = useState(false);
  const [votingPollMsgId, setVotingPollMsgId] = useState<string | null>(null);
  const [infoMsgId, setInfoMsgId] = useState<string | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<{ url: string; type: 'image' | 'video'; name?: string | null } | null>(null);
  const [brokenImgIds, setBrokenImgIds] = useState<Record<string, boolean>>({});
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [showMediaGallery, setShowMediaGallery] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{
    url: string;
    mime?: string | null;
    name?: string | null;
    size?: number | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { mode: 'single'; msg: MessageItem }
    | { mode: 'batch'; msgIds: string[] }
    | null
  >(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [recordState, setRecordState] = useState<'idle' | 'recording' | 'paused' | 'preview'>('idle');
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordLevels, setRecordLevels] = useState<number[]>(() => Array(20).fill(0.2));
  const [previewAudio, setPreviewAudio] = useState<{ url: string; file: File } | null>(null);
  const [playedAudioIds, setPlayedAudioIds] = useState<Record<string, boolean>>(loadPlayedAudioIds);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [forwardNotice, setForwardNotice] = useState<string | null>(null);
  const [forwardSearch, setForwardSearch] = useState('');
  const [forwardSelectedKeys, setForwardSelectedKeys] = useState<string[]>([]);
  const [forwardSending, setForwardSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (forwardingMsgs.length > 0 && !forwardSending) {
        setForwardingMsgs([]);
      } else if (contextMsgId) {
        setContextMsgId(null);
      } else if (showAttachSheet) {
        setShowAttachSheet(false);
      } else if (selectionMode) {
        setSelectionMode(false);
        setSelectedMsgIds([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [forwardingMsgs.length, forwardSending, contextMsgId, showAttachSheet, selectionMode]);

  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isNearBottomRef = useRef(true);
  const forceScrollRef = useRef(true);
  const hydratedConvIdRef = useRef<string | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const meterTimerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const cancelRecordingRef = useRef(false);
  const previewUrlRef = useRef<string | null>(null);

  const typingTimeoutRef = useRef<number | null>(null);
  const draftTimeoutRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  const otherParticipant =
    conversation.type === 'direct'
      ? conversation.participants.find((p) => p.user.id !== currentUser.id)
      : undefined;
  const otherUser = otherParticipant?.user;

  const myParticipant = conversation.participants.find((p) => p.user.id === currentUser.id);
  const isGroupAdminOrOwner =
    conversation.type === 'group' && (myParticipant?.role === 'owner' || myParticipant?.role === 'admin');
  const isLockedGroupForMember =
    conversation.type === 'group' && !isGroupAdminOrOwner && conversation.permissions?.sendMessages === 'admins';
  const canSendMessages =
    conversation.type !== 'group' || isGroupAdminOrOwner || conversation.permissions?.sendMessages !== 'admins';
  const canComposeCurrent = canSendMessages || (isLockedGroupForMember && Boolean(replyTo));
  const canSendMedia =
    canSendMessages &&
    (conversation.type !== 'group' || isGroupAdminOrOwner || conversation.permissions?.sendMedia !== 'admins');

  const mentionTokens = useMemo(() => {
    if (conversation.type !== 'group') return [];
    const tokens: string[] = [];
    for (const p of conversation.participants) {
      if (p.user.displayName) tokens.push(p.user.displayName);
      if (p.user.username) tokens.push(p.user.username);
    }
    return tokens;
  }, [conversation.type, conversation.participants]);

  const mentionCandidates = useMemo(() => {
    if (conversation.type !== 'group' || mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return conversation.participants
      .filter((p) => p.user.id !== currentUser.id)
      .filter(
        (p) =>
          !q ||
          p.user.displayName.toLowerCase().includes(q) ||
          (p.user.username && p.user.username.toLowerCase().includes(q))
      )
      .slice(0, 6);
  }, [conversation.type, conversation.participants, currentUser.id, mentionQuery]);

  const slashCommands = useMemo(() => {
    const items: Array<{
      id: string;
      aliases: string[];
      command: string;
      title: string;
      description: string;
      kind: 'server' | 'local';
      icon:
        | 'lock'
        | 'unlock'
        | 'shield'
        | 'info'
        | 'theme'
        | 'media'
        | 'camera'
        | 'location'
        | 'contact'
        | 'clear'
        | 'help'
        | 'mute'
        | 'favorite'
        | 'poll';
    }> = [];

    if (isGroupAdminOrOwner) {
      items.push(
        {
          id: 'fechar',
          aliases: ['fechar', 'close', 'trancar'],
          command: '/fechar',
          title: 'Fechar grupo',
          description: 'Somente administradores ou o dono podem enviar mensagens',
          kind: 'server',
          icon: 'lock',
        },
        {
          id: 'abrir',
          aliases: ['abrir', 'open', 'destrancar'],
          command: '/abrir',
          title: 'Abrir grupo',
          description: 'Todos os participantes voltam a enviar mensagens',
          kind: 'server',
          icon: 'unlock',
        },
        {
          id: 'aprovacao',
          aliases: ['aprovacao', 'approval'],
          command: '/aprovacao',
          title: 'Aprovação de novos membros',
          description: conversation.permissions?.requireJoinApproval
            ? 'Desativar aprovação obrigatória para entrar'
            : 'Exigir aprovação de admin para entrar no grupo',
          kind: 'server',
          icon: 'shield',
        }
      );
    }

    items.push(
      {
        id: 'foto',
        aliases: ['foto', 'camera', 'captura'],
        command: '/foto',
        title: 'Câmera iOS',
        description: 'Tirar uma fotografia ou gravar vídeo',
        kind: 'local',
        icon: 'camera',
      },
      {
        id: 'galeria',
        aliases: ['galeria', 'upload', 'arquivo'],
        command: '/galeria',
        title: 'Galeria de fotos e vídeos',
        description: 'Escolher arquivo de mídia da galeria',
        kind: 'local',
        icon: 'media',
      },
      {
        id: 'local',
        aliases: ['local', 'mapa', 'gps', 'localizacao'],
        command: '/local',
        title: 'Compartilhar localização',
        description: 'Enviar endereço e mapa GPS',
        kind: 'local',
        icon: 'location',
      },
      {
        id: 'contato',
        aliases: ['contato', 'cartao', 'vcard'],
        command: '/contato',
        title: 'Compartilhar contato',
        description: 'Enviar cartão de visita de um contato',
        kind: 'local',
        icon: 'contact',
      },
      {
        id: 'enquete',
        aliases: ['enquete', 'poll', 'votacao'],
        command: '/enquete',
        title: 'Criar enquete',
        description: 'Abrir votação em tempo real nesta conversa',
        kind: 'local',
        icon: 'poll',
      },
      {
        id: 'info',
        aliases: ['info', 'dados', 'grupo'],
        command: '/info',
        title: conversation.type === 'group' ? 'Informações do grupo' : 'Detalhes do contato',
        description: 'Abrir perfil, membros e configurações',
        kind: 'local',
        icon: 'info',
      },
      {
        id: 'tema',
        aliases: ['tema', 'theme', 'cores'],
        command: '/tema',
        title: 'Tema da conversa',
        description: 'Personalizar papel de parede e bolhas',
        kind: 'local',
        icon: 'theme',
      },
      {
        id: 'midias',
        aliases: ['midias', 'midia', 'media', 'arquivos'],
        command: '/midias',
        title: 'Mídias e arquivos',
        description: 'Ver fotos, vídeos, links e documentos compartilhados',
        kind: 'local',
        icon: 'media',
      },
      {
        id: 'silenciar',
        aliases: ['silenciar', 'mute', 'notificacoes'],
        command: '/silenciar',
        title: conversation.isMuted ? 'Reativar notificações' : 'Silenciar conversa',
        description: conversation.isMuted ? 'Voltar a receber alertas desta conversa' : 'Silenciar avisos desta conversa',
        kind: 'local',
        icon: 'mute',
      },
      {
        id: 'favorito',
        aliases: ['favorito', 'favoritar', 'star'],
        command: '/favorito',
        title: conversation.isFavorite ? 'Remover dos favoritos' : 'Favoritar conversa',
        description: conversation.isFavorite ? 'Retirar conversa da lista de favoritos' : 'Destacar conversa nos favoritos',
        kind: 'local',
        icon: 'favorite',
      },
      {
        id: 'limpar',
        aliases: ['limpar', 'clear'],
        command: '/limpar',
        title: 'Limpar texto',
        description: 'Limpar texto digitado no campo de mensagem',
        kind: 'local',
        icon: 'clear',
      },
      {
        id: 'ajuda',
        aliases: ['ajuda', 'help', 'comandos'],
        command: '/ajuda',
        title: 'Ajuda e atalhos',
        description: 'Dicas sobre recursos e comandos rápidos',
        kind: 'local',
        icon: 'help',
      }
    );

    return items;
  }, [isGroupAdminOrOwner, conversation.type, conversation.permissions?.requireJoinApproval, conversation.isMuted, conversation.isFavorite]);

  const slashCandidates = useMemo(() => {
    if (slashQuery === null || editingMsg) return [];
    const q = slashQuery.toLowerCase();
    if (!q) return slashCommands;
    return slashCommands.filter(
      (c) =>
        c.id.includes(q) ||
        c.aliases.some((a) => a.startsWith(q)) ||
        c.title.toLowerCase().includes(q)
    );
  }, [slashQuery, editingMsg, slashCommands]);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    listEndRef.current?.scrollIntoView({ behavior });
  };

  const cleanupRecordingResources = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (meterTimerRef.current) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordStreamRef.current = null;
  };

  const clearPreviewAudio = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewAudio(null);
  };

  const stopActiveRecording = (shouldDiscard: boolean) => {
    cancelRecordingRef.current = shouldDiscard;
    cleanupRecordingResources();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (shouldDiscard) {
      clearPreviewAudio();
      setRecordState('idle');
      setRecordSeconds(0);
      setRecordLevels(Array(20).fill(0.2));
    }
  };

  const markAudioPlayed = (msgId: string) => {
    setPlayedAudioIds((prev) => {
      if (prev[msgId]) return prev;
      const next = { ...prev, [msgId]: true };
      try {
        const keys = Object.keys(next).slice(-300);
        window.localStorage.setItem(PLAYED_AUDIO_STORAGE_KEY, JSON.stringify(keys));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const fetchMessages = async () => {
    try {
      const res = await apiFetch<{ messages: MessageItem[]; hasMore?: boolean }>(
        `/api/conversations/${conversation.id}/messages?limit=50`
      );
      setMessages((prev) => {
        const pendingLocal = prev.filter((m) => m.deliveryStatus === 'sending' || m.deliveryStatus === 'failed');
        const serverIds = new Set(res.messages.map((m) => m.id));
        const olderKept = prev.filter((m) => !m.id.startsWith('temp-') && !serverIds.has(m.id));
        const keptPending = pendingLocal.filter((m) => !serverIds.has(m.id));
        return [...olderKept, ...res.messages, ...keptPending].sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt)
        );
      });
      setHasMoreMessages((prev) => prev || Boolean(res.hasMore));

      apiFetch(`/api/conversations/${conversation.id}/read`, { method: 'POST' })
        .then(() => onConversationUpdated())
        .catch(() => {});
    } catch {
      // ignore transient network errors
    } finally {
      setLoading(false);
      requestAnimationFrame(() => {
        hydratedConvIdRef.current = conversation.id;
      });
    }
  };

  const loadOlderMessages = async () => {
    if (loadingOlder || !hasMoreMessages || messages.length === 0) return;
    const firstServerMsg = messages.find((m) => !m.id.startsWith('temp-'));
    if (!firstServerMsg) return;
    setLoadingOlder(true);
    const el = scrollContainerRef.current;
    const prevScrollHeight = el ? el.scrollHeight : 0;
    try {
      const res = await apiFetch<{ messages: MessageItem[]; hasMore?: boolean }>(
        `/api/conversations/${conversation.id}/messages?limit=50&before=${encodeURIComponent(firstServerMsg.createdAt)}`
      );
      setHasMoreMessages(Boolean(res.hasMore));
      setMessages((prev) => {
        const existing = new Set(prev.map((m) => m.id));
        const olderUnique = res.messages.filter((m) => !existing.has(m.id));
        return [...olderUnique, ...prev];
      });
      if (el) {
        requestAnimationFrame(() => {
          el.scrollTop += el.scrollHeight - prevScrollHeight;
        });
      }
    } catch {
      // ignore
    } finally {
      setLoadingOlder(false);
    }
  };

  // Reset thread state cleanly on conversation change
  useEffect(() => {
    if (draftTimeoutRef.current) window.clearTimeout(draftTimeoutRef.current);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    stopActiveRecording(true);

    hydratedConvIdRef.current = null;
    setMessages([]);
    setLoading(true);
    setText(conversation.draftText || '');
    setReplyTo(null);
    setEditingMsg(null);
    setContextMsgId(null);
    setReactionDetailsMsgId(null);
    setReactionFilterEmoji('all');
    setSelectionMode(false);
    setSelectedMsgIds([]);
    setForwardingMsgs([]);
    setMentionQuery(null);
    setHasMoreMessages(false);
    setShowAttachSheet(false);
    setShowLocationModal(false);
    setShowContactPicker(false);
    setLightboxMedia(null);
    setShowMediaGallery(false);
    setPreviewDoc(null);
    setDeleteTarget(null);
    setShowEmojiPicker(false);
    setSearchQuery('');
    setShowSearch(false);
    setActiveMatchIdx(0);
    setHighlightedMsgId(null);
    setError(null);
    forceScrollRef.current = !focusMessageId;
    isNearBottomRef.current = !focusMessageId;
    setShowScrollDown(false);
    fetchMessages();

    return () => {
      if (draftTimeoutRef.current) window.clearTimeout(draftTimeoutRef.current);
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      uploadAbortRef.current?.abort();
      stopActiveRecording(true);
    };
  }, [conversation.id]);

  useEffect(() => {
    fetchMessages();
  }, [incomingMessagesVersion]);

  useEffect(() => {
    if (messages.length === 0 || focusMessageId) return;
    if (forceScrollRef.current || isNearBottomRef.current) {
      scrollToBottom(forceScrollRef.current ? 'auto' : 'smooth');
      forceScrollRef.current = false;
    }
  }, [messages.length, focusMessageId]);

  const matchedMessageIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const matched: string[] = [];
    for (const m of messages) {
      if (m.isDeleted || m.type === 'system') continue;
      let searchable = m.mediaName || '';
      if (m.type === 'e2ee') {
        searchable += ` ${decryptedMap[m.id] || ''}`;
      } else if (m.type === 'location') {
        const loc = parseLocationPayload(m.content);
        if (loc) searchable += ` ${loc.label}`;
      } else if (m.type === 'contact') {
        const c = parseContactPayload(m.content);
        if (c) searchable += ` ${c.displayName} ${c.inconId}`;
      } else if (m.type === 'poll') {
        const p = parsePollPayload(m.content);
        if (p) searchable += ` ${p.question} ${p.options.map((o) => o.text).join(' ')}`;
      } else {
        searchable += ` ${m.content}`;
      }
      if (searchable.toLowerCase().includes(q)) {
        matched.push(m.id);
      }
    }
    return matched;
  }, [messages, decryptedMap, searchQuery]);

  // Background server search to merge older unpaged matches without wiping visible conversation
  useEffect(() => {
    const q = searchQuery.trim();
    if (!showSearch || q.length < 2) return;
    const timer = window.setTimeout(() => {
      apiFetch<{ messages: MessageItem[] }>(
        `/api/conversations/${conversation.id}/messages?q=${encodeURIComponent(q)}&limit=100`
      )
        .then((res) => {
          if (!res.messages || res.messages.length === 0) return;
          setMessages((prev) => {
            const existing = new Set(prev.map((m) => m.id));
            const additions = res.messages.filter((m) => !existing.has(m.id));
            if (additions.length === 0) return prev;
            return [...prev, ...additions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          });
        })
        .catch(() => {});
    }, 240);
    return () => window.clearTimeout(timer);
  }, [conversation.id, searchQuery, showSearch]);

  useEffect(() => {
    if (showSearch) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [showSearch]);

  useEffect(() => {
    if (!searchQuery.trim() || matchedMessageIds.length === 0) {
      setActiveMatchIdx(0);
      return;
    }
    setActiveMatchIdx(matchedMessageIds.length - 1);
  }, [searchQuery, matchedMessageIds.length]);

  useEffect(() => {
    if (!showSearch || !searchQuery.trim() || matchedMessageIds.length === 0) return;
    const targetId = matchedMessageIds[activeMatchIdx];
    if (!targetId) return;
    setHighlightedMsgId(targetId);
    const el = document.getElementById(`msg-${targetId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = window.setTimeout(() => {
      setHighlightedMsgId((cur) => (cur === targetId ? null : cur));
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [activeMatchIdx, matchedMessageIds, showSearch, searchQuery]);

  useEffect(() => {
    if (!focusMessageId || loading) return;
    const found = messages.some((m) => m.id === focusMessageId);
    if (found) {
      requestAnimationFrame(() => {
        const el = document.getElementById(`msg-${focusMessageId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      setHighlightedMsgId(focusMessageId);
      onConsumedFocusMessage?.();
      const timer = window.setTimeout(() => {
        setHighlightedMsgId((cur) => (cur === focusMessageId ? null : cur));
      }, 2200);
      return () => window.clearTimeout(timer);
    } else if (hasMoreMessages && !loadingOlder) {
      void loadOlderMessages();
    } else {
      onConsumedFocusMessage?.();
    }
  }, [focusMessageId, loading, messages, hasMoreMessages, loadingOlder]);

  // Auto-resize composer textarea comfortably
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(120, Math.max(36, el.scrollHeight))}px`;
  }, [text]);

  // Decrypt E2EE messages if shared key can be derived
  useEffect(() => {
    if (!identityPrivateKey || !otherParticipant?.e2eePublicKey) return;
    const e2eeMsgs = messages.filter((m) => m.type === 'e2ee' && !m.isDeleted && !decryptedMap[m.id]);
    if (e2eeMsgs.length === 0) return;

    let cancelled = false;
    deriveSharedAesKey(identityPrivateKey, otherParticipant.e2eePublicKey)
      .then(async (sharedKey) => {
        const nextEntries: Record<string, string> = {};
        for (const msg of e2eeMsgs) {
          try {
            nextEntries[msg.id] = await decryptMessagePayload(sharedKey, msg.content);
          } catch {
            nextEntries[msg.id] = '[Não foi possível descriptografar com esta chave]';
          }
        }
        if (!cancelled && Object.keys(nextEntries).length > 0) {
          setDecryptedMap((prev) => ({ ...prev, ...nextEntries }));
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [messages, identityPrivateKey, otherParticipant?.e2eePublicKey]);

  const handleScrollMessages = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 140;
    isNearBottomRef.current = nearBottom;
    setShowScrollDown(!nearBottom && messages.length > 0);
  };

  const handleTextChange = (val: string, cursorPos?: number) => {
    setText(val);
    onTyping(true);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => onTyping(false), 2000);

    if (conversation.type === 'group') {
      const caret = cursorPos ?? textareaRef.current?.selectionStart ?? val.length;
      const beforeCaret = val.slice(0, caret);
      const match = beforeCaret.match(/(?:^|\s)@([^\s@]{0,24})$/);
      setMentionQuery(match ? match[1] : null);
    } else {
      setMentionQuery(null);
    }

    if (!editingMsg) {
      const slashMatch = val.match(/^\/([a-z0-9_-]{0,20})$/i);
      setSlashQuery(slashMatch ? slashMatch[1].toLowerCase() : null);
    } else {
      setSlashQuery(null);
    }

    const targetConvId = conversation.id;
    const isEditing = Boolean(editingMsg);
    if (draftTimeoutRef.current) window.clearTimeout(draftTimeoutRef.current);
    draftTimeoutRef.current = window.setTimeout(() => {
      if (!isEditing) {
        apiFetch(`/api/conversations/${targetConvId}`, {
          method: 'PATCH',
          body: JSON.stringify({ draftText: val }),
        }).catch(() => {});
      }
    }, 600);
  };

  const handleInsertMention = (member: UserProfile) => {
    const caret = textareaRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret);
    const after = text.slice(caret);
    const updatedBefore = before.replace(/@([^\s@]{0,24})$/, `@${member.displayName} `);
    const nextText = `${updatedBefore}${after}`;
    setMentionQuery(null);
    handleTextChange(nextText, updatedBefore.length);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(updatedBefore.length, updatedBefore.length);
      }
    });
  };

  const dispatchOptimisticText = async (
    tempId: string,
    plaintext: string,
    replyTarget: MessageItem | null
  ) => {
    try {
      let msgType: MessageItem['type'] = 'text';
      let payloadContent = plaintext;

      if (conversation.e2eeReady && identityPrivateKey && otherParticipant?.e2eePublicKey) {
        const sharedKey = await deriveSharedAesKey(identityPrivateKey, otherParticipant.e2eePublicKey);
        payloadContent = await encryptMessagePayload(sharedKey, plaintext);
        msgType = 'e2ee';
      }

      const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type: msgType,
          content: payloadContent,
          replyToId: replyTarget?.id || null,
        }),
      });

      if (msgType === 'e2ee') {
        setDecryptedMap((prev) => ({ ...prev, [res.message.id]: plaintext }));
      }

      setMessages((prev) => {
        const alreadyHasServer = prev.some((m) => m.id === res.message.id);
        if (alreadyHasServer) {
          return prev.filter((m) => m.id !== tempId);
        }
        return prev.map((m) => (m.id === tempId ? res.message : m));
      });
      if (notificationsSound) playMessageSentSound();
      onConversationUpdated();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Falha ao enviar mensagem.';
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempId
            ? { ...m, deliveryStatus: 'failed', errorText: errMsg }
            : m
        )
      );
    }
  };

  const executeSlashCommand = async (rawCommand: string) => {
    const clean = rawCommand.trim().toLowerCase().replace(/^\//, '');
    const matched = slashCommands.find((c) => c.id === clean || c.aliases.includes(clean));
    if (!matched) {
      setError(`Comando /${clean} não disponível nesta conversa.`);
      return;
    }

    setError(null);
    setSlashQuery(null);
    setMentionQuery(null);
    setText('');
    onTyping(false);

    if (draftTimeoutRef.current) {
      window.clearTimeout(draftTimeoutRef.current);
      draftTimeoutRef.current = null;
    }

    if (matched.kind === 'local') {
      if (matched.id === 'info') setShowInfo(true);
      else if (matched.id === 'tema') onOpenChatTheme(conversation.id);
      else if (matched.id === 'midias') setShowMediaGallery(true);
      else if (matched.id === 'foto') setCameraModalOpen(true);
      else if (matched.id === 'galeria') mediaInputRef.current?.click();
      else if (matched.id === 'local') setShowLocationModal(true);
      else if (matched.id === 'contato') setShowContactPicker(true);
      else if (matched.id === 'enquete') {
        setPollQuestion('');
        setPollOptions(['', '']);
        setPollAllowMultiple(false);
        setShowPollModal(true);
      }
      else if (matched.id === 'silenciar') {
        void apiFetch('/api/conversations/batch', {
          method: 'POST',
          body: JSON.stringify({
            conversationIds: [conversation.id],
            action: conversation.isMuted ? 'unmute' : 'mute',
          }),
        })
          .then(() => {
            onConversationUpdated();
            setError(conversation.isMuted ? 'Notificações desta conversa reativadas.' : 'Conversa silenciada.');
            window.setTimeout(() => setError(null), 2600);
          })
          .catch(() => setError('Não foi possível alterar notificações.'));
      }
      else if (matched.id === 'favorito') {
        void apiFetch('/api/conversations/batch', {
          method: 'POST',
          body: JSON.stringify({
            conversationIds: [conversation.id],
            action: conversation.isFavorite ? 'unfavorite' : 'favorite',
          }),
        })
          .then(() => {
            onConversationUpdated();
            setError(conversation.isFavorite ? 'Conversa removida dos favoritos.' : 'Conversa adicionada aos favoritos.');
            window.setTimeout(() => setError(null), 2600);
          })
          .catch(() => setError('Não foi possível atualizar favoritos.'));
      }
      else if (matched.id === 'limpar') {
        setText('');
        onTyping(false);
      }
      else if (matched.id === 'ajuda') {
        setError('Comandos: /foto, /galeria, /local, /contato, /silenciar, /favorito, /tema, /midias, /info, /limpar');
        window.setTimeout(() => setError(null), 5000);
      }
      return;
    }

    setCommandBusy(true);
    try {
      forceScrollRef.current = true;
      const res = await apiFetch<{ message?: MessageItem }>(`/api/conversations/${conversation.id}/command`, {
        method: 'POST',
        body: JSON.stringify({ command: matched.id }),
      });
      if (res.message) {
        setMessages((prev) => (prev.some((m) => m.id === res.message!.id) ? prev : [...prev, res.message!]));
      }
      if (notificationsSound) playMessageSentSound();
      onConversationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar comando.');
    } finally {
      setCommandBusy(false);
    }
  };

  const handleSend = async () => {
    const trimmed = text.trim();
    if (!trimmed || !canComposeCurrent || commandBusy) return;
    setError(null);
    setMentionQuery(null);
    setSlashQuery(null);
    onTyping(false);

    if (draftTimeoutRef.current) {
      window.clearTimeout(draftTimeoutRef.current);
      draftTimeoutRef.current = null;
    }

    if (!editingMsg && /^\/[a-z0-9_-]+$/i.test(trimmed)) {
      await executeSlashCommand(trimmed);
      return;
    }

    if (editingMsg) {
      try {
        await apiFetch(`/api/messages/${editingMsg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ content: trimmed }),
        });
        setEditingMsg(null);
        setText('');
        fetchMessages();
        onConversationUpdated();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao editar mensagem.');
      }
      return;
    }

    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const isE2ee = Boolean(conversation.e2eeReady && identityPrivateKey && otherParticipant?.e2eePublicKey);
    const replyTarget = replyTo;

    const optimisticMsg: MessageItem = {
      id: tempId,
      conversationId: conversation.id,
      senderId: currentUser.id,
      senderName: currentUser.displayName,
      senderAvatar: currentUser.avatarUrl,
      type: isE2ee ? 'e2ee' : 'text',
      content: trimmed,
      mediaUrl: null,
      mediaMime: null,
      mediaSize: null,
      mediaName: null,
      replyToId: replyTarget?.id || null,
      replyToPreview: replyTarget
        ? {
            id: replyTarget.id,
            senderName: replyTarget.senderName,
            content: getReplyPreviewText(replyTarget),
            type: replyTarget.type,
          }
        : null,
      forwardedFromId: null,
      isEdited: false,
      isDeleted: false,
      isPinned: false,
      isStarred: false,
      deliveryStatus: 'sending',
      expiresAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: null,
      reactions: [],
    };

    if (isE2ee) {
      setDecryptedMap((prev) => ({ ...prev, [tempId]: trimmed }));
    }

    forceScrollRef.current = true;
    setMessages((prev) => [...prev, optimisticMsg]);
    setText('');
    setReplyTo(null);

    await dispatchOptimisticText(tempId, trimmed, replyTarget);
  };

  const handleRetryFailed = async (failedMsg: MessageItem) => {
    const plaintext =
      failedMsg.type === 'e2ee'
        ? decryptedMap[failedMsg.id] || failedMsg.content
        : failedMsg.content;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === failedMsg.id ? { ...m, deliveryStatus: 'sending', errorText: undefined } : m
      )
    );
    await dispatchOptimisticText(failedMsg.id, plaintext, null);
  };

  const sendSelectedMediaFile = async (picked: File) => {
    setError(null);
    setShowAttachSheet(false);
    setUploadPct(0);

    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    try {
      const fileToSend =
        compressMedia && picked.type.startsWith('image/') && picked.type !== 'image/gif'
          ? await compressImageFile(picked)
          : picked;

      const uploaded = await uploadFileWithProgress(
        fileToSend,
        setUploadPct,
        undefined,
        controller.signal
      );
      let type: MessageItem['type'] = 'file';
      if (uploaded.mime === 'image/gif') type = 'gif';
      else if (uploaded.mime.startsWith('image/')) type = 'image';
      else if (uploaded.mime.startsWith('video/')) type = 'video';
      else if (uploaded.mime.startsWith('audio/')) type = 'audio';

      forceScrollRef.current = true;
      const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type,
          content: type === 'file' ? uploaded.name : '',
          mediaUrl: uploaded.url,
          mediaMime: uploaded.mime,
          mediaSize: uploaded.size,
          mediaName: uploaded.name,
          replyToId: replyTo?.id || null,
        }),
      });

      setReplyTo(null);
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      if (notificationsSound) playMessageSentSound();
      onConversationUpdated();
    } catch (err) {
      if (isAbortError(err)) {
        setError('Envio cancelado.');
      } else {
        setError(err instanceof Error ? err.message : 'Falha ao enviar arquivo.');
      }
    } finally {
      uploadAbortRef.current = null;
      setUploadPct(null);
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;
    await sendSelectedMediaFile(picked);
  };

  const handleSendSticker = async (payload: StickerSelectPayload) => {
    setShowEmojiPicker(false);
    setShowAttachSheet(false);
    setError(null);
    try {
      forceScrollRef.current = true;
      const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type: payload.kind === 'gif' ? 'gif' : 'sticker',
          content: payload.content,
          mediaUrl: payload.mediaUrl || null,
          mediaMime: payload.kind === 'gif' ? 'image/gif' : payload.kind === 'image' ? 'image/png' : null,
          mediaName: payload.label || null,
          replyToId: replyTo?.id || null,
        }),
      });
      setReplyTo(null);
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      if (notificationsSound) playMessageSentSound();
      onConversationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar figurinha.');
    }
  };

  const handleSendLocation = async (payload: { lat: number; lng: number; label: string; accuracy?: number }) => {
    setError(null);
    forceScrollRef.current = true;
    const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'location',
        content: JSON.stringify(payload),
        replyToId: replyTo?.id || null,
      }),
    });
    setReplyTo(null);
    setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    if (notificationsSound) playMessageSentSound();
    onConversationUpdated();
  };

  const handleSendContact = async (contact: ContactItem) => {
    setShowContactPicker(false);
    setError(null);
    try {
      forceScrollRef.current = true;
      const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'contact',
          content: JSON.stringify({
            userId: contact.user.id,
            displayName: contact.user.displayName,
            inconId: contact.user.inconId,
            avatarUrl: contact.user.avatarUrl,
          }),
          replyToId: replyTo?.id || null,
        }),
      });
      setReplyTo(null);
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      if (notificationsSound) playMessageSentSound();
      onConversationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar contato.');
    }
  };

  const handleCreatePoll = async () => {
    const cleanQ = pollQuestion.trim();
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!cleanQ || cleanOpts.length < 2) {
      setError('A enquete precisa de uma pergunta e pelo menos 2 opções.');
      return;
    }
    setCreatingPoll(true);
    setError(null);
    try {
      forceScrollRef.current = true;
      const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'poll',
          poll: {
            question: cleanQ,
            allowMultiple: pollAllowMultiple,
            options: cleanOpts,
          },
          replyToId: replyTo?.id || null,
        }),
      });
      setShowPollModal(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      setPollAllowMultiple(false);
      setReplyTo(null);
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      if (notificationsSound) playMessageSentSound();
      onConversationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar enquete.');
    } finally {
      setCreatingPoll(false);
    }
  };

  const handleVotePoll = async (msgId: string, optionId: string) => {
    setVotingPollMsgId(msgId);
    setError(null);
    try {
      const res = await apiFetch<{ message: MessageItem }>(`/api/messages/${msgId}/poll-vote`, {
        method: 'POST',
        body: JSON.stringify({ optionId }),
      });
      setMessages((prev) => prev.map((m) => (m.id === msgId ? res.message : m)));
      onConversationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível registrar seu voto.');
    } finally {
      setVotingPollMsgId(null);
    }
  };

  const sendVoiceFile = async (file: File) => {
    setUploadPct(0);
    setError(null);
    try {
      const uploaded = await uploadFileWithProgress(file, setUploadPct);
      forceScrollRef.current = true;
      const res = await apiFetch<{ message: MessageItem }>(`/api/conversations/${conversation.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'audio',
          content: 'Mensagem de voz',
          mediaUrl: uploaded.url,
          mediaMime: uploaded.mime,
          mediaSize: uploaded.size,
          mediaName: uploaded.name,
          replyToId: replyTo?.id || null,
        }),
      });
      setReplyTo(null);
      clearPreviewAudio();
      setRecordState('idle');
      setRecordSeconds(0);
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
      if (notificationsSound) playMessageSentSound();
      onConversationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar áudio.');
    } finally {
      setUploadPct(null);
    }
  };

  const startVoiceRecording = async () => {
    if (recordState !== 'idle' || !canSendMedia) return;
    setError(null);
    setShowAttachSheet(false);
    setShowEmojiPicker(false);
    cancelRecordingRef.current = false;
    clearPreviewAudio();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      const { mimeType, ext } = pickSupportedAudioMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const actualMime = recorder.mimeType || mimeType || 'audio/webm';
      recordChunksRef.current = [];

      // Real-time audio amplitude meter via AudioContext
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        audioCtxRef.current = ctx;
        const bins = new Uint8Array(analyser.frequencyBinCount);
        meterTimerRef.current = window.setInterval(() => {
          if (mediaRecorderRef.current?.state !== 'recording') return;
          analyser.getByteFrequencyData(bins);
          let sum = 0;
          for (let i = 0; i < bins.length; i++) sum += bins[i];
          const avg = bins.length > 0 ? sum / bins.length : 0;
          const level = Math.max(0.16, Math.min(1, avg / 95));
          setRecordLevels((prev) => [...prev.slice(1), level]);
        }, 80);
      } catch {
        // fallback if Web Audio unavailable
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        cleanupRecordingResources();
        if (cancelRecordingRef.current) {
          recordChunksRef.current = [];
          setRecordState('idle');
          setRecordSeconds(0);
          return;
        }
        const blob = new Blob(recordChunksRef.current, { type: actualMime });
        recordChunksRef.current = [];
        if (blob.size < 256) {
          setRecordState('idle');
          setRecordSeconds(0);
          return;
        }
        const file = new File([blob], `voz-${Date.now()}.${ext}`, { type: actualMime });
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        setPreviewAudio({ url, file });
        setRecordState('preview');
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecordState('recording');
      setRecordSeconds(0);
      setRecordLevels(Array(20).fill(0.2));
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          if (mediaRecorderRef.current?.state !== 'recording') return s;
          const next = s + 1;
          if (next >= MAX_RECORD_SECONDS) {
            stopActiveRecording(false);
          }
          return next;
        });
      }, 1000);
    } catch {
      setError('Permissão de microfone negada ou indisponível neste dispositivo.');
    }
  };

  const togglePauseRecording = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording' && typeof rec.pause === 'function') {
      rec.pause();
      setRecordState('paused');
    } else if (rec.state === 'paused' && typeof rec.resume === 'function') {
      rec.resume();
      setRecordState('recording');
    }
  };

  const handleReact = async (msgId: string, emoji: string) => {
    if (reactionBusyMsgId === msgId) return;
    const target = messages.find((m) => m.id === msgId);
    const existingMine = target?.reactions.find((r) => r.reactedByMe);
    setContextMsgId(null);
    setReactionBusyMsgId(msgId);
    try {
      if (existingMine?.emoji === emoji) {
        await apiFetch(`/api/messages/${msgId}/reactions`, { method: 'DELETE' });
      } else if (existingMine) {
        await apiFetch(`/api/messages/${msgId}/reactions`, {
          method: 'PUT',
          body: JSON.stringify({ emoji }),
        });
      } else {
        await apiFetch(`/api/messages/${msgId}/reactions`, {
          method: 'POST',
          body: JSON.stringify({ emoji }),
        });
      }
      fetchMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível registrar a reação.');
      window.setTimeout(() => setError(null), 2500);
    } finally {
      setReactionBusyMsgId(null);
    }
  };

  const handleRemoveReaction = async (msgId: string) => {
    if (reactionBusyMsgId === msgId) return;
    setContextMsgId(null);
    setReactionBusyMsgId(msgId);
    try {
      await apiFetch(`/api/messages/${msgId}/reactions`, { method: 'DELETE' });
      fetchMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível remover a reação.');
      window.setTimeout(() => setError(null), 2500);
    } finally {
      setReactionBusyMsgId(null);
    }
  };

  const handleShareMessage = async (msg: MessageItem) => {
    setContextMsgId(null);
    const textBody =
      msg.type === 'e2ee'
        ? decryptedMap[msg.id] || 'Mensagem protegida'
        : msg.type === 'location'
          ? (() => {
              const loc = parseLocationPayload(msg.content);
              return loc ? `${loc.label} (${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)})` : msg.content;
            })()
          : msg.type === 'contact'
            ? (() => {
                const c = parseContactPayload(msg.content);
                return c ? `${c.displayName} (${c.inconId})` : msg.content;
              })()
            : msg.type === 'poll'
              ? (() => {
                  const p = parsePollPayload(msg.content);
                  return p ? `${p.question}\n${p.options.map((o) => `• ${o.text}`).join('\n')}` : msg.content;
                })()
              : msg.content || msg.mediaName || 'Mensagem do INCONCHAT';
    await shareContent({
      title: conversation.title,
      text: textBody,
      url: msg.mediaUrl ? `${window.location.origin}${msg.mediaUrl}` : undefined,
    });
  };

  const handleMarkConversationUnread = async () => {
    try {
      await apiFetch('/api/conversations/batch', {
        method: 'POST',
        body: JSON.stringify({ conversationIds: [conversation.id], action: 'unread' }),
      });
      onConversationUpdated();
      onBack?.();
    } catch {
      // ignore
    }
  };

  const handlePin = async (msgId: string) => {
    setContextMsgId(null);
    try {
      await apiFetch(`/api/messages/${msgId}/pin`, { method: 'POST' });
      fetchMessages();
    } catch {
      // ignore
    }
  };

  const handleToggleStar = async (msgId: string) => {
    setContextMsgId(null);
    try {
      const res = await apiFetch<{ isStarred: boolean }>(`/api/messages/${msgId}/star`, { method: 'POST' });
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, isStarred: res.isStarred } : m))
      );
    } catch {
      // ignore
    }
  };

  const canDeleteForEveryone = (msg: MessageItem): boolean => {
    if (msg.isDeleted || msg.id.startsWith('temp-')) return false;
    if (isGroupAdminOrOwner) return true;
    if (msg.senderId !== currentUser.id) return false;
    const ageMs = Date.now() - new Date(msg.createdAt).getTime();
    return ageMs <= 48 * 60 * 60 * 1000;
  };

  const handleDeleteDirect = async (msg: MessageItem, scope: 'me' | 'everyone') => {
    setContextMsgId(null);
    setError(null);
    try {
      await apiFetch(`/api/messages/${msg.id}?scope=${scope}`, { method: 'DELETE' });
      fetchMessages();
      onConversationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível apagar a mensagem.');
    }
  };

  const executeDeleteScope = async (scope: 'me' | 'everyone') => {
    if (!deleteTarget) return;
    setError(null);
    if (deleteTarget.mode === 'single') {
      const targetId = deleteTarget.msg.id;
      setDeleteTarget(null);
      try {
        await apiFetch(`/api/messages/${targetId}?scope=${scope}`, { method: 'DELETE' });
        fetchMessages();
        onConversationUpdated();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Não foi possível apagar a mensagem.');
      }
      return;
    }

    const ids = deleteTarget.msgIds.filter((id) => !id.startsWith('temp-'));
    setDeleteTarget(null);
    if (ids.length === 0) return;
    setBatchBusy(true);
    try {
      await apiFetch(`/api/conversations/${conversation.id}/messages/batch-delete`, {
        method: 'POST',
        body: JSON.stringify({ messageIds: ids, scope }),
      });
      setSelectionMode(false);
      setSelectedMsgIds([]);
      fetchMessages();
      onConversationUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível apagar as mensagens.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleCopyMessage = async (msg: MessageItem) => {
    setContextMsgId(null);
    let textToCopy = '';
    if (msg.type === 'e2ee') {
      textToCopy = decryptedMap[msg.id] || '';
    } else if (msg.type === 'location') {
      const loc = parseLocationPayload(msg.content);
      if (loc) textToCopy = `${loc.label} (${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)})`;
    } else if (msg.type === 'contact') {
      const c = parseContactPayload(msg.content);
      if (c) textToCopy = `${c.displayName} (${c.inconId})`;
    } else if (msg.type === 'poll') {
      const p = parsePollPayload(msg.content);
      if (p) textToCopy = `${p.question}\n${p.options.map((o) => `• ${o.text}`).join('\n')}`;
    } else {
      textToCopy = msg.content || msg.mediaName || '';
    }
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const openForwardPicker = (msgs: MessageItem[]) => {
    if (msgs.length === 0) return;
    setForwardSearch('');
    setForwardSelectedKeys([]);
    setForwardingMsgs(msgs);
  };

  const toggleForwardTarget = (key: string) => {
    setForwardSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const forwardTargetsCatalog = useMemo(() => {
    const recentConvs = allConversations
      .filter((c) => c.id !== conversation.id && !c.isArchived)
      .map((c) => {
        const directPeerId =
          c.type === 'direct'
            ? c.participants.find((p) => p.user.id !== currentUser.id)?.user.id || null
            : null;
        return {
          key: `conv:${c.id}`,
          kind: 'conv' as const,
          convId: c.id,
          userId: directPeerId,
          title: c.title,
          subtitle: c.type === 'group' ? `Grupo · ${c.participants.length} membros` : 'Conversa recente',
          avatarUrl: c.avatarUrl,
        };
      });

    const existingDirectUserIds = new Set(
      recentConvs.map((r) => r.userId).filter((uid): uid is string => Boolean(uid))
    );

    const extraContacts = contacts
      .filter((c) => !existingDirectUserIds.has(c.user.id))
      .map((c) => ({
        key: `user:${c.user.id}`,
        kind: 'user' as const,
        convId: null as string | null,
        userId: c.user.id,
        title: c.user.displayName,
        subtitle: c.user.username ? `@${c.user.username}` : c.user.inconId,
        avatarUrl: c.user.avatarUrl,
      }));

    return { recentConvs, extraContacts };
  }, [allConversations, contacts, conversation.id, currentUser.id]);

  const handleConfirmForward = async () => {
    if (forwardingMsgs.length === 0 || forwardSelectedKeys.length === 0 || forwardSending) return;
    const queue = [...forwardingMsgs];
    const targetKeys = [...forwardSelectedKeys];
    const allTargets = [...forwardTargetsCatalog.recentConvs, ...forwardTargetsCatalog.extraContacts];
    setForwardSending(true);
    try {
      const resolvedConvIds: string[] = [];
      for (const key of targetKeys) {
        const target = allTargets.find((t) => t.key === key);
        if (!target) continue;
        if (target.kind === 'conv' && target.convId) {
          resolvedConvIds.push(target.convId);
        } else if (target.kind === 'user' && target.userId) {
          const directRes = await apiFetch<{ conversation: ConversationSummary }>('/api/conversations/direct', {
            method: 'POST',
            body: JSON.stringify({ targetUserId: target.userId }),
          });
          if (directRes.conversation?.id) {
            resolvedConvIds.push(directRes.conversation.id);
          }
        }
      }

      for (const targetConvId of resolvedConvIds) {
        for (const item of queue) {
          const rawContent =
            item.type === 'e2ee'
              ? decryptedMap[item.id] || '[Mensagem criptografada]'
              : item.content;
          await apiFetch(`/api/conversations/${targetConvId}/messages`, {
            method: 'POST',
            body: JSON.stringify({
              type: item.type === 'e2ee' ? 'text' : item.type,
              content: rawContent,
              mediaUrl: item.mediaUrl,
              mediaMime: item.mediaMime,
              mediaSize: item.mediaSize,
              mediaName: item.mediaName,
              forwardedFromId: item.id,
            }),
          });
        }
      }

      setForwardingMsgs([]);
      setForwardSelectedKeys([]);
      setForwardSearch('');
      setSelectionMode(false);
      setSelectedMsgIds([]);
      onConversationUpdated();
      setForwardNotice(
        resolvedConvIds.length === 1
          ? 'Mensagem encaminhada'
          : `Encaminhada para ${resolvedConvIds.length} conversas`
      );
      window.setTimeout(() => setForwardNotice(null), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível encaminhar.');
    } finally {
      setForwardSending(false);
    }
  };

  const applyBoldFormatting = () => {
    const el = textareaRef.current;
    if (!el) {
      setText((prev) => (prev ? `${prev} *negrito*` : '*negrito*'));
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const selected = text.slice(start, end);
    let nextText = '';
    let nextCursorStart = start;
    let nextCursorEnd = end;
    if (selected) {
      const alreadyWrapped = selected.startsWith('*') && selected.endsWith('*') && selected.length >= 2;
      if (alreadyWrapped) {
        const unwrapped = selected.slice(1, -1);
        nextText = text.slice(0, start) + unwrapped + text.slice(end);
        nextCursorStart = start;
        nextCursorEnd = start + unwrapped.length;
      } else {
        const wrapped = `*${selected}*`;
        nextText = text.slice(0, start) + wrapped + text.slice(end);
        nextCursorStart = start + 1;
        nextCursorEnd = end + 1;
      }
    } else {
      const placeholder = 'texto';
      const insertion = `*${placeholder}*`;
      nextText = text.slice(0, start) + insertion + text.slice(end);
      nextCursorStart = start + 1;
      nextCursorEnd = start + 1 + placeholder.length;
    }
    setText(nextText);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextCursorStart, nextCursorEnd);
    });
  };

  const toggleMessageSelected = (msgId: string) => {
    setSelectedMsgIds((prev) =>
      prev.includes(msgId) ? prev.filter((id) => id !== msgId) : [...prev, msgId]
    );
  };

  const handleBatchCopy = async () => {
    const picked = messages.filter((m) => selectedMsgIds.includes(m.id) && !m.isDeleted);
    const lines = picked
      .map((m) => {
        if (m.type === 'e2ee') return decryptedMap[m.id] || '';
        if (m.type === 'location') {
          const loc = parseLocationPayload(m.content);
          return loc ? `${loc.label} (${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)})` : '';
        }
        if (m.type === 'contact') {
          const c = parseContactPayload(m.content);
          return c ? `${c.displayName} (${c.inconId})` : '';
        }
        if (m.type === 'poll') {
          const p = parsePollPayload(m.content);
          return p ? p.question : '';
        }
        return m.content || m.mediaName || '';
      })
      .filter(Boolean);
    if (lines.length > 0) {
      try {
        await navigator.clipboard.writeText(lines.join('\n'));
        setCopiedNotice(true);
        window.setTimeout(() => setCopiedNotice(false), 1800);
      } catch {
        // ignore
      }
    }
    setSelectionMode(false);
    setSelectedMsgIds([]);
  };

  const handleBatchStar = async () => {
    const targets = messages.filter((m) => selectedMsgIds.includes(m.id) && !m.isDeleted && !m.isStarred);
    if (targets.length === 0) {
      setSelectionMode(false);
      setSelectedMsgIds([]);
      return;
    }
    setBatchBusy(true);
    try {
      await Promise.all(
        targets.map((m) => apiFetch(`/api/messages/${m.id}/star`, { method: 'POST' }))
      );
      setMessages((prev) =>
        prev.map((m) => (targets.some((t) => t.id === m.id) ? { ...m, isStarred: true } : m))
      );
    } catch {
      // ignore
    } finally {
      setBatchBusy(false);
      setSelectionMode(false);
      setSelectedMsgIds([]);
    }
  };

  const handleBatchDelete = () => {
    if (selectedMsgIds.length === 0) return;
    setDeleteTarget({ mode: 'batch', msgIds: selectedMsgIds });
  };

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdPosRef.current = null;
    setHoldingMsgId(null);
  };

  const pinnedMessages = messages.filter((m) => m.isPinned && !m.isDeleted);
  const latestPinned = pinnedMessages[pinnedMessages.length - 1];
  const contextMsg = contextMsgId ? messages.find((m) => m.id === contextMsgId) || null : null;
  const infoMsg = infoMsgId ? messages.find((m) => m.id === infoMsgId) || null : null;
  const reactionDetailsMsg = reactionDetailsMsgId
    ? messages.find((m) => m.id === reactionDetailsMsgId) || null
    : null;

  const wallpaperStyle = getWallpaperStyle(effectiveTheme, appIsDark);
  const bubblePalette = resolveBubblePalette(effectiveTheme, appIsDark);
  const textSizeClass =
    effectiveTheme.textSize === 'small'
      ? 'text-[13.5px] leading-[1.38]'
      : effectiveTheme.textSize === 'large'
        ? 'text-[16px] leading-[1.44]'
        : effectiveTheme.textSize === 'xlarge'
          ? 'text-[17.5px] leading-[1.46]'
          : 'text-[15px] leading-[1.42]';

  const sentIsLight = isLightHex(bubblePalette.sentBg);
  const receivedIsLight = isLightHex(bubblePalette.receivedBg);
  const canAutoDownloadIncoming = shouldAutoDownloadMedia(autoDownloadWifi, autoDownloadMobile);

  const navigateSearchMatch = (dir: -1 | 1) => {
    if (matchedMessageIds.length === 0) return;
    setActiveMatchIdx((prev) => {
      const total = matchedMessageIds.length;
      return (prev + dir + total) % total;
    });
  };

  const getReplyPreviewText = (msg: MessageItem) => {
    if (msg.type === 'e2ee') return decryptedMap[msg.id] || 'Mensagem criptografada';
    if (msg.type === 'location') {
      const loc = parseLocationPayload(msg.content);
      return loc ? `Localização: ${loc.label}` : 'Localização compartilhada';
    }
    if (msg.type === 'contact') {
      const c = parseContactPayload(msg.content);
      return c ? `Contato: ${c.displayName}` : 'Cartão de contato';
    }
    if (msg.type === 'poll') {
      const p = parsePollPayload(msg.content);
      return p ? `Enquete: ${p.question}` : 'Enquete';
    }
    if (msg.type === 'audio') return 'Mensagem de voz';
    if (msg.type === 'image') return msg.content || 'Fotografia';
    if (msg.type === 'gif') return 'GIF';
    if (msg.type === 'video') return msg.content || 'Vídeo';
    if (msg.type === 'file') return msg.mediaName || 'Documento';
    if (msg.type === 'sticker') return msg.mediaUrl ? 'Figurinha' : `Figurinha ${msg.content}`;
    return msg.content;
  };

  return (
    <div className="relative flex h-full flex-col bg-[#F2F2F7] text-black dark:bg-black dark:text-white">
      {/* Native WhatsApp iOS Frosted Navigation Bar */}
      <header className="pt-safe sticky top-0 z-20 border-b border-black/[0.08] bg-[#F6F6F6]/95 px-2.5 py-2 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#121212]/95">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Voltar para conversas"
                className="flex h-10 w-9 shrink-0 items-center justify-center rounded-full text-[#007AFF] transition-all duration-150 hover:bg-black/5 active:scale-95 dark:text-[#0A84FF] dark:hover:bg-white/10 lg:hidden"
              >
                <ChevronLeft className="h-6 w-6" strokeWidth={2.25} />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (conversation.type === 'direct' && otherUser && onOpenUserProfile) {
                  onOpenUserProfile(otherUser.id);
                } else {
                  setShowInfo(true);
                }
              }}
              className="flex min-w-0 items-center gap-2.5 text-left transition-opacity duration-150 active:opacity-75"
            >
              <Avatar src={conversation.avatarUrl} name={conversation.title} size="sm" isOnline={otherUser?.isOnline} />
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <h2 className="truncate text-[16px] font-semibold tracking-[-0.015em]">{conversation.title}</h2>
                  {conversation.e2eeReady && (
                    <Lock className="h-3 w-3 shrink-0 text-[#636366] dark:text-[#98989F]" />
                  )}
                </div>
                <p className="emoji-ios truncate text-[12px] text-[#636366] dark:text-[#98989F]">
                  {typingUserName ? (
                    <span className="font-medium text-[#007AFF] dark:text-[#0A84FF]">
                      {typingUserName} está digitando...
                    </span>
                  ) : conversation.type === 'group' ? (
                    `${conversation.participants.length} participantes`
                  ) : (
                    <>
                      {otherUser?.isOnline ? (
                        <span className="font-medium text-[#16A34A] dark:text-[#30D158]">online</span>
                      ) : (
                        formatLastSeen(otherUser?.isOnline, otherUser?.lastSeenAt)
                      )}
                      {(otherUser?.statusEmoji || otherUser?.statusText) &&
                        ` · ${otherUser.statusEmoji ? `${otherUser.statusEmoji} ` : ''}${otherUser.statusText || ''}`}
                    </>
                  )}
                </p>
              </div>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {selectionMode ? (
              <button
                type="button"
                onClick={() => {
                  setSelectionMode(false);
                  setSelectedMsgIds([]);
                }}
                className="min-h-[40px] rounded-xl px-2.5 text-sm font-semibold text-[#007AFF] transition-opacity hover:opacity-80 dark:text-[#0A84FF]"
              >
                Cancelar
              </button>
            ) : (
              <>
                {conversation.type === 'direct' && otherUser && (
                  <>
                    <button
                      type="button"
                      onClick={() => onStartCall(otherUser, 'video', conversation.id)}
                      aria-label="Chamada de vídeo"
                      className="flex h-10 w-10 items-center justify-center rounded-full text-[#007AFF] transition-all duration-150 hover:bg-black/5 active:scale-95 dark:text-[#0A84FF] dark:hover:bg-white/10"
                    >
                      <Video className="h-[19px] w-[19px]" strokeWidth={1.85} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(otherUser, 'audio', conversation.id)}
                      aria-label="Chamada de voz"
                      className="flex h-10 w-10 items-center justify-center rounded-full text-[#007AFF] transition-all duration-150 hover:bg-black/5 active:scale-95 dark:text-[#0A84FF] dark:hover:bg-white/10"
                    >
                      <Phone className="h-[18px] w-[18px]" strokeWidth={1.85} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowSearch((s) => {
                      if (s) {
                        setSearchQuery('');
                        setHighlightedMsgId(null);
                      }
                      return !s;
                    });
                  }}
                  aria-label="Pesquisar mensagens"
                  aria-pressed={showSearch}
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition-all duration-150 active:scale-95 ${
                    showSearch
                      ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                      : 'text-[#007AFF] hover:bg-black/5 dark:text-[#0A84FF] dark:hover:bg-white/10'
                  }`}
                >
                  <Search className="h-[17px] w-[17px]" strokeWidth={2} />
                </button>
                <button
                  type="button"
                  onClick={() => void handleMarkConversationUnread()}
                  aria-label="Marcar como não lida"
                  title="Marcar conversa como não lida"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-[#007AFF] transition-all duration-150 hover:bg-black/5 active:scale-95 dark:text-[#0A84FF] dark:hover:bg-white/10"
                >
                  <Mail className="h-[17px] w-[17px]" strokeWidth={1.85} />
                </button>
                <button
                  type="button"
                  onClick={() => setShowInfo(true)}
                  aria-label="Informações da conversa"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-[#007AFF] transition-all duration-150 hover:bg-black/5 active:scale-95 dark:text-[#0A84FF] dark:hover:bg-white/10"
                >
                  <Info className="h-[18px] w-[18px]" strokeWidth={1.85} />
                </button>
              </>
            )}
          </div>
        </div>

        <AnimatePresence initial={false}>
          {showSearch && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="mt-2 flex items-center gap-1.5"
            >
              <div className="flex min-h-[36px] flex-1 items-center gap-2 rounded-xl border border-black/[0.08] bg-white px-2.5 dark:border-white/[0.1] dark:bg-[#1C1C1E]">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#636366] dark:text-[#98989F]" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      navigateSearchMatch(e.shiftKey ? 1 : -1);
                    } else if (e.key === 'Escape') {
                      setShowSearch(false);
                      setSearchQuery('');
                      setHighlightedMsgId(null);
                    }
                  }}
                  placeholder="Buscar nesta conversa..."
                  className="w-full bg-transparent text-xs text-black placeholder-[#636366] focus:outline-none dark:text-white dark:placeholder-[#98989F]"
                />
                {searchQuery.trim() && (
                  <span className="font-mono-tabular shrink-0 text-[11px] font-medium text-[#636366] dark:text-[#98989F]">
                    {matchedMessageIds.length > 0
                      ? `${activeMatchIdx + 1} de ${matchedMessageIds.length}`
                      : '0'}
                  </span>
                )}
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Limpar pesquisa"
                    onClick={() => {
                      setSearchQuery('');
                      setHighlightedMsgId(null);
                      searchInputRef.current?.focus();
                    }}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black/10 text-[#636366] dark:bg-white/15 dark:text-[#D1D1D6]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={matchedMessageIds.length === 0}
                onClick={() => navigateSearchMatch(-1)}
                aria-label="Resultado anterior"
                className="flex h-9 w-8 shrink-0 items-center justify-center rounded-xl border border-black/[0.08] bg-white text-[#007AFF] disabled:opacity-35 dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#0A84FF]"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={matchedMessageIds.length === 0}
                onClick={() => navigateSearchMatch(1)}
                aria-label="Próximo resultado"
                className="flex h-9 w-8 shrink-0 items-center justify-center rounded-xl border border-black/[0.08] bg-white text-[#007AFF] disabled:opacity-35 dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#0A84FF]"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSearch(false);
                  setSearchQuery('');
                  setHighlightedMsgId(null);
                }}
                className="px-1.5 text-xs font-semibold text-[#007AFF] dark:text-[#0A84FF]"
              >
                Cancelar
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Pinned Banner */}
      <AnimatePresence initial={false}>
        {latestPinned && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="flex items-center justify-between border-b border-black/[0.06] bg-white px-4 py-2 text-xs dark:border-white/[0.06] dark:bg-[#101010]"
          >
            <button
              type="button"
              onClick={() => {
                document.getElementById(`msg-${latestPinned.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              <Pin className="h-3.5 w-3.5 shrink-0 text-black dark:text-white" />
              <span className="truncate text-[#3A3A3C] dark:text-[#D1D1D6]">
                {getReplyPreviewText(latestPinned)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handlePin(latestPinned.id)}
              className="ml-3 shrink-0 font-medium text-[#8E8E93] hover:text-black dark:hover:text-white"
            >
              Desafixar
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Disappearing Indicator */}
      {conversation.disappearingSeconds && (
        <div className="flex items-center justify-center gap-1.5 border-b border-black/[0.05] bg-white/85 py-1.5 text-[11px] text-[#8E8E93] dark:border-white/[0.05] dark:bg-[#101010]/85">
          <Clock className="h-3 w-3" />
          <span>Mensagens temporárias ativas neste chat</span>
        </div>
      )}

      {/* Copied / Forwarded Toast */}
      <AnimatePresence>
        {(copiedNotice || forwardNotice) && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-full bg-black px-4 py-1.5 text-xs font-medium text-white shadow-xl dark:bg-white dark:text-black"
          >
            {forwardNotice || 'Copiado para a área de transferência'}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Message List with Custom Wallpaper */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScrollMessages}
        onClick={() => {
          if (showAttachSheet) setShowAttachSheet(false);
        }}
        className="relative flex-1 overflow-y-auto overscroll-y-contain scroll-smooth px-3.5 pb-5 pt-4 sm:px-5"
        style={wallpaperStyle}
      >
        {loading && messages.length === 0 && (
          <div className="space-y-3 py-3" aria-label="Carregando histórico">
            <div className="flex justify-start">
              <div className="h-11 w-48 animate-pulse rounded-[20px] bg-black/[0.06] dark:bg-white/[0.08]" />
            </div>
            <div className="flex justify-end">
              <div className="h-10 w-56 animate-pulse rounded-[20px] bg-black/[0.1] dark:bg-white/[0.12]" />
            </div>
            <div className="flex justify-start">
              <div className="h-14 w-64 animate-pulse rounded-[20px] bg-black/[0.06] dark:bg-white/[0.08]" />
            </div>
            <div className="flex justify-end">
              <div className="h-10 w-40 animate-pulse rounded-[20px] bg-black/[0.1] dark:bg-white/[0.12]" />
            </div>
            <div className="flex justify-start">
              <div className="h-11 w-52 animate-pulse rounded-[20px] bg-black/[0.06] dark:bg-white/[0.08]" />
            </div>
          </div>
        )}

        {!loading && hasMoreMessages && !searchQuery && (
          <div className="mb-4 flex justify-center">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={loadOlderMessages}
              className="flex min-h-[34px] items-center gap-2 rounded-full border border-black/10 bg-white px-4 text-xs font-medium text-black shadow-sm hover:bg-black/5 disabled:opacity-60 dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
            >
              {loadingOlder && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{loadingOlder ? 'Carregando...' : 'Carregar mensagens anteriores'}</span>
            </button>
          </div>
        )}

        {!loading && messages.length === 0 && (
          <div className="mx-auto my-8 max-w-xs rounded-2xl border border-black/[0.08] bg-white/95 px-5 py-7 text-center text-black shadow-sm dark:border-white/[0.08] dark:bg-[#1C1C1E]/95 dark:text-white">
            <p className="text-[15px] font-semibold">Nenhuma mensagem ainda</p>
            <p className="mt-1 text-xs leading-relaxed text-[#8E8E93]">
              Envie uma mensagem, figurinha, áudio, arquivo ou localização para começar.
            </p>
          </div>
        )}

        {messages.map((msg, idx) => {
          const prevMsg = idx > 0 ? messages[idx - 1] : null;
          const nextMsg = idx < messages.length - 1 ? messages[idx + 1] : null;
          const showDateDivider = !prevMsg || !isSameCalendarDay(prevMsg.createdAt, msg.createdAt);

          if (msg.type === 'system') {
            return (
              <div key={msg.id}>
                {showDateDivider && (
                  <div className="my-4 flex justify-center">
                    <span className="rounded-full bg-black/[0.06] px-3 py-1 text-[11px] font-medium text-[#6C6C70] dark:bg-[#1C1C1E] dark:text-[#AEAEB2]">
                      {formatChatDayDivider(msg.createdAt)}
                    </span>
                  </div>
                )}
                <div className="my-2 flex justify-center px-3">
                  <span className="emoji-ios inline-block max-w-[92%] rounded-2xl border border-black/[0.06] bg-white/90 px-3.5 py-1.5 text-center text-[11px] font-medium leading-relaxed text-[#48484A] shadow-sm backdrop-blur-md dark:border-white/[0.08] dark:bg-[#1C1C1E]/90 dark:text-[#D1D1D6]">
                    {msg.content}
                  </span>
                </div>
              </div>
            );
          }

          const isMine = msg.senderId === currentUser.id;
          const isLightBubble = isMine ? sentIsLight : receivedIsLight;
          const isGroupedWithPrev =
            Boolean(prevMsg) &&
            prevMsg!.type !== 'system' &&
            prevMsg!.senderId === msg.senderId &&
            isSameCalendarDay(prevMsg!.createdAt, msg.createdAt) &&
            new Date(msg.createdAt).getTime() - new Date(prevMsg!.createdAt).getTime() < 180_000;

          const isGroupedWithNext =
            Boolean(nextMsg) &&
            nextMsg!.type !== 'system' &&
            nextMsg!.senderId === msg.senderId &&
            isSameCalendarDay(msg.createdAt, nextMsg!.createdAt) &&
            new Date(nextMsg!.createdAt).getTime() - new Date(msg.createdAt).getTime() < 180_000;

          const baseRadius =
            effectiveTheme.bubbleStyle === 'classic'
              ? 'rounded-lg'
              : effectiveTheme.bubbleStyle === 'compact'
                ? 'rounded-xl'
                : 'rounded-[20px]';

          const groupedCornerClass =
            effectiveTheme.bubbleStyle === 'ios'
              ? isMine
                ? `${isGroupedWithPrev ? 'rounded-tr-[6px]' : ''} ${isGroupedWithNext ? 'rounded-br-[6px]' : ''}`
                : `${isGroupedWithPrev ? 'rounded-tl-[6px]' : ''} ${isGroupedWithNext ? 'rounded-bl-[6px]' : ''}`
              : '';

          const displayText =
            msg.type === 'e2ee' ? decryptedMap[msg.id] || 'Descriptografando...' : msg.content;
          const locationData = msg.type === 'location' && !msg.isDeleted ? parseLocationPayload(msg.content) : null;
          const contactData = msg.type === 'contact' && !msg.isDeleted ? parseContactPayload(msg.content) : null;
          const pollData = msg.type === 'poll' && !msg.isDeleted ? parsePollPayload(msg.content) : null;

          const bubbleStyle =
            msg.type === 'sticker' && !msg.isDeleted
              ? undefined
              : isMine
                ? { backgroundColor: bubblePalette.sentBg, color: bubblePalette.sentText }
                : { backgroundColor: bubblePalette.receivedBg, color: bubblePalette.receivedText };

          const subSurfaceClass = isLightBubble ? 'bg-black/[0.06] text-black' : 'bg-white/[0.1] text-white';
          const borderContrastClass = isLightBubble ? 'border-black/[0.08]' : 'border-white/[0.1]';
          const isHighlightedMsg = highlightedMsgId === msg.id;

          return (
            <motion.div
              key={msg.id}
              id={`msg-${msg.id}`}
              initial={hydratedConvIdRef.current === conversation.id ? { opacity: 0, y: 8 } : false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className={isHighlightedMsg ? 'rounded-2xl ring-2 ring-[#007AFF] ring-offset-2 ring-offset-transparent transition-all dark:ring-[#0A84FF]' : ''}
            >
              {showDateDivider && (
                <div className="my-4 flex justify-center">
                  <span className="rounded-full bg-black/[0.06] px-3 py-1 text-[11px] font-medium text-[#6C6C70] dark:bg-[#1C1C1E] dark:text-[#AEAEB2]">
                    {formatChatDayDivider(msg.createdAt)}
                  </span>
                </div>
              )}

              <div
                className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'} ${
                  isGroupedWithPrev ? 'mt-1' : 'mt-3'
                }`}
              >
                <div
                  className={`relative flex max-w-[88%] items-end gap-1.5 sm:max-w-[70%] ${
                    isMine ? 'flex-row-reverse' : 'flex-row'
                  }`}
                >
                  {selectionMode && !msg.isDeleted && !msg.id.startsWith('temp-') && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={selectedMsgIds.includes(msg.id)}
                      onClick={() => toggleMessageSelected(msg.id)}
                      aria-label={selectedMsgIds.includes(msg.id) ? 'Desmarcar mensagem' : 'Selecionar mensagem'}
                      className="no-target-scale mb-0.5 flex h-9 w-8 shrink-0 items-center justify-center rounded-full"
                    >
                      <span
                        className={`flex h-[22px] w-[22px] items-center justify-center rounded-full border transition-colors ${
                          selectedMsgIds.includes(msg.id)
                            ? 'border-[#007AFF] bg-[#007AFF] text-white dark:border-[#0A84FF] dark:bg-[#0A84FF]'
                            : 'border-black/30 bg-white/90 dark:border-white/30 dark:bg-[#1C1C1E]'
                        }`}
                      >
                        {selectedMsgIds.includes(msg.id) && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                    </button>
                  )}
                  <div
                    style={bubbleStyle}
                    onContextMenu={(e) => {
                      if (msg.isDeleted || msg.id.startsWith('temp-')) return;
                      e.preventDefault();
                      setContextMsgId(msg.id);
                    }}
                    onClick={() => {
                      if (selectionMode && !msg.isDeleted && !msg.id.startsWith('temp-')) {
                        toggleMessageSelected(msg.id);
                      }
                    }}
                    onPointerDown={(e) => {
                      if (selectionMode || msg.isDeleted || msg.id.startsWith('temp-') || e.button !== 0) return;
                      if ((e.target as HTMLElement).closest('a,button,video,input,[role="slider"]')) return;
                      holdPosRef.current = { x: e.clientX, y: e.clientY };
                      setHoldingMsgId(msg.id);
                      holdTimerRef.current = window.setTimeout(() => {
                        suppressClickRef.current = true;
                        setHoldingMsgId(null);
                        setContextMsgId(msg.id);
                      }, 420);
                    }}
                    onPointerMove={(e) => {
                      if (!holdPosRef.current) return;
                      if (
                        Math.abs(e.clientX - holdPosRef.current.x) > 8 ||
                        Math.abs(e.clientY - holdPosRef.current.y) > 8
                      ) {
                        clearHoldTimer();
                      }
                    }}
                    onPointerUp={clearHoldTimer}
                    onPointerCancel={clearHoldTimer}
                    className={`relative select-text transition-transform ${
                      holdingMsgId === msg.id ? 'scale-[0.98]' : ''
                    } ${
                      msg.type === 'sticker' && !msg.isDeleted
                        ? 'emoji-ios bg-transparent px-1 py-0.5 text-[58px] leading-none shadow-none'
                        : `px-3.5 py-2 shadow-[0_1px_1.5px_rgba(0,0,0,0.08)] ${baseRadius} ${groupedCornerClass} ${textSizeClass}`
                    }`}
                  >
                    {conversation.type === 'group' && !isMine && !isGroupedWithPrev && msg.type !== 'sticker' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenUserProfile?.(msg.senderId);
                        }}
                        className="mb-1 block text-left text-[12px] font-semibold opacity-80 hover:underline"
                      >
                        {msg.senderName}
                      </button>
                    )}

                    {msg.forwardedFromId && !msg.isDeleted && (
                      <p className="mb-1 flex items-center gap-1 text-[10px] opacity-65">
                        <Forward className="h-3 w-3" />
                        <span>Encaminhada</span>
                      </p>
                    )}

                    {msg.replyToPreview && !msg.isDeleted && (
                      <button
                        type="button"
                        onClick={() => {
                          document
                            .getElementById(`msg-${msg.replyToPreview?.id}`)
                            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }}
                        className={`mb-2 block w-full rounded-xl border-l-2 px-2.5 py-1.5 text-left text-xs ${
                          isLightBubble ? 'border-black/40' : 'border-white/50'
                        } ${subSurfaceClass}`}
                      >
                        <p className="font-semibold">{msg.replyToPreview.senderName}</p>
                        <p className="truncate opacity-75">{msg.replyToPreview.content}</p>
                      </button>
                    )}

                    {/* Image / GIF */}
                    {!msg.isDeleted && (msg.type === 'image' || msg.type === 'gif') && msg.mediaUrl && (
                      brokenImgIds[msg.id] ? (
                        <div className={`mb-1.5 flex items-center gap-2 rounded-xl px-3 py-3 text-xs ${subSurfaceClass}`}>
                          <ImageIcon className="h-4 w-4 opacity-70" />
                          <span>Imagem indisponível</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (suppressClickRef.current) {
                              suppressClickRef.current = false;
                              return;
                            }
                            setLightboxMedia({ url: msg.mediaUrl!, type: 'image', name: msg.mediaName });
                          }}
                          className="mb-1.5 block overflow-hidden rounded-xl"
                        >
                          <ChatAuthorizedImage
                            src={msg.mediaUrl}
                            alt={msg.mediaName || 'Imagem'}
                            autoDownload={isMine || canAutoDownloadIncoming}
                            mediaSize={msg.mediaSize}
                            onError={() => setBrokenImgIds((prev) => ({ ...prev, [msg.id]: true }))}
                            className="max-h-72 w-full rounded-xl object-cover"
                          />
                        </button>
                      )
                    )}

                    {/* Video */}
                    {!msg.isDeleted && msg.type === 'video' && msg.mediaUrl && (
                      <div className="relative mb-1.5 overflow-hidden rounded-xl bg-black">
                        <ChatAuthorizedVideo
                          src={msg.mediaUrl}
                          autoDownload={isMine || canAutoDownloadIncoming}
                          mediaSize={msg.mediaSize}
                          className="max-h-72 w-full rounded-xl"
                        />
                        <button
                          type="button"
                          onClick={() => setLightboxMedia({ url: msg.mediaUrl!, type: 'video', name: msg.mediaName })}
                          aria-label="Expandir vídeo"
                          className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Image Sticker */}
                    {!msg.isDeleted && msg.type === 'sticker' && msg.mediaUrl && (
                      <div className="mb-1">
                        <ChatAuthorizedImage
                          src={msg.mediaUrl}
                          alt={msg.content || 'Figurinha'}
                          className="h-32 w-32 rounded-2xl object-contain"
                        />
                      </div>
                    )}

                    {/* Voice / Audio Note */}
                    {!msg.isDeleted && msg.type === 'audio' && msg.mediaUrl && (
                      <VoiceMessagePlayer
                        src={msg.mediaUrl}
                        messageId={msg.id}
                        isLightBubble={isLightBubble}
                        isUnplayed={!isMine && !playedAudioIds[msg.id]}
                        onPlayed={() => markAudioPlayed(msg.id)}
                      />
                    )}

                    {/* File / Document Card */}
                    {!msg.isDeleted && msg.type === 'file' && msg.mediaUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            url: msg.mediaUrl!,
                            mime: msg.mediaMime,
                            name: msg.mediaName,
                            size: msg.mediaSize,
                          })
                        }
                        className={`mb-1 flex min-w-[210px] items-center gap-2.5 rounded-xl border p-2.5 text-left transition-opacity hover:opacity-90 ${subSurfaceClass} ${borderContrastClass}`}
                      >
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold tracking-tight ${
                            isLightBubble ? 'bg-black text-white' : 'bg-white text-black'
                          }`}
                        >
                          {getFileBadge(msg.mediaName, msg.mediaMime)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium">{msg.mediaName || 'Documento'}</p>
                          <p className="font-mono-tabular text-[11px] opacity-70">{formatFileSize(msg.mediaSize)}</p>
                        </div>
                        <Download className="h-4 w-4 shrink-0 opacity-80" />
                      </button>
                    )}

                    {/* Location Card */}
                    {!msg.isDeleted && msg.type === 'location' && locationData && (
                      <div className={`mb-1 min-w-[220px] overflow-hidden rounded-xl border ${subSurfaceClass} ${borderContrastClass}`}>
                        <div
                          className="relative flex h-24 items-center justify-center"
                          style={{
                            backgroundImage:
                              'linear-gradient(to right, rgba(142,142,147,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(142,142,147,0.16) 1px, transparent 1px)',
                            backgroundSize: '20px 20px',
                          }}
                        >
                          <div
                            className={`flex h-9 w-9 items-center justify-center rounded-full shadow-md ${
                              isLightBubble ? 'bg-black text-white' : 'bg-white text-black'
                            }`}
                          >
                            <MapPin className="h-4 w-4" />
                          </div>
                        </div>
                        <div className="p-2.5">
                          <p className="text-[13px] font-semibold leading-snug">{locationData.label}</p>
                          <p className="font-mono-tabular mt-0.5 text-[11px] opacity-70">
                            {locationData.lat.toFixed(5)}, {locationData.lng.toFixed(5)}
                            {locationData.accuracy ? ` · ±${locationData.accuracy}m` : ''}
                          </p>
                          <a
                            href={`https://maps.google.com/?q=${locationData.lat},${locationData.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`mt-2 flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-opacity hover:opacity-85 ${
                              isLightBubble ? 'bg-black text-white' : 'bg-white text-black'
                            }`}
                          >
                            <span>Abrir no Mapa</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    )}

                    {/* Contact Card */}
                    {!msg.isDeleted && msg.type === 'contact' && contactData && (
                      <div className={`mb-1 min-w-[220px] rounded-xl border p-3 ${subSurfaceClass} ${borderContrastClass}`}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenUserProfile?.(contactData.userId);
                          }}
                          className="flex w-full items-center gap-2.5 text-left"
                        >
                          <Avatar src={contactData.avatarUrl} name={contactData.displayName} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-semibold">{contactData.displayName}</p>
                            <p className="font-mono-tabular truncate text-[11px] opacity-70">{contactData.inconId}</p>
                          </div>
                        </button>
                        {contactData.userId !== currentUser.id && (onOpenDirectUser || onOpenUserProfile) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (onOpenUserProfile) onOpenUserProfile(contactData.userId);
                              else onOpenDirectUser?.(contactData.userId);
                            }}
                            className={`mt-2.5 flex min-h-[34px] w-full items-center justify-center rounded-lg text-xs font-semibold transition-opacity hover:opacity-85 ${
                              isLightBubble ? 'bg-black text-white' : 'bg-white text-black'
                            }`}
                          >
                            {onOpenUserProfile ? 'Ver perfil' : 'Conversar'}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Poll Card */}
                    {!msg.isDeleted && msg.type === 'poll' && pollData && (() => {
                      const uniqueVoters = new Set<string>();
                      for (const opt of pollData.options) {
                        for (const vid of opt.voterIds) uniqueVoters.add(vid);
                      }
                      const totalVotes = uniqueVoters.size;
                      return (
                        <div className={`mb-1 min-w-[235px] space-y-2 rounded-xl border p-3 ${subSurfaceClass} ${borderContrastClass}`}>
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-[13.5px] font-semibold leading-snug">
                              <IosEmojiText text={pollData.question} />
                            </p>
                            <BarChart3 className="mt-0.5 h-4 w-4 shrink-0 opacity-70" />
                          </div>
                          <p className="text-[11px] opacity-65">
                            {pollData.allowMultiple ? 'Múltiplas escolhas' : 'Escolha única'} · {totalVotes}{' '}
                            {totalVotes === 1 ? 'voto' : 'votos'}
                          </p>
                          <div className="space-y-1.5">
                            {pollData.options.map((opt) => {
                              const votedByMe = opt.voterIds.includes(currentUser.id);
                              const pct = totalVotes > 0 ? Math.round((opt.voterIds.length / totalVotes) * 100) : 0;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={votingPollMsgId === msg.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleVotePoll(msg.id, opt.id);
                                  }}
                                  className={`relative w-full overflow-hidden rounded-xl border px-3 py-2 text-left text-xs transition-all active:scale-[0.99] ${
                                    votedByMe
                                      ? isLightBubble
                                        ? 'border-black bg-black/10 font-semibold'
                                        : 'border-white bg-white/15 font-semibold'
                                      : `${borderContrastClass} hover:bg-black/5 dark:hover:bg-white/5`
                                  }`}
                                >
                                  <div
                                    className={`pointer-events-none absolute inset-y-0 left-0 transition-all duration-300 ${
                                      isLightBubble ? 'bg-black/10' : 'bg-white/15'
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                  <div className="relative flex items-center justify-between gap-2">
                                    <span className="flex min-w-0 items-center gap-1.5">
                                      <span
                                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] ${
                                          votedByMe
                                            ? isLightBubble
                                              ? 'border-black bg-black text-white'
                                              : 'border-white bg-white text-black'
                                            : 'border-current/40'
                                        }`}
                                      >
                                        {votedByMe && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                                      </span>
                                      <span className="truncate">
                                        <IosEmojiText text={opt.text} />
                                      </span>
                                    </span>
                                    <span className="font-mono-tabular shrink-0 text-[11px] opacity-80">
                                      {opt.voterIds.length} ({pct}%)
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Text / Sticker / Deleted Content */}
                    {(displayText || msg.isDeleted) &&
                      !(msg.type === 'sticker' && msg.mediaUrl && !msg.isDeleted) &&
                      msg.type !== 'file' &&
                      msg.type !== 'audio' &&
                      msg.type !== 'location' &&
                      msg.type !== 'contact' &&
                      msg.type !== 'poll' && (
                        <p className={`emoji-ios whitespace-pre-wrap break-words ${msg.isDeleted ? 'italic opacity-65' : ''}`}>
                          {msg.isDeleted
                            ? displayText
                            : renderMessageTextWithMentions(displayText, mentionTokens, showSearch ? searchQuery : '')}
                        </p>
                      )}

                    {/* Metadata Row */}
                    <div
                      className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                        msg.type === 'sticker' && !msg.isDeleted
                          ? 'rounded-full bg-black/50 px-2 py-0.5 text-white'
                          : 'opacity-65'
                      }`}
                    >
                      {msg.type === 'e2ee' && !msg.isDeleted && <Lock className="h-2.5 w-2.5" />}
                      {msg.isStarred && !msg.isDeleted && <Star className="h-2.5 w-2.5 fill-current" />}
                      {msg.isPinned && !msg.isDeleted && <Pin className="h-2.5 w-2.5" />}
                      {msg.isEdited && !msg.isDeleted && <span>editada</span>}
                      <span className="font-mono-tabular">{formatTime(msg.createdAt)}</span>
                      {isMine && !msg.isDeleted && (
                        msg.deliveryStatus === 'sending' ? (
                          <Clock className="h-3 w-3 opacity-70" />
                        ) : msg.deliveryStatus === 'failed' ? (
                          <AlertCircle className="h-3.5 w-3.5 text-[#FF453A]" />
                        ) : msg.deliveryStatus === 'read' ? (
                          <CheckCheck className="h-3.5 w-3.5 text-[#0A84FF]" />
                        ) : msg.deliveryStatus === 'delivered' ? (
                          <CheckCheck className="h-3.5 w-3.5 opacity-75" />
                        ) : (
                          <Check className="h-3.5 w-3.5 opacity-75" />
                        )
                      )}
                    </div>
                  </div>

                  {!msg.isDeleted && !msg.id.startsWith('temp-') && !selectionMode && (
                    <button
                      type="button"
                      onClick={() => setContextMsgId(msg.id)}
                      aria-label="Mais opções da mensagem"
                      title="Opções da mensagem"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#8E8E93] opacity-75 transition-all duration-150 hover:bg-black/10 hover:text-black hover:opacity-100 active:scale-90 focus-visible:opacity-100 sm:opacity-35 sm:group-hover:opacity-100 dark:text-[#98989D] dark:hover:bg-white/10 dark:hover:text-white"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {msg.deliveryStatus === 'failed' && (
                  <div className="mt-1 flex items-center gap-2 px-1 text-[11px] text-[#FF453A]">
                    <span>{msg.errorText || 'Falha ao enviar'}</span>
                    <button
                      type="button"
                      onClick={() => handleRetryFailed(msg)}
                      className="flex items-center gap-1 font-semibold underline underline-offset-2"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Tentar novamente</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMessages((prev) => prev.filter((m) => m.id !== msg.id))}
                      className="text-[#8E8E93] hover:text-black dark:hover:text-white"
                    >
                      Descartar
                    </button>
                  </div>
                )}

                {/* Reactions Row */}
                {msg.reactions.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1 px-1">
                    <AnimatePresence>
                      {msg.reactions.map((r) => (
                        <motion.button
                          key={r.emoji}
                          type="button"
                          layout
                          initial={{ scale: 0.75, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={{ scale: 0.75, opacity: 0 }}
                          whileTap={{ scale: 0.9 }}
                          transition={{ type: 'spring', stiffness: 460, damping: 24 }}
                          onClick={() => {
                            setReactionFilterEmoji('all');
                            setReactionDetailsMsgId(msg.id);
                          }}
                          className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition-transform active:scale-95 ${
                            r.reactedByMe
                              ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                              : 'border-black/10 bg-white text-black dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white'
                          }`}
                        >
                          <IosEmoji char={r.emoji} size={15} />
                          <span className="font-mono-tabular text-[10px] font-medium">{r.count}</span>
                        </motion.button>
                      ))}
                    </AnimatePresence>
                  </div>
                )}

                {/* Comment CTA on root messages in locked announcement groups */}
                {isLockedGroupForMember && !msg.replyToId && !msg.isDeleted && !msg.id.startsWith('temp-') && (
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTo(msg);
                      window.setTimeout(() => textareaRef.current?.focus(), 40);
                    }}
                    className="mt-1 inline-flex items-center gap-1 rounded-full bg-black/[0.06] px-2.5 py-1 text-[11px] font-semibold text-black/80 transition-colors hover:bg-black/10 dark:bg-white/[0.08] dark:text-white/85 dark:hover:bg-white/15"
                  >
                    <MessageSquare className="h-3 w-3" />
                    <span>Comentar</span>
                  </button>
                )}
              </div>
            </motion.div>
          );
        })}

        <div ref={listEndRef} />
      </div>

      {/* Floating Scroll-to-Bottom Button */}
      <AnimatePresence>
        {showScrollDown && (
          <motion.button
            type="button"
            initial={{ opacity: 0, scale: 0.88, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.88, y: 8 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={() => scrollToBottom('smooth')}
            aria-label="Ir para o fim da conversa"
            className="absolute bottom-24 right-4 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-black/10 bg-white text-black shadow-lg transition-transform active:scale-95 dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:text-white"
          >
            <ChevronDown className="h-5 w-5" />
          </motion.button>
        )}
      </AnimatePresence>

      {/* Comfortable Solid iOS Composer or Multi-Select Action Bar (Ref 2 Style) */}
      {selectionMode ? (
        <div className="pb-safe relative border-t border-black/[0.08] bg-[#F6F6F6]/95 px-3 py-2 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#121212]/95">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={batchBusy || selectedMsgIds.length === 0}
              onClick={() => {
                const picked = messages.filter((m) => selectedMsgIds.includes(m.id) && !m.isDeleted);
                if (picked.length > 0) openForwardPicker(picked);
              }}
              aria-label="Encaminhar mensagens selecionadas"
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#007AFF] transition-opacity hover:bg-black/5 active:scale-95 disabled:opacity-35 dark:text-[#0A84FF] dark:hover:bg-white/10"
            >
              <Forward className="h-[20px] w-[20px]" strokeWidth={1.9} />
            </button>

            <span className="font-mono-tabular text-[13px] font-semibold text-black dark:text-white">
              {selectedMsgIds.length === 1 ? '1 Selecionada' : `${selectedMsgIds.length} Selecionadas`}
            </span>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={batchBusy || selectedMsgIds.length === 0}
                onClick={handleBatchCopy}
                aria-label="Copiar selecionadas"
                title="Copiar"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#007AFF] transition-opacity hover:bg-black/5 active:scale-95 disabled:opacity-35 dark:text-[#0A84FF] dark:hover:bg-white/10"
              >
                <Copy className="h-[18px] w-[18px]" strokeWidth={1.85} />
              </button>
              <button
                type="button"
                disabled={batchBusy || selectedMsgIds.length === 0}
                onClick={handleBatchStar}
                aria-label="Favoritar selecionadas"
                title="Favoritar"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#007AFF] transition-opacity hover:bg-black/5 active:scale-95 disabled:opacity-35 dark:text-[#0A84FF] dark:hover:bg-white/10"
              >
                <Star className="h-[18px] w-[18px]" strokeWidth={1.85} />
              </button>
              <button
                type="button"
                disabled={batchBusy || selectedMsgIds.length === 0}
                onClick={handleBatchDelete}
                aria-label="Apagar selecionadas"
                title="Apagar"
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#FF453A] transition-opacity hover:bg-[#FF453A]/10 active:scale-95 disabled:opacity-35"
              >
                <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.85} />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          className={`relative border-t border-black/[0.08] bg-[#F6F6F6]/95 px-2.5 pt-2 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-[#161618]/95 ${
            showAttachSheet ? 'pb-0' : 'pb-safe pb-2'
          }`}
        >
          {error && <p className="mb-2 text-xs font-medium text-[#FF453A]">{error}</p>}

          {uploadPct !== null && (
            <div className="mb-2 flex items-center gap-2 text-xs text-[#8E8E93]">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-[#1C1C1E]">
                <div className="h-full bg-black dark:bg-white" style={{ width: `${uploadPct}%` }} />
              </div>
              <span className="font-mono-tabular">{uploadPct}%</span>
              <button
                type="button"
                onClick={() => uploadAbortRef.current?.abort()}
                className="font-semibold text-[#FF453A] hover:underline"
              >
                Cancelar
              </button>
            </div>
          )}

          <AnimatePresence initial={false}>
            {slashCandidates.length > 0 && canSendMessages && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="mb-2 max-h-64 overflow-y-auto rounded-2xl border border-black/10 bg-white shadow-lg dark:border-white/[0.1] dark:bg-[#1C1C1E]"
              >
                <div className="flex items-center gap-1.5 border-b border-black/[0.06] px-3.5 py-2 text-[11px] font-semibold text-[#8E8E93] dark:border-white/[0.06]">
                  <Terminal className="h-3.5 w-3.5" />
                  <span>Comandos rápidos</span>
                </div>
                {slashCandidates.map((cmd) => (
                  <button
                    key={cmd.id}
                    type="button"
                    disabled={commandBusy}
                    onClick={() => executeSlashCommand(cmd.id)}
                    className="flex min-h-[50px] w-full items-center gap-3 border-b border-black/[0.05] px-3.5 py-2 text-left last:border-b-0 hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/[0.05] dark:hover:bg-white/[0.06]"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-black/[0.06] text-black dark:bg-white/[0.1] dark:text-white">
                      {cmd.icon === 'lock' ? (
                        <Lock className="h-4 w-4" />
                      ) : cmd.icon === 'unlock' ? (
                        <Unlock className="h-4 w-4" />
                      ) : cmd.icon === 'shield' ? (
                        <ShieldCheck className="h-4 w-4" />
                      ) : cmd.icon === 'theme' ? (
                        <Palette className="h-4 w-4" />
                      ) : cmd.icon === 'media' ? (
                        <ImageIcon className="h-4 w-4" />
                      ) : cmd.icon === 'camera' ? (
                        <Camera className="h-4 w-4 text-[#007AFF]" />
                      ) : cmd.icon === 'location' ? (
                        <MapPin className="h-4 w-4 text-[#34C759]" />
                      ) : cmd.icon === 'contact' ? (
                        <User className="h-4 w-4 text-[#AF52DE]" />
                      ) : cmd.icon === 'mute' ? (
                        <BellOff className="h-4 w-4 text-[#FF9500]" />
                      ) : cmd.icon === 'favorite' ? (
                        <Star className="h-4 w-4 text-[#FFCC00]" />
                      ) : cmd.icon === 'clear' ? (
                        <Eraser className="h-4 w-4 text-[#FF3B30]" />
                      ) : cmd.icon === 'help' ? (
                        <HelpCircle className="h-4 w-4 text-[#5856D6]" />
                      ) : cmd.icon === 'poll' ? (
                        <BarChart3 className="h-4 w-4 text-[#007AFF]" />
                      ) : (
                        <Info className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-xs font-bold text-black dark:text-white">
                          {cmd.command}
                        </span>
                        <span className="truncate text-xs font-semibold text-black/80 dark:text-white/85">
                          {cmd.title}
                        </span>
                      </div>
                      <p className="truncate text-[11px] text-[#8E8E93]">{cmd.description}</p>
                    </div>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {mentionCandidates.length > 0 && canSendMessages && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="mb-2 max-h-48 overflow-y-auto rounded-2xl border border-black/10 bg-white shadow-lg dark:border-white/[0.1] dark:bg-[#1C1C1E]"
              >
                {mentionCandidates.map((p) => (
                  <button
                    key={p.user.id}
                    type="button"
                    onClick={() => handleInsertMention(p.user)}
                    className="flex min-h-[44px] w-full items-center gap-2.5 border-b border-black/[0.05] px-3.5 py-2 text-left last:border-b-0 hover:bg-black/[0.04] dark:border-white/[0.05] dark:hover:bg-white/[0.06]"
                  >
                    <Avatar src={p.user.avatarUrl} name={p.user.displayName} size="xs" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-black dark:text-white">{p.user.displayName}</p>
                      <p className="font-mono-tabular truncate text-[11px] text-[#8E8E93]">
                        {p.user.username ? `@${p.user.username}` : p.user.inconId}
                      </p>
                    </div>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence initial={false}>
            {(replyTo || editingMsg) && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="mb-2 flex items-center justify-between rounded-2xl border border-black/[0.06] bg-[#F2F2F7] px-3.5 py-2 text-xs dark:border-white/[0.08] dark:bg-[#1C1C1E]"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-black dark:text-white">
                    {editingMsg ? 'Editando mensagem' : `Respondendo a ${replyTo?.senderName}`}
                  </p>
                  <p className="truncate text-[#8E8E93]">
                    <IosEmojiText text={editingMsg ? getReplyPreviewText(editingMsg) : replyTo ? getReplyPreviewText(replyTo) : ''} />
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (editingMsg) {
                      setEditingMsg(null);
                      setText('');
                    } else {
                      setReplyTo(null);
                    }
                  }}
                  aria-label="Cancelar"
                  className="ml-2 flex h-7 w-7 items-center justify-center rounded-full text-[#8E8E93] transition-colors hover:bg-black/5 active:scale-95 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Emoji & Categorized Sticker Drawer */}
          <AnimatePresence initial={false}>
            {showEmojiPicker && canSendMessages && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="mb-2.5 space-y-2"
              >
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEmojiTab('emojis')}
                    className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-95 ${
                      emojiTab === 'emojis'
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'bg-[#F2F2F7] text-[#8E8E93] dark:bg-[#1C1C1E]'
                    }`}
                  >
                    <Smile className="h-3.5 w-3.5" />
                    <span>Emojis</span>
                  </button>
                  {canSendMedia && (
                    <button
                      type="button"
                      onClick={() => setEmojiTab('stickers')}
                      className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all duration-150 active:scale-95 ${
                        emojiTab === 'stickers'
                          ? 'bg-black text-white dark:bg-white dark:text-black'
                          : 'bg-[#F2F2F7] text-[#8E8E93] dark:bg-[#1C1C1E]'
                      }`}
                    >
                      <Sticker className="h-3.5 w-3.5" />
                      <span>Figurinhas</span>
                    </button>
                  )}
                </div>

                {emojiTab === 'emojis' ? (
                  <EmojiPicker
                    onSelect={(emoji) => handleTextChange(text + emoji)}
                    onClose={() => setShowEmojiPicker(false)}
                  />
                ) : (
                  <StickerDrawer
                    onSelectSticker={handleSendSticker}
                    onClose={() => setShowEmojiPicker(false)}
                  />
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Hidden Specialized Inputs */}
          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/mp4,video/webm,video/quicktime"
            onChange={handleFileUpload}
            className="hidden"
          />
          <input
            ref={docInputRef}
            type="file"
            accept=".pdf,.doc,.docx,.xlsx,.txt,.csv,.zip,application/pdf,text/plain,text/csv,application/zip"
            onChange={handleFileUpload}
            className="hidden"
          />

          {!canComposeCurrent ? (
            <div className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-2xl bg-black/[0.05] px-4 py-2.5 text-center text-xs font-medium text-[#636366] dark:bg-[#1C1C1E] dark:text-[#98989F]">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                {isLockedGroupForMember
                  ? 'Somente proprietário/administradores publicam · toque em Comentar em um aviso para opinar.'
                  : 'Apenas administradores podem enviar mensagens neste grupo.'}
              </span>
            </div>
          ) : recordState === 'preview' && previewAudio ? (
            <div className="flex items-center gap-2 rounded-2xl border border-black/10 bg-white px-2.5 py-2 dark:border-white/[0.12] dark:bg-[#1C1C1E]">
              <button
                type="button"
                onClick={() => stopActiveRecording(true)}
                aria-label="Descartar gravação"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#FF453A] hover:bg-[#FF453A]/10"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <div className="min-w-0 flex-1">
                <VoiceMessagePlayer src={previewAudio.url} isLightBubble={!appIsDark} />
              </div>
              <button
                type="button"
                onClick={() => sendVoiceFile(previewAudio.file)}
                aria-label="Enviar áudio"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#007AFF] text-white dark:bg-[#0A84FF]"
              >
                <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
              </button>
            </div>
          ) : (
            <div className="flex items-end gap-1.5">
              {recordState === 'idle' && canSendMedia && (
                <button
                  type="button"
                  onClick={() => {
                    setShowEmojiPicker(false);
                    setShowAttachSheet((v) => !v);
                  }}
                  aria-label={showAttachSheet ? 'Fechar menu de anexos' : 'Abrir menu de anexos'}
                  aria-expanded={showAttachSheet}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all duration-150 active:scale-95 ${
                    showAttachSheet
                      ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                      : 'text-[#007AFF] hover:bg-black/5 dark:text-[#0A84FF] dark:hover:bg-white/10'
                  }`}
                >
                  <Plus
                    className={`h-[20px] w-[20px] transition-transform duration-200 ${showAttachSheet ? 'rotate-45' : ''}`}
                    strokeWidth={1.9}
                  />
                </button>
              )}

              {recordState === 'recording' || recordState === 'paused' ? (
                <div className="flex min-h-[32px] flex-1 items-center justify-between gap-1.5 rounded-full border border-black/10 bg-white pl-2 pr-1.5 dark:border-white/[0.12] dark:bg-[#1C1C1E]">
                  <button
                    type="button"
                    onClick={() => stopActiveRecording(true)}
                    aria-label="Cancelar gravação de áudio"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#FF453A] transition-colors hover:bg-[#FF453A]/10 active:scale-95"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>

                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        recordState === 'recording' ? 'animate-pulse bg-[#FF453A]' : 'bg-[#636366] dark:bg-[#98989F]'
                      }`}
                    />
                    <span className="font-mono-tabular shrink-0 text-[11px] font-medium text-black dark:text-white">
                      {formatCallDuration(recordSeconds)}
                    </span>
                    <div className="flex h-3.5 flex-1 items-center gap-[2px] overflow-hidden">
                      {recordLevels.map((lv, idx) => (
                        <span
                          key={idx}
                          className="w-[2px] flex-1 rounded-full bg-black/70 transition-all dark:bg-white/80"
                          style={{ height: `${Math.round(lv * 100)}%` }}
                        />
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={togglePauseRecording}
                    aria-label={recordState === 'paused' ? 'Retomar gravação' : 'Pausar gravação'}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black/10 text-black transition-transform active:scale-95 dark:bg-white/10 dark:text-white"
                  >
                    {recordState === 'paused' ? <Play className="h-2.5 w-2.5" /> : <Pause className="h-2.5 w-2.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => stopActiveRecording(false)}
                    aria-label="Concluir gravação para revisar"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#007AFF] text-white transition-transform active:scale-95 dark:bg-[#0A84FF]"
                  >
                    <Square className="h-2 w-2 fill-current" />
                  </button>
                </div>
              ) : (
                <div className="relative flex flex-1 flex-col justify-center rounded-[18px] border border-black/[0.12] bg-white px-3 py-1 shadow-[0_1px_2px_rgba(0,0,0,0.04)] dark:border-white/[0.14] dark:bg-[#1C1C1E]">
                  <div className="flex items-end gap-1">
                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={text}
                      aria-label="Campo de mensagem"
                      onChange={(e) => handleTextChange(e.target.value, e.target.selectionStart ?? undefined)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
                          e.preventDefault();
                          applyBoldFormatting();
                          return;
                        }
                        if (e.key === 'Escape') {
                          setShowAttachSheet(false);
                          setShowEmojiPicker(false);
                          return;
                        }
                        if (e.key === 'Enter' && !e.shiftKey) {
                          if (slashCandidates.length === 1 && slashQuery !== null) {
                            e.preventDefault();
                            executeSlashCommand(slashCandidates[0].id);
                            return;
                          }
                          if (enterToSend) {
                            e.preventDefault();
                            handleSend();
                          }
                        }
                      }}
                      placeholder={
                        conversation.type === 'group' && isGroupAdminOrOwner
                          ? 'Mensagem ou / para comandos...'
                          : conversation.e2eeReady
                            ? 'Mensagem protegida...'
                            : 'Mensagem'
                      }
                      className="emoji-ios max-h-[80px] min-h-[24px] flex-1 resize-none bg-transparent py-0.5 text-[14px] leading-snug text-black placeholder-[#8E8E93] focus:outline-none dark:text-white dark:placeholder-[#98989F]"
                    />
                    {text.length > 0 && (
                      <button
                        type="button"
                        onClick={applyBoldFormatting}
                        aria-label="Formatar seleção em negrito (*texto*)"
                        title="Negrito (*texto* · Ctrl+B)"
                        className="no-target-scale mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#636366] transition-colors hover:bg-black/5 hover:text-[#007AFF] active:scale-95 dark:text-[#98989F] dark:hover:bg-white/10 dark:hover:text-[#0A84FF]"
                      >
                        <Bold className="h-[14px] w-[14px]" strokeWidth={2.4} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowAttachSheet(false);
                        setShowEmojiPicker((s) => !s);
                      }}
                      aria-label="Figurinhas e emojis"
                      aria-expanded={showEmojiPicker}
                      className={`no-target-scale mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-all duration-150 active:scale-95 ${
                        showEmojiPicker
                          ? 'bg-[#007AFF] text-white dark:bg-[#0A84FF]'
                          : 'text-[#8E8E93] hover:text-[#007AFF] dark:text-[#98989F] dark:hover:text-[#0A84FF]'
                      }`}
                    >
                      <Sticker className="h-[15px] w-[15px]" strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
              )}

              {recordState === 'idle' &&
                (text.trim() || !canSendMedia ? (
                  <button
                    type="button"
                    disabled={!text.trim()}
                    onClick={handleSend}
                    aria-label="Enviar mensagem"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#007AFF] text-white transition-transform duration-150 active:scale-95 disabled:opacity-40 dark:bg-[#0A84FF]"
                  >
                    <ArrowUp className="h-[16px] w-[16px]" strokeWidth={2.5} />
                  </button>
                ) : (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAttachSheet(false);
                        setShowEmojiPicker(false);
                        setCameraModalOpen(true);
                      }}
                      aria-label="Abrir câmera"
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[#007AFF] transition-all duration-150 hover:bg-black/5 active:scale-95 dark:text-[#0A84FF] dark:hover:bg-white/10"
                    >
                      <Camera className="h-[18px] w-[18px]" strokeWidth={1.85} />
                    </button>
                    <button
                      type="button"
                      onClick={startVoiceRecording}
                      aria-label="Gravar mensagem de voz"
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[#007AFF] transition-all duration-150 hover:bg-black/5 active:scale-95 dark:text-[#0A84FF] dark:hover:bg-white/10"
                    >
                      <Mic className="h-[18px] w-[18px]" strokeWidth={1.85} />
                    </button>
                  </div>
                ))}
            </div>
          )}

          {/* WhatsApp iOS Reference Attachment Drawer (6 items, 2 rows x 4 cols) */}
          <AnimatePresence initial={false}>
            {showAttachSheet && (
              <motion.div
                role="region"
                aria-label="Menu de anexos"
                initial={{ opacity: 0, height: 0, y: 12 }}
                animate={{ opacity: 1, height: 'auto', y: 0 }}
                exit={{ opacity: 0, height: 0, y: 12 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className="-mx-2.5 mt-2 overflow-hidden rounded-t-[20px] border-t border-black/[0.06] bg-[#F2F2F7] dark:border-white/[0.08] dark:bg-[#1C1C1E]"
              >
                <div className="pb-safe px-5 pb-6 pt-5">
                  <div className="mx-auto grid max-w-md grid-cols-4 gap-x-2 gap-y-5">
                    {[
                      {
                        id: 'photos',
                        label: 'Fotos',
                        ariaLabel: 'Enviar fotos ou vídeos do dispositivo',
                        colorClass: 'text-[#007AFF] dark:text-[#0A84FF]',
                        onClick: () => mediaInputRef.current?.click(),
                        svg: (
                          <svg viewBox="0 0 24 24" className="h-[26px] w-[26px]" aria-hidden="true">
                            <rect x="2.5" y="4.5" width="19" height="15" rx="3" fill="currentColor" />
                            <circle cx="8.2" cy="9.5" r="1.6" className="fill-white dark:fill-[#2C2C2E]" />
                            <path
                              d="M5.2 17l4.3-4.6a.9.9 0 0 1 1.3 0l2.1 2.2 2.4-2.8a.9.9 0 0 1 1.38.02L19 15.2V17a1 1 0 0 1-1 1H6a1 1 0 0 1-.8-1Z"
                              className="fill-white dark:fill-[#2C2C2E]"
                            />
                          </svg>
                        ),
                      },
                      {
                        id: 'camera',
                        label: 'Câmera',
                        ariaLabel: 'Abrir câmera para tirar foto',
                        colorClass: 'text-[#FF2D55] dark:text-[#FF375F]',
                        onClick: () => setCameraModalOpen(true),
                        svg: (
                          <svg viewBox="0 0 24 24" className="h-[26px] w-[26px]" aria-hidden="true">
                            <path
                              d="M8.6 5.2a1.8 1.8 0 0 1 1.5-.8h3.8c.6 0 1.16.3 1.5.8l.95 1.3H19a2.8 2.8 0 0 1 2.8 2.8v7.4A2.8 2.8 0 0 1 19 19.5H5a2.8 2.8 0 0 1-2.8-2.8V9.3A2.8 2.8 0 0 1 5 6.5h2.65l.95-1.3Z"
                              fill="currentColor"
                            />
                            <circle cx="12" cy="13" r="3.4" className="fill-white dark:fill-[#2C2C2E]" />
                          </svg>
                        ),
                      },
                      {
                        id: 'location',
                        label: 'Localização',
                        ariaLabel: 'Compartilhar localização atual',
                        colorClass: 'text-[#25D366] dark:text-[#30D158]',
                        onClick: () => setShowLocationModal(true),
                        svg: (
                          <svg viewBox="0 0 24 24" className="h-[26px] w-[26px]" aria-hidden="true">
                            <path
                              d="M12 2.5c-3.95 0-7.1 3.1-7.1 7.05 0 4.9 5.95 11.15 6.48 11.7a.85.85 0 0 0 1.24 0c.53-.55 6.48-6.8 6.48-11.7C19.1 5.6 15.95 2.5 12 2.5Z"
                              fill="currentColor"
                            />
                            <circle cx="12" cy="9.5" r="2.7" className="fill-white dark:fill-[#2C2C2E]" />
                          </svg>
                        ),
                      },
                      {
                        id: 'contact',
                        label: 'Contato',
                        ariaLabel: 'Compartilhar contato autorizado',
                        colorClass: 'text-[#007AFF] dark:text-[#0A84FF]',
                        onClick: () => setShowContactPicker(true),
                        svg: (
                          <svg viewBox="0 0 24 24" className="h-[26px] w-[26px]" aria-hidden="true">
                            <circle cx="12" cy="8.2" r="3.7" fill="currentColor" />
                            <path
                              d="M5 19.2c0-3.35 3.13-5.7 7-5.7s7 2.35 7 5.7c0 .55-.45 1-1 1H6c-.55 0-1-.45-1-1Z"
                              fill="currentColor"
                            />
                          </svg>
                        ),
                      },
                      {
                        id: 'document',
                        label: 'Documento',
                        ariaLabel: 'Enviar documento PDF, DOCX ou arquivo',
                        colorClass: 'text-[#5856D6] dark:text-[#7D7AFF]',
                        onClick: () => docInputRef.current?.click(),
                        svg: (
                          <svg viewBox="0 0 24 24" className="h-[26px] w-[26px]" aria-hidden="true">
                            <path
                              d="M6.5 3.2A2.2 2.2 0 0 0 4.3 5.4v13.2a2.2 2.2 0 0 0 2.2 2.2h11a2.2 2.2 0 0 0 2.2-2.2V9.2l-5.8-6H6.5Z"
                              fill="currentColor"
                            />
                            <path
                              d="M13.9 3.2v4.6c0 .77.63 1.4 1.4 1.4h4.4"
                              fill="#FFFFFF"
                              fillOpacity="0.45"
                            />
                          </svg>
                        ),
                      },
                      {
                        id: 'poll',
                        label: 'Enquete',
                        ariaLabel: 'Criar nova enquete na conversa',
                        colorClass: 'text-[#FFAA00] dark:text-[#FFB340]',
                        onClick: () => {
                          setPollQuestion('');
                          setPollOptions(['', '']);
                          setPollAllowMultiple(false);
                          setShowPollModal(true);
                        },
                        svg: (
                          <svg viewBox="0 0 24 24" className="h-[26px] w-[26px]" aria-hidden="true">
                            <rect x="4" y="5.5" width="16" height="3.2" rx="1.6" fill="currentColor" />
                            <rect x="4" y="10.4" width="12.5" height="3.2" rx="1.6" fill="currentColor" />
                            <rect x="4" y="15.3" width="8.5" height="3.2" rx="1.6" fill="currentColor" />
                          </svg>
                        ),
                      },
                    ].map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-label={item.ariaLabel}
                        onClick={() => {
                          setShowAttachSheet(false);
                          item.onClick();
                        }}
                        className="group flex flex-col items-center gap-2 rounded-2xl py-0.5 transition-transform active:scale-95"
                      >
                        <span
                          className={`flex h-[58px] w-[58px] items-center justify-center rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)] transition-transform duration-150 group-hover:scale-[1.03] dark:bg-[#2C2C2E] dark:shadow-none ${item.colorClass}`}
                        >
                          {item.svg}
                        </span>
                        <span className="text-[12px] font-normal leading-tight tracking-[-0.01em] text-[#1C1C1E] dark:text-[#F2F2F7]">
                          {item.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* SOLID OPAQUE iOS Message Context Menu (Long-press or 3-dots) */}
      <AnimatePresence>
        {contextMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
            onClick={() => setContextMsgId(null)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="pb-safe w-full max-w-sm space-y-2"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Quick Emoji Reaction Bar (supports add, change, and remove) */}
              <div className="space-y-1.5 rounded-2xl border border-black/10 bg-white px-3 py-2 shadow-2xl dark:border-white/[0.1] dark:bg-[#1C1C1E]">
                <div className="flex items-center justify-between gap-1">
                  {REACTION_EMOJIS.map((em) => {
                    const isActive = contextMsg.reactions.some((r) => r.reactedByMe && r.emoji === em);
                    return (
                      <motion.button
                        key={em}
                        type="button"
                        whileTap={{ scale: 0.82 }}
                        onClick={() => void handleReact(contextMsg.id, em)}
                        className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors active:scale-95 ${
                          isActive
                            ? 'bg-black/15 ring-2 ring-black dark:bg-white/20 dark:ring-white'
                            : 'hover:bg-black/5 dark:hover:bg-[#2C2C2E]'
                        }`}
                      >
                        <IosEmoji char={em} size={28} />
                      </motion.button>
                    );
                  })}
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.82 }}
                    onClick={() => {
                      const targetId = contextMsg.id;
                      setContextMsgId(null);
                      setReactingMsgId(targetId);
                    }}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/5 text-[#8E8E93] transition-colors hover:bg-black/10 hover:text-black dark:bg-[#2C2C2E] dark:hover:bg-[#3A3A3C] dark:hover:text-white"
                    title="Mais reações iOS"
                    aria-label="Escolher qualquer emoji"
                  >
                    <Plus className="h-4 w-4" />
                  </motion.button>
                </div>
                {contextMsg.reactions.some((r) => r.reactedByMe) && (
                  <div className="flex items-center justify-between border-t border-black/[0.06] pt-1.5 dark:border-white/[0.08]">
                    <span className="text-[11px] text-[#8E8E93]">
                      Toque em outro emoji para alterar
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRemoveReaction(contextMsg.id)}
                      className="text-[11px] font-semibold text-[#FF453A] hover:underline"
                    >
                      Remover reação
                    </button>
                  </div>
                )}
              </div>

              {/* Action Sheet Group */}
              <div className="divide-y divide-black/[0.08] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl dark:divide-white/[0.08] dark:border-white/[0.1] dark:bg-[#1C1C1E]">
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(contextMsg);
                    setContextMsgId(null);
                    window.setTimeout(() => textareaRef.current?.focus(), 50);
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-3">
                    <Reply className="h-4 w-4 text-[#007AFF]" />
                    <span>Responder / Mencionar</span>
                  </div>
                </button>

                {(contextMsg.type === 'text' ||
                  contextMsg.type === 'e2ee' ||
                  contextMsg.type === 'location' ||
                  contextMsg.type === 'contact') && (
                  <button
                    type="button"
                    onClick={() => handleCopyMessage(contextMsg)}
                    className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                  >
                    <div className="flex items-center gap-3">
                      <Copy className="h-4 w-4 text-[#8E8E93]" />
                      <span>Copiar texto</span>
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleToggleStar(contextMsg.id)}
                  className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-3">
                    <Star
                      className={`h-4 w-4 ${
                        contextMsg.isStarred ? 'fill-[#FF9500] text-[#FF9500]' : 'text-[#8E8E93]'
                      }`}
                    />
                    <span>{contextMsg.isStarred ? 'Remover dos favoritos' : 'Favoritar mensagem'}</span>
                  </div>
                  {contextMsg.isStarred && (
                    <span className="text-xs font-semibold text-[#FF9500]">★ Salvo</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    openForwardPicker([contextMsg]);
                    setContextMsgId(null);
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-3">
                    <Forward className="h-4 w-4 text-[#8E8E93]" />
                    <span>Encaminhar</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => void handleShareMessage(contextMsg)}
                  className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-3">
                    <Share2 className="h-4 w-4 text-[#8E8E93]" />
                    <span>Compartilhar</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode(true);
                    setSelectedMsgIds([contextMsg.id]);
                    setContextMsgId(null);
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="h-4 w-4 text-[#8E8E93]" />
                    <span>Selecionar</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handlePin(contextMsg.id)}
                  className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-3">
                    <Pin className="h-4 w-4 text-[#8E8E93]" />
                    <span>{contextMsg.isPinned ? 'Desafixar mensagem' : 'Fixar mensagem'}</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setInfoMsgId(contextMsg.id);
                    setContextMsgId(null);
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  <div className="flex items-center gap-3">
                    <Info className="h-4 w-4 text-[#8E8E93]" />
                    <span>Dados da mensagem</span>
                  </div>
                </button>

                {contextMsg.senderId === currentUser.id &&
                  (contextMsg.type === 'text' || contextMsg.type === 'e2ee') && (
                    <button
                      type="button"
                      onClick={() => {
                        const raw =
                          contextMsg.type === 'e2ee'
                            ? decryptedMap[contextMsg.id] || ''
                            : contextMsg.content;
                        setEditingMsg(contextMsg);
                        setText(raw);
                        setContextMsgId(null);
                        window.setTimeout(() => textareaRef.current?.focus(), 50);
                      }}
                      className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                    >
                      <div className="flex items-center gap-3">
                        <Pencil className="h-4 w-4 text-[#8E8E93]" />
                        <span>Editar</span>
                      </div>
                    </button>
                  )}

                {!contextMsg.isDeleted && (
                  <button
                    type="button"
                    onClick={() => handleDeleteDirect(contextMsg, 'me')}
                    className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-[#FF453A] hover:bg-[#FF453A]/10"
                  >
                    <div className="flex items-center gap-3">
                      <Trash2 className="h-4 w-4 text-[#FF453A]" />
                      <span>Excluir para mim mesmo</span>
                    </div>
                  </button>
                )}

                {!contextMsg.isDeleted && canDeleteForEveryone(contextMsg) && (
                  <button
                    type="button"
                    onClick={() => handleDeleteDirect(contextMsg, 'everyone')}
                    className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-[#FF453A] hover:bg-[#FF453A]/10"
                  >
                    <div className="flex items-center gap-3">
                      <Trash2 className="h-4 w-4 fill-current text-[#FF453A]" />
                      <div>
                        <span className="font-semibold">Excluir permanente</span>
                        <p className="text-[11px] opacity-80">Apaga para todos os membros</p>
                      </div>
                    </div>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setContextMsgId(null)}
                className="min-h-[48px] w-full rounded-2xl border border-black/10 bg-white text-sm font-semibold text-black shadow-xl dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
              >
                Cancelar
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Standalone Reaction Emoji Picker Modal */}
      <AnimatePresence>
        {reactingMsgId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
            onClick={() => setReactingMsgId(null)}
          >
            <div className="w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
              <EmojiPicker
                title="Reagir com emoji iOS 26"
                onSelect={(emoji) => {
                  const targetId = reactingMsgId;
                  setReactingMsgId(null);
                  handleReact(targetId, emoji);
                }}
                onClose={() => setReactingMsgId(null)}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Contact Share Picker Modal */}
      <AnimatePresence>
        {showContactPicker && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
            onClick={() => setShowContactPicker(false)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              className="pb-safe w-full max-w-md rounded-t-3xl border border-black/10 bg-white p-5 text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold">Compartilhar contato</h3>
                <button
                  type="button"
                  onClick={() => setShowContactPicker(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {contacts.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#8E8E93]">
                  Você ainda não possui contatos salvos para compartilhar.
                </p>
              ) : (
                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {contacts.map((c) => (
                    <button
                      key={c.user.id}
                      type="button"
                      onClick={() => handleSendContact(c)}
                      className="flex min-h-[54px] w-full items-center gap-3 rounded-xl bg-[#F2F2F7] px-3.5 py-2 text-left hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:hover:bg-[#2C2C2E]"
                    >
                      <Avatar src={c.user.avatarUrl} name={c.user.displayName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{c.user.displayName}</p>
                        <p className="font-mono-tabular text-[11px] text-[#8E8E93]">{c.user.inconId}</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Location Share Modal */}
      {showLocationModal && (
        <LocationShareModal
          onSendLocation={handleSendLocation}
          onClose={() => setShowLocationModal(false)}
        />
      )}

      {/* Fullscreen Media Lightbox */}
      <AnimatePresence>
        {lightboxMedia && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex flex-col bg-black text-white"
            onClick={() => setLightboxMedia(null)}
          >
            <div
              className="pt-safe flex items-center justify-between px-4 py-3"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                aria-label="Fechar visualização"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
              <span className="max-w-[60%] truncate text-xs font-medium text-white/80">
                {lightboxMedia.name || (lightboxMedia.type === 'video' ? 'Vídeo' : 'Fotografia')}
              </span>
              <button
                type="button"
                onClick={() => triggerAuthorizedDownload(lightboxMedia.url, lightboxMedia.name || 'midia-inconchat')}
                aria-label="Baixar mídia"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
              >
                <Download className="h-5 w-5" />
              </button>
            </div>
            <div className="flex flex-1 items-center justify-center p-4" onClick={() => setLightboxMedia(null)}>
              {lightboxMedia.type === 'video' ? (
                <ChatAuthorizedVideo
                  src={lightboxMedia.url}
                  autoPlay
                  onClick={(e) => e.stopPropagation()}
                  className="max-h-full max-w-full rounded-xl"
                />
              ) : (
                <div onClick={(e) => e.stopPropagation()} className="flex max-h-full max-w-full items-center justify-center">
                  <ChatAuthorizedImage
                    src={lightboxMedia.url}
                    alt={lightboxMedia.name || 'Imagem'}
                    className="max-h-[82vh] max-w-full rounded-xl object-contain"
                  />
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Multi-Recipient Forward Picker Modal (Ref 2 Style) */}
      <AnimatePresence>
        {forwardingMsgs.length > 0 && (() => {
          const q = forwardSearch.trim().toLowerCase();
          const filteredRecents = forwardTargetsCatalog.recentConvs.filter(
            (r) => !q || r.title.toLowerCase().includes(q) || r.subtitle.toLowerCase().includes(q)
          );
          const filteredContacts = forwardTargetsCatalog.extraContacts.filter(
            (c) => !q || c.title.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q)
          );
          const allTargets = [...forwardTargetsCatalog.recentConvs, ...forwardTargetsCatalog.extraContacts];
          const selectedNames = forwardSelectedKeys
            .map((key) => allTargets.find((t) => t.key === key)?.title)
            .filter((name): name is string => Boolean(name));

          return (
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Encaminhar mensagem"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
              onClick={() => {
                if (!forwardSending) setForwardingMsgs([]);
              }}
            >
              <motion.div
                initial={{ y: 36, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 24, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-black/10 bg-[#F2F2F7] text-black shadow-2xl dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Top Header: Cancelar + Search Input */}
                <div className="flex items-center gap-2.5 border-b border-black/[0.07] bg-[#F6F6F6] px-4 py-3 dark:border-white/[0.08] dark:bg-[#161618]">
                  <button
                    type="button"
                    disabled={forwardSending}
                    onClick={() => setForwardingMsgs([])}
                    className="shrink-0 text-sm font-medium text-[#007AFF] hover:opacity-80 disabled:opacity-40 dark:text-[#0A84FF]"
                  >
                    Cancelar
                  </button>
                  <div className="flex min-h-[36px] flex-1 items-center gap-2 rounded-xl bg-black/[0.07] px-3 dark:bg-[#242428]">
                    <Search className="h-3.5 w-3.5 shrink-0 text-[#636366] dark:text-[#98989F]" />
                    <input
                      type="text"
                      value={forwardSearch}
                      onChange={(e) => setForwardSearch(e.target.value)}
                      placeholder="Buscar conversa ou contato"
                      aria-label="Buscar destinatário"
                      className="w-full bg-transparent text-sm text-black placeholder-[#636366] focus:outline-none dark:text-white dark:placeholder-[#98989F]"
                    />
                    {forwardSearch && (
                      <button
                        type="button"
                        aria-label="Limpar busca"
                        onClick={() => setForwardSearch('')}
                        className="no-target-scale flex h-5 w-5 items-center justify-center rounded-full bg-black/15 text-[#636366] dark:bg-white/15 dark:text-[#D1D1D6]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Scrollable Recipient Lists */}
                <div className="flex-1 overflow-y-auto bg-white dark:bg-[#101010]">
                  {filteredRecents.length > 0 && (
                    <div>
                      <p className="border-b border-black/[0.05] bg-[#F2F2F7] px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#636366] dark:border-white/[0.06] dark:bg-[#18181A] dark:text-[#98989F]">
                        Conversas recentes
                      </p>
                      <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                        {filteredRecents.map((item) => {
                          const checked = forwardSelectedKeys.includes(item.key);
                          return (
                            <button
                              key={item.key}
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              onClick={() => toggleForwardTarget(item.key)}
                              className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <Avatar src={item.avatarUrl} name={item.title} size="sm" />
                                <div className="min-w-0">
                                  <p className="truncate text-[15px] font-medium">{item.title}</p>
                                  <p className="truncate text-xs text-[#636366] dark:text-[#98989F]">{item.subtitle}</p>
                                </div>
                              </div>
                              <span
                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                                  checked
                                    ? 'border-[#007AFF] bg-[#007AFF] text-white dark:border-[#0A84FF] dark:bg-[#0A84FF]'
                                    : 'border-black/25 bg-transparent dark:border-white/25'
                                }`}
                              >
                                {checked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {filteredContacts.length > 0 && (
                    <div>
                      <p className="border-b border-black/[0.05] bg-[#F2F2F7] px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#636366] dark:border-white/[0.06] dark:bg-[#18181A] dark:text-[#98989F]">
                        Contatos
                      </p>
                      <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                        {filteredContacts.map((item) => {
                          const checked = forwardSelectedKeys.includes(item.key);
                          return (
                            <button
                              key={item.key}
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              onClick={() => toggleForwardTarget(item.key)}
                              className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-2 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <Avatar src={item.avatarUrl} name={item.title} size="sm" />
                                <div className="min-w-0">
                                  <p className="truncate text-[15px] font-medium">{item.title}</p>
                                  <p className="font-mono-tabular truncate text-xs text-[#636366] dark:text-[#98989F]">{item.subtitle}</p>
                                </div>
                              </div>
                              <span
                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                                  checked
                                    ? 'border-[#007AFF] bg-[#007AFF] text-white dark:border-[#0A84FF] dark:bg-[#0A84FF]'
                                    : 'border-black/25 bg-transparent dark:border-white/25'
                                }`}
                              >
                                {checked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {filteredRecents.length === 0 && filteredContacts.length === 0 && (
                    <div className="px-6 py-12 text-center text-xs text-[#636366] dark:text-[#98989F]">
                      Nenhuma conversa ou contato encontrado.
                    </div>
                  )}
                </div>

                {/* Bottom Selected Names + Encaminhar Action Bar */}
                <div className="pb-safe flex items-center justify-between gap-3 border-t border-black/[0.08] bg-[#F6F6F6] px-4 py-3 dark:border-white/[0.08] dark:bg-[#161618]">
                  <p className="min-w-0 flex-1 truncate text-xs text-[#636366] dark:text-[#98989F]">
                    {selectedNames.length > 0
                      ? selectedNames.join(', ')
                      : `Selecione para encaminhar (${forwardingMsgs.length})`}
                  </p>
                  <button
                    type="button"
                    disabled={forwardSelectedKeys.length === 0 || forwardSending}
                    onClick={() => void handleConfirmForward()}
                    className="flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-[#007AFF] transition-opacity hover:opacity-80 disabled:opacity-35 dark:text-[#0A84FF]"
                  >
                    {forwardSending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{forwardSending ? 'Enviando...' : 'Encaminhar'}</span>
                  </button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Info Sheet */}
      <AnimatePresence>
        {showInfo && (
          <GroupInfoSheet
            conversation={conversation}
            currentUserId={currentUser.id}
            contacts={contacts}
            onClose={() => setShowInfo(false)}
            onUpdated={onConversationUpdated}
            onLeftOrBlocked={onLeaveConversation}
            onOpenThemeEditor={onOpenChatTheme}
            onOpenUserProfile={onOpenUserProfile}
            onOpenSearch={() => {
              setShowSearch(true);
              window.setTimeout(() => searchInputRef.current?.focus(), 60);
            }}
            onOpenPrivacySettings={onOpenPrivacySettings}
            onClearChat={() => {
              fetchMessages();
            }}
            onOpenMediaGallery={() => {
              setShowInfo(false);
              setShowMediaGallery(true);
            }}
          />
        )}
      </AnimatePresence>

      {/* Conversation Media Gallery */}
      <AnimatePresence>
        {showMediaGallery && (
          <ConversationMediaModal
            conversationId={conversation.id}
            conversationTitle={conversation.title}
            currentUserId={currentUser.id}
            isGroupAdminOrOwner={isGroupAdminOrOwner}
            onClose={() => setShowMediaGallery(false)}
            onOpenLightbox={(media) => setLightboxMedia(media)}
            onOpenDocument={(file) => setPreviewDoc(file)}
            onMediaDeleted={() => {
              fetchMessages();
              onConversationUpdated();
            }}
          />
        )}
      </AnimatePresence>

      {/* In-App Document Preview */}
      <AnimatePresence>
        {previewDoc && (
          <DocumentPreviewModal
            file={previewDoc}
            onClose={() => setPreviewDoc(null)}
          />
        )}
      </AnimatePresence>

      {/* Delete Scope Sheet (Apagar para mim / Apagar para todos) */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 sm:items-center"
            onClick={() => setDeleteTarget(null)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="pb-safe w-full max-w-sm space-y-2"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="divide-y divide-black/[0.08] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl dark:divide-white/[0.08] dark:border-white/[0.1] dark:bg-[#1C1C1E]">
                <div className="px-4 py-3 text-center">
                  <p className="text-xs font-semibold text-[#8E8E93]">
                    {deleteTarget.mode === 'single'
                      ? 'Apagar mensagem'
                      : `Apagar ${deleteTarget.msgIds.length} mensagem(ns)`}
                  </p>
                </div>

                {(deleteTarget.mode === 'single'
                  ? canDeleteForEveryone(deleteTarget.msg)
                  : messages
                      .filter((m) => deleteTarget.msgIds.includes(m.id))
                      .every((m) => canDeleteForEveryone(m))) && (
                  <button
                    type="button"
                    onClick={() => executeDeleteScope('everyone')}
                    className="flex min-h-[50px] w-full items-center justify-center px-4 text-sm font-semibold text-[#FF453A] hover:bg-[#FF453A]/10"
                  >
                    Apagar para todos
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => executeDeleteScope('me')}
                  className="flex min-h-[50px] w-full items-center justify-center px-4 text-sm font-medium text-[#FF453A] hover:bg-[#FF453A]/10"
                >
                  Apagar para mim
                </button>
              </div>

              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[48px] w-full rounded-2xl border border-black/10 bg-white text-sm font-semibold text-black shadow-xl dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
              >
                Cancelar
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Poll Creator Modal */}
      <AnimatePresence>
        {showPollModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
            onClick={() => setShowPollModal(false)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="pb-safe flex max-h-[85vh] w-full max-w-md flex-col rounded-t-3xl border border-black/10 bg-white p-5 text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            >
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold">Nova enquete</h3>
                <button
                  type="button"
                  onClick={() => setShowPollModal(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 overflow-y-auto">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#8E8E93]">Pergunta</label>
                  <input
                    type="text"
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder="Qual horário prefere para a reunião?"
                    maxLength={240}
                    className="min-h-[42px] w-full rounded-xl bg-[#F2F2F7] px-3.5 text-sm focus:outline-none dark:bg-[#1C1C1E]"
                  />
                </div>
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-[#8E8E93]">Opções (2 a 6)</label>
                  {pollOptions.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) =>
                          setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                        }
                        placeholder={`Opção ${idx + 1}`}
                        maxLength={100}
                        className="min-h-[40px] flex-1 rounded-xl bg-[#F2F2F7] px-3 text-xs focus:outline-none dark:bg-[#1C1C1E]"
                      />
                      {pollOptions.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label="Remover opção"
                          className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FF453A]/10 text-[#FF453A]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                  {pollOptions.length < 6 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => [...prev, ''])}
                      className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-black/15 text-xs font-semibold text-[#8E8E93] hover:text-black dark:border-white/15 dark:hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Adicionar opção</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between rounded-2xl bg-[#F2F2F7] px-3.5 py-3 dark:bg-[#1C1C1E]">
                  <span className="text-xs font-semibold">Permitir múltiplas respostas</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pollAllowMultiple}
                    onClick={() => setPollAllowMultiple((v) => !v)}
                    style={pollAllowMultiple ? { backgroundColor: 'var(--ios-switch-bg, #20C878)' } : undefined}
                    className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                      pollAllowMultiple ? 'ring-1 ring-black/10 dark:ring-white/15' : 'bg-black/15 dark:bg-[#3A3A3C]'
                    }`}
                  >
                    <span
                      style={pollAllowMultiple ? { backgroundColor: 'var(--ios-switch-thumb, #FFFFFF)' } : undefined}
                      className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                        pollAllowMultiple ? 'translate-x-5' : 'translate-x-0 bg-white'
                      }`}
                    />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={
                    creatingPoll ||
                    !pollQuestion.trim() ||
                    pollOptions.filter((o) => o.trim().length > 0).length < 2
                  }
                  onClick={() => void handleCreatePoll()}
                  className="min-h-[46px] w-full rounded-xl bg-black text-xs font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
                >
                  {creatingPoll ? 'Enviando enquete...' : 'Enviar enquete'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dados da Mensagem Modal */}
      <AnimatePresence>
        {infoMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 sm:items-center"
            onClick={() => setInfoMsgId(null)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="pb-safe w-full max-w-sm space-y-3 rounded-3xl border border-black/10 bg-white p-5 text-black shadow-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold">Dados da mensagem</h3>
                <button
                  type="button"
                  onClick={() => setInfoMsgId(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#2C2C2E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="rounded-2xl bg-[#F2F2F7] p-3 text-xs dark:bg-[#2C2C2E]">
                <p className="font-semibold">{infoMsg.senderName}</p>
                <p className="mt-1 line-clamp-3 text-[#636366] dark:text-[#98989F]">
                  <IosEmojiText text={getReplyPreviewText(infoMsg)} />
                </p>
              </div>
              <div className="divide-y divide-black/[0.06] rounded-2xl border border-black/[0.06] text-xs dark:divide-white/[0.06] dark:border-white/[0.06]">
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <span className="text-[#8E8E93]">Enviada</span>
                  <span className="font-mono-tabular font-medium">
                    {new Date(infoMsg.createdAt).toLocaleString('pt-BR')}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <span className="flex items-center gap-1.5 text-[#8E8E93]">
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span>Entregue</span>
                  </span>
                  <span className="font-mono-tabular font-medium">
                    {infoMsg.deliveredAt
                      ? new Date(infoMsg.deliveredAt).toLocaleString('pt-BR')
                      : infoMsg.deliveryStatus === 'delivered' || infoMsg.deliveryStatus === 'read'
                        ? 'Confirmada'
                        : 'Aguardando'}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <span className="flex items-center gap-1.5 text-[#8E8E93]">
                    <CheckCheck className="h-3.5 w-3.5 text-[#0A84FF]" />
                    <span>Lida</span>
                  </span>
                  <span className="font-mono-tabular font-medium">
                    {infoMsg.readAt
                      ? new Date(infoMsg.readAt).toLocaleString('pt-BR')
                      : infoMsg.deliveryStatus === 'read'
                        ? 'Confirmada'
                        : 'Não lida'}
                  </span>
                </div>
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <span className="text-[#8E8E93]">Criptografia</span>
                  <span className="flex items-center gap-1 font-medium">
                    <Lock className="h-3 w-3" />
                    <span>{infoMsg.type === 'e2ee' ? 'Ponta a ponta (E2EE)' : 'TLS / Sessão protegida'}</span>
                  </span>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reaction Details Modal (Who Reacted + Edit/Remove) */}
      <AnimatePresence>
        {reactionDetailsMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 sm:items-center"
            onClick={() => setReactionDetailsMsgId(null)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="pb-safe flex max-h-[75vh] w-full max-w-sm flex-col space-y-3 rounded-3xl border border-black/10 bg-white p-5 text-black shadow-2xl dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold">Reações</h3>
                <button
                  type="button"
                  onClick={() => setReactionDetailsMsgId(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#2C2C2E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setReactionFilterEmoji('all')}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                    reactionFilterEmoji === 'all'
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-[#F2F2F7] text-[#8E8E93] dark:bg-[#2C2C2E]'
                  }`}
                >
                  Todas ({reactionDetailsMsg.reactions.reduce((acc, r) => acc + r.count, 0)})
                </button>
                {reactionDetailsMsg.reactions.map((r) => (
                  <button
                    key={r.emoji}
                    type="button"
                    onClick={() => setReactionFilterEmoji(r.emoji)}
                    className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold ${
                      reactionFilterEmoji === r.emoji
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'bg-[#F2F2F7] text-black dark:bg-[#2C2C2E] dark:text-white'
                    }`}
                  >
                    <IosEmoji char={r.emoji} size={15} />
                    <span className="font-mono-tabular">{r.count}</span>
                  </button>
                ))}
              </div>

              <div className="flex-1 divide-y divide-black/[0.06] overflow-y-auto dark:divide-white/[0.08]">
                {reactionDetailsMsg.reactions
                  .filter((r) => reactionFilterEmoji === 'all' || r.emoji === reactionFilterEmoji)
                  .flatMap((r) =>
                    (r.reactors || []).map((reactor) => ({
                      emoji: r.emoji,
                      reactor,
                    }))
                  )
                  .map(({ emoji, reactor }) => (
                    <div key={`${emoji}-${reactor.userId}`} className="flex items-center justify-between gap-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (reactor.userId !== currentUser.id && onOpenUserProfile) {
                            setReactionDetailsMsgId(null);
                            onOpenUserProfile(reactor.userId);
                          }
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <Avatar src={reactor.avatarUrl} name={reactor.displayName} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {reactor.userId === currentUser.id ? `${reactor.displayName} (Você)` : reactor.displayName}
                          </p>
                          {reactor.inconId && (
                            <p className="font-mono-tabular text-[11px] text-[#8E8E93]">{reactor.inconId}</p>
                          )}
                        </div>
                      </button>
                      <IosEmoji char={emoji} size={22} />
                    </div>
                  ))}
              </div>

              <div className="border-t border-black/[0.08] pt-3 dark:border-white/[0.08]">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#8E8E93]">
                    {reactionDetailsMsg.reactions.some((r) => r.reactedByMe)
                      ? 'Alterar ou remover sua reação'
                      : 'Adicionar sua reação'}
                  </span>
                  {reactionDetailsMsg.reactions.some((r) => r.reactedByMe) && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveReaction(reactionDetailsMsg.id)}
                      className="text-[11px] font-semibold text-[#FF453A] hover:underline"
                    >
                      Remover minha reação
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1">
                  {REACTION_EMOJIS.map((em) => {
                    const isMineEmoji = reactionDetailsMsg.reactions.some((r) => r.reactedByMe && r.emoji === em);
                    return (
                      <button
                        key={em}
                        type="button"
                        onClick={() => void handleReact(reactionDetailsMsg.id, em)}
                        className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                          isMineEmoji
                            ? 'bg-black/15 ring-2 ring-black dark:bg-white/20 dark:ring-white'
                            : 'hover:bg-black/5 dark:hover:bg-[#2C2C2E]'
                        }`}
                      >
                        <IosEmoji char={em} size={22} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {cameraModalOpen && (
          <IOSCameraModal
            enableVideo={true}
            initialFacing="environment"
            title="Enviar mídia"
            onClose={() => setCameraModalOpen(false)}
            onCapture={(capturedFile) => {
              setCameraModalOpen(false);
              if (saveToGallery) {
                try {
                  const dlUrl = URL.createObjectURL(capturedFile);
                  const a = document.createElement('a');
                  a.href = dlUrl;
                  a.download = capturedFile.name || `inconchat-${Date.now()}.jpg`;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  window.setTimeout(() => URL.revokeObjectURL(dlUrl), 3000);
                } catch {
                  // ignore download errors
                }
              }
              void sendSelectedMediaFile(capturedFile);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
