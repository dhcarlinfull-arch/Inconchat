import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Camera,
  Check,
  CheckCheck,
  CheckCircle2,
  Lock,
  MessageCircle,
  MessageSquareDot,
  MoreHorizontal,
  MoreVertical,
  Palette,
  Pin,
  PinOff,
  Plus,
  Phone,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatConversationDate, parseContactPayload } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type { AppLanguage, ConversationSummary } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';

interface ChatsTabProps {
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  currentUserId: string;
  language: AppLanguage;
  typingByConv: Record<string, string>;
  missedCallsCount?: number;
  onSelectConversation: (id: string) => void;
  onOpenNewChat: () => void;
  onOpenCamera?: () => void;
  onOpenSearch?: () => void;
  onOpenCalls?: () => void;
  onConversationsUpdated: (conversations: ConversationSummary[]) => void;
  onOpenChatTheme?: (conversationId: string) => void;
  onOpenStarredMessages?: () => void;
}

type BatchAction =
  | 'archive'
  | 'unarchive'
  | 'mute'
  | 'unmute'
  | 'favorite'
  | 'unfavorite'
  | 'pin'
  | 'unpin'
  | 'read'
  | 'unread'
  | 'leave';

export function ChatsTab({
  conversations,
  activeConversationId,
  currentUserId,
  language,
  typingByConv,
  missedCallsCount = 0,
  onSelectConversation,
  onOpenNewChat,
  onOpenCamera,
  onOpenSearch,
  onOpenCalls,
  onConversationsUpdated,
  onOpenChatTheme,
  onOpenStarredMessages,
}: ChatsTabProps) {
  const [filter, setFilter] = useState<'all' | 'unread' | 'groups' | 'favorites' | 'archived'>('all');
  const [editMode, setEditMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);

  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [contextConvId, setContextConvId] = useState<string | null>(null);
  const [holdingConvId, setHoldingConvId] = useState<string | null>(null);

  const holdTimerRef = useRef<number | null>(null);
  const holdStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const labels = t(language);
  const archivedCount = conversations.filter((c) => c.isArchived).length;
  const totalUnreadCount = conversations.filter((c) => !c.isArchived && c.unreadCount > 0).length;

  const filtered = conversations.filter((c) => {
    if (filter === 'archived') return c.isArchived;
    if (c.isArchived) return false;
    if (filter === 'unread') return c.unreadCount > 0;
    if (filter === 'groups') return c.type === 'group';
    if (filter === 'favorites') return c.isFavorite;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  const contextConv = contextConvId ? conversations.find((c) => c.id === contextConvId) || null : null;

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    };
  }, []);

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartPosRef.current = null;
    setHoldingConvId(null);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const runActionOnIds = async (ids: string[], action: BatchAction, exitEdit = false) => {
    if (ids.length === 0) return;
    setBatchBusy(true);
    try {
      const res = await apiFetch<{ conversations: ConversationSummary[] }>('/api/conversations/batch', {
        method: 'POST',
        body: JSON.stringify({ conversationIds: ids, action }),
      });
      onConversationsUpdated(res.conversations);
      setContextConvId(null);
      if (exitEdit) {
        setSelectedIds([]);
        setEditMode(false);
      }
    } catch {
      // ignore
    } finally {
      setBatchBusy(false);
    }
  };

  const getPreviewText = (conv: ConversationSummary) => {
    const typingUser = typingByConv[conv.id];
    if (typingUser) return `${typingUser} está digitando...`;
    if (conv.draftText) return `Rascunho: ${conv.draftText}`;
    if (!conv.lastMessage) return 'Toque para iniciar a conversa';
    if (conv.lastMessage.isDeleted) return 'Mensagem apagada';
    if (conv.lastMessage.type === 'e2ee') return 'Mensagem protegida por E2EE';
    if (conv.lastMessage.type === 'poll') {
      try {
        const parsed = JSON.parse(conv.lastMessage.content) as { question?: string };
        return parsed.question ? `Enquete: ${parsed.question}` : 'Enquete';
      } catch {
        return 'Enquete';
      }
    }
    if (conv.lastMessage.type === 'image') return conv.lastMessage.content || 'Fotografia';
    if (conv.lastMessage.type === 'video') return conv.lastMessage.content || 'Vídeo';
    if (conv.lastMessage.type === 'audio') return 'Mensagem de voz';
    if (conv.lastMessage.type === 'file') return conv.lastMessage.mediaName || 'Documento';
    if (conv.lastMessage.type === 'gif') return 'GIF';
    if (conv.lastMessage.type === 'sticker') {
      return conv.lastMessage.mediaUrl ? 'Figurinha' : `Figurinha ${conv.lastMessage.content}`;
    }
    if (conv.lastMessage.type === 'contact') {
      const contact = parseContactPayload(conv.lastMessage.content);
      return contact ? `Contato: ${contact.displayName}` : 'Cartão de contato';
    }
    if (conv.lastMessage.type === 'location') {
      try {
        const parsed = JSON.parse(conv.lastMessage.content) as { label?: string };
        return parsed.label ? `Localização: ${parsed.label}` : 'Localização';
      } catch {
        return 'Localização';
      }
    }
    return conv.lastMessage.content;
  };

  return (
    <div className="relative flex h-full flex-col bg-white text-black dark:bg-black dark:text-white">
      {/* Frosted iOS Top Header */}
      <header className="pt-safe sticky top-0 z-20 border-b border-black/[0.07] bg-white/85 px-4 pb-3 pt-3.5 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-black/85">
        <div className="relative flex items-center justify-between">
          {editMode ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditMode(false);
                  setSelectedIds([]);
                }}
                className="min-h-[36px] px-1 text-sm font-semibold text-black dark:text-white"
              >
                {labels.done}
              </button>
              <span className="text-xs font-medium text-[#636366] dark:text-[#98989F]">
                {selectedIds.length} selecionada{selectedIds.length === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (selectedIds.length === sorted.length) setSelectedIds([]);
                  else setSelectedIds(sorted.map((c) => c.id));
                }}
                className="min-h-[36px] px-1 text-xs font-medium text-[#636366] hover:text-black dark:text-[#98989F] dark:hover:text-white"
              >
                {selectedIds.length === sorted.length ? 'Desmarcar' : 'Todas'}
              </button>
            </>
          ) : (
            <>
              {/* Left Circular "..." Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setHeaderMenuOpen((v) => !v)}
                  aria-label="Opções das conversas"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] text-black transition-colors hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
                >
                  <MoreHorizontal className="h-4.5 w-4.5" />
                </button>

                <AnimatePresence>
                  {headerMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-30" onClick={() => setHeaderMenuOpen(false)} />
                      <motion.div
                        initial={{ opacity: 0, scale: 0.94, y: -6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.94, y: -6 }}
                        transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute left-0 top-11 z-40 w-60 origin-top-left overflow-hidden rounded-2xl border border-black/10 bg-white shadow-xl dark:border-white/[0.12] dark:bg-[#1C1C1E]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            setEditMode(true);
                            setSelectedIds([]);
                          }}
                          className="flex min-h-[46px] w-full items-center justify-between px-4 text-left text-sm hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                        >
                          <span>Selecionar conversas</span>
                          <CheckCircle2 className="h-4 w-4 text-[#8E8E93]" />
                        </button>

                        {onOpenStarredMessages && (
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              onOpenStarredMessages();
                            }}
                            className="flex min-h-[46px] w-full items-center justify-between border-t border-black/[0.06] px-4 text-left text-sm hover:bg-black/[0.04] dark:border-white/[0.06] dark:hover:bg-white/[0.06]"
                          >
                            <span>Mensagens favoritas</span>
                            <Star className="h-4 w-4 text-[#8E8E93]" />
                          </button>
                        )}

                        {totalUnreadCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              const unreadIds = conversations
                                .filter((c) => !c.isArchived && c.unreadCount > 0)
                                .map((c) => c.id);
                              runActionOnIds(unreadIds, 'read');
                            }}
                            className="flex min-h-[46px] w-full items-center justify-between border-t border-black/[0.06] px-4 text-left text-sm hover:bg-black/[0.04] dark:border-white/[0.06] dark:hover:bg-white/[0.06]"
                          >
                            <span>Marcar todas como lidas</span>
                            <CheckCheck className="h-4 w-4 text-black dark:text-white" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setHeaderMenuOpen(false);
                            setFilter(filter === 'archived' ? 'all' : 'archived');
                          }}
                          className="flex min-h-[46px] w-full items-center justify-between border-t border-black/[0.06] px-4 text-left text-sm hover:bg-black/[0.04] dark:border-white/[0.06] dark:hover:bg-white/[0.06]"
                        >
                          <span>{filter === 'archived' ? 'Ver conversas ativas' : `${labels.archived} (${archivedCount})`}</span>
                          <Archive className="h-4 w-4 text-[#8E8E93]" />
                        </button>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>

              {/* Right Circular Actions: Search, Calls, Camera, New Chat (+) */}
              <div className="flex items-center gap-1.5">
                {onOpenSearch && (
                  <button
                    type="button"
                    onClick={onOpenSearch}
                    aria-label="Pesquisar conversas e pessoas"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] text-black transition-colors hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
                  >
                    <Search className="h-4 w-4" />
                  </button>
                )}
                {onOpenCalls && (
                  <button
                    type="button"
                    onClick={onOpenCalls}
                    aria-label="Abrir histórico de ligações"
                    className="relative flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] text-black transition-colors hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
                  >
                    <Phone className="h-4 w-4" />
                    {missedCallsCount > 0 && (
                      <span className="font-mono-tabular absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#FF453A] px-1 text-[10px] font-bold text-white">
                        {missedCallsCount > 9 ? '9+' : missedCallsCount}
                      </span>
                    )}
                  </button>
                )}
                {onOpenCamera && (
                  <button
                    type="button"
                    onClick={onOpenCamera}
                    aria-label="Abrir câmera para status"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] text-black transition-colors hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
                  >
                    <Camera className="h-4.5 w-4.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenNewChat}
                  aria-label="Nova conversa ou grupo"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white transition-transform active:scale-95 dark:bg-white dark:text-black"
                >
                  <Plus className="h-5 w-5" strokeWidth={2.25} />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Large iOS Title */}
        <h1 className="font-display mt-2.5 text-[26px] font-bold leading-tight tracking-tight">
          {labels.chatsTitle}
        </h1>

        {/* Smooth Animated Monochrome Filter Tabs */}
        <div className="mt-2.5 flex gap-1.5 overflow-x-auto no-scrollbar">
          {[
            { id: 'all', label: labels.filterAll },
            { id: 'unread', label: labels.filterUnread },
            { id: 'groups', label: labels.filterGroups },
            { id: 'favorites', label: labels.filterFavorites },
            { id: 'archived', label: archivedCount > 0 ? `${labels.archived} (${archivedCount})` : labels.archived },
          ].map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id as typeof filter);
                  setSelectedIds([]);
                }}
                className={`relative min-h-[34px] shrink-0 rounded-full px-3.5 text-xs font-medium transition-colors duration-150 active:scale-[0.97] ${
                  active
                    ? 'text-white dark:text-black'
                    : 'bg-[#F2F2F7] text-[#636366] hover:text-black dark:bg-[#1C1C1E] dark:text-[#98989F] dark:hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="inconchat-chats-filter-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-full bg-black dark:bg-white"
                  />
                )}
                <span className="relative z-10 whitespace-nowrap">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Edge-to-Edge Native iOS Contact List */}
      <div className="flex-1 overflow-y-auto overscroll-y-contain scroll-smooth pb-32 lg:pb-4">
        {filter === 'all' && archivedCount > 0 && !editMode && (
          <button
            type="button"
            onClick={() => setFilter('archived')}
            className="flex min-h-[50px] w-full items-center gap-3.5 px-4 text-left transition-colors duration-150 hover:bg-black/[0.03] active:bg-black/[0.05] dark:hover:bg-white/[0.03] dark:active:bg-white/[0.06]"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center">
              <Archive className="h-4.5 w-4.5 text-[#8E8E93]" />
            </span>
            <span className="flex min-h-[50px] flex-1 items-center justify-between border-b border-black/[0.07] pr-1 dark:border-white/[0.08]">
              <span className="text-[15px] font-semibold text-black dark:text-white">{labels.archived}</span>
              <span className="font-mono-tabular text-xs font-medium text-[#8E8E93]">{archivedCount}</span>
            </span>
          </button>
        )}

        {sorted.length === 0 ? (
          <motion.div
            key={`empty-${filter}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-col items-center justify-center px-8 py-20 text-center"
          >
            <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]">
              {filter === 'archived' ? (
                <Archive className="h-5 w-5 text-[#8E8E93]" />
              ) : (
                <MessageCircle className="h-5 w-5 text-[#8E8E93]" />
              )}
            </div>
            <p className="text-[15px] font-semibold text-black dark:text-white">
              {filter === 'archived'
                ? 'Nenhuma conversa arquivada'
                : filter === 'unread'
                  ? 'Nenhuma conversa não lida'
                  : filter === 'groups'
                    ? 'Nenhum grupo encontrado'
                    : filter === 'favorites'
                      ? 'Nenhuma conversa favorita'
                      : 'Nenhuma conversa ainda'}
            </p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#8E8E93]">
              {filter === 'archived'
                ? 'Quando você arquivar um contato, ele ficará guardado aqui sem aparecer na lista principal.'
                : 'Toque no botão + acima para iniciar um chat privado, buscar um INCONID ou criar um grupo.'}
            </p>
            {filter !== 'all' ? (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="mt-4 min-h-[42px] rounded-full bg-[#F2F2F7] px-5 text-xs font-semibold text-black transition-transform active:scale-95 dark:bg-[#1C1C1E] dark:text-white"
              >
                Voltar para Todas
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenNewChat}
                className="mt-4 min-h-[42px] rounded-full bg-black px-5 text-xs font-semibold text-white transition-transform active:scale-95 dark:bg-white dark:text-black"
              >
                Nova conversa
              </button>
            )}
          </motion.div>
        ) : (
          <div>
            {sorted.map((conv) => {
              const other = conv.type === 'direct' ? conv.participants.find((p) => p.user.id !== currentUserId)?.user : null;
              const isSelected = conv.id === activeConversationId;
              const isChecked = selectedIds.includes(conv.id);
              const typingUser = typingByConv[conv.id];
              const preview = getPreviewText(conv);

              return (
                <div
                  key={conv.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextConvId(conv.id);
                  }}
                  onPointerDown={(e) => {
                    if (editMode || e.button !== 0) return;
                    if ((e.target as HTMLElement).closest('[data-contact-menu-btn="true"]')) return;
                    holdStartPosRef.current = { x: e.clientX, y: e.clientY };
                    setHoldingConvId(conv.id);
                    holdTimerRef.current = window.setTimeout(() => {
                      suppressNextClickRef.current = true;
                      setHoldingConvId(null);
                      setContextConvId(conv.id);
                    }, 420);
                  }}
                  onPointerMove={(e) => {
                    if (!holdStartPosRef.current) return;
                    const dx = Math.abs(e.clientX - holdStartPosRef.current.x);
                    const dy = Math.abs(e.clientY - holdStartPosRef.current.y);
                    if (dx > 8 || dy > 8) clearHoldTimer();
                  }}
                  onPointerUp={clearHoldTimer}
                  onPointerCancel={clearHoldTimer}
                  className={`group relative flex min-h-[62px] w-full items-stretch pl-4 pr-1.5 transition-colors duration-150 select-none ${
                    holdingConvId === conv.id
                      ? 'bg-black/[0.06] dark:bg-[#1C1C1E]'
                      : isSelected && !editMode
                        ? 'bg-[#F2F2F7] dark:bg-[#141416]'
                        : isChecked
                          ? 'bg-[#F2F2F7] dark:bg-[#1C1C1E]'
                          : 'hover:bg-black/[0.025] dark:hover:bg-[#101010]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (suppressNextClickRef.current) {
                        suppressNextClickRef.current = false;
                        return;
                      }
                      if (editMode) toggleSelect(conv.id);
                      else onSelectConversation(conv.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.992]"
                  >
                    {editMode && (
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                          isChecked
                            ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                            : 'border-[#8E8E93]/60 bg-transparent'
                        }`}
                      >
                        {isChecked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                    )}

                    <Avatar
                      src={conv.avatarUrl}
                      name={conv.title}
                      size="md"
                      isOnline={other?.isOnline}
                    />

                    {/* Text block with native iOS inset hairline divider */}
                    <div className="flex min-h-[62px] min-w-0 flex-1 flex-col justify-center border-b border-black/[0.08] py-2 pr-1 dark:border-white/[0.08]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[15px] font-semibold tracking-[-0.01em]">{conv.title}</span>
                          {other?.statusEmoji && (
                            <span className="shrink-0 leading-none" title={other.statusText || undefined}>
                              <IosEmoji char={other.statusEmoji} size={14} />
                            </span>
                          )}
                          {conv.e2eeReady && <Lock className="h-3 w-3 shrink-0 text-[#8E8E93]" />}
                          {conv.isFavorite && (
                            <Star className="h-3 w-3 shrink-0 fill-black text-black dark:fill-white dark:text-white" />
                          )}
                        </div>
                        <span
                          className={`font-mono-tabular shrink-0 text-[12px] ${
                            conv.unreadCount > 0
                              ? 'font-semibold text-black dark:text-white'
                              : 'text-[#636366] dark:text-[#98989F]'
                          }`}
                        >
                          {formatConversationDate(conv.lastMessage?.createdAt || conv.updatedAt)}
                        </span>
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          className={`truncate text-[13px] leading-snug ${
                            typingUser
                              ? 'font-medium text-[#007AFF] dark:text-[#0A84FF]'
                              : conv.draftText
                                ? 'text-black/85 dark:text-white/85'
                                : 'text-[#636366] dark:text-[#98989F]'
                          }`}
                        >
                          <IosEmojiText text={preview} />
                        </p>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {conv.isMuted && <BellOff className="h-3.5 w-3.5 text-[#636366] dark:text-[#98989F]" />}
                          {conv.isPinned && <Pin className="h-3.5 w-3.5 rotate-45 text-[#636366] dark:text-[#98989F]" />}
                          {conv.unreadCount > 0 && (
                            <span className="font-mono-tabular flex h-5 min-w-[20px] items-center justify-center rounded-full bg-black px-1.5 text-[11px] font-semibold text-white dark:bg-white dark:text-black">
                              {conv.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>

                  {/* Contact 3-dots action bar on the right */}
                  {!editMode && (
                    <div className="flex items-center border-b border-black/[0.08] pr-1 dark:border-white/[0.08]">
                      <button
                        type="button"
                        data-contact-menu-btn="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          setContextConvId(conv.id);
                        }}
                        aria-label={`Mais ações para ${conv.title}`}
                        className="flex h-10 w-8 shrink-0 items-center justify-center rounded-full text-[#8E8E93] transition-colors hover:bg-black/[0.06] hover:text-black dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* SOLID OPAQUE Multi-select Batch Action Bar */}
      <AnimatePresence>
        {editMode && selectedIds.length > 0 && (
          <motion.div
            initial={{ y: 18, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 18, opacity: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="fixed bottom-[82px] left-0 right-0 z-30 flex items-center justify-between border-t border-black/10 bg-[#F2F2F7] px-2 py-2 dark:border-white/[0.12] dark:bg-[#1C1C1E] lg:static"
          >
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => runActionOnIds(selectedIds, 'pin', true)}
              className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium text-black transition-colors hover:bg-black/5 active:scale-95 dark:text-white dark:hover:bg-white/10"
            >
              <Pin className="h-4 w-4" />
              <span>Fixar</span>
            </button>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => runActionOnIds(selectedIds, filter === 'archived' ? 'unarchive' : 'archive', true)}
              className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium text-black transition-colors hover:bg-black/5 active:scale-95 dark:text-white dark:hover:bg-white/10"
            >
              {filter === 'archived' ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
              <span>{filter === 'archived' ? labels.unarchive : labels.archive}</span>
            </button>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => runActionOnIds(selectedIds, 'mute', true)}
              className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium text-black transition-colors hover:bg-black/5 active:scale-95 dark:text-white dark:hover:bg-white/10"
            >
              <BellOff className="h-4 w-4" />
              <span>Silenciar</span>
            </button>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => runActionOnIds(selectedIds, 'read', true)}
              className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium text-black transition-colors hover:bg-black/5 active:scale-95 dark:text-white dark:hover:bg-white/10"
            >
              <CheckCheck className="h-4 w-4" />
              <span>Lidas</span>
            </button>
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => runActionOnIds(selectedIds, 'leave', true)}
              className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium text-[#FF453A] transition-colors hover:bg-[#FF453A]/10 active:scale-95"
            >
              <Trash2 className="h-4 w-4" />
              <span>Remover</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SOLID OPAQUE iOS Context Menu (Long-press or 3-dots) */}
      <AnimatePresence>
        {contextConv && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
            onClick={() => setContextConvId(null)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className="w-full max-w-sm space-y-2 pb-safe"
              onClick={(e) => e.stopPropagation()}
            >
            {/* Preview Card */}
            <div className="flex items-center gap-3 rounded-2xl border border-black/10 bg-white p-3.5 shadow-2xl dark:border-white/[0.1] dark:bg-[#1C1C1E]">
              <Avatar src={contextConv.avatarUrl} name={contextConv.title} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-black dark:text-white">{contextConv.title}</p>
                <p className="truncate text-xs text-[#8E8E93]">
                  <IosEmojiText text={getPreviewText(contextConv)} />
                </p>
                {(contextConv.isPinned || contextConv.isFavorite || contextConv.isMuted || contextConv.isArchived) && (
                  <p className="mt-1 text-[11px] font-medium text-black dark:text-white">
                    {[
                      contextConv.isPinned && 'Fixada',
                      contextConv.isFavorite && 'Favorita',
                      contextConv.isMuted && 'Silenciada',
                      contextConv.isArchived && 'Arquivada',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>
            </div>

            {/* Action Group */}
            <div className="divide-y divide-black/[0.08] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl dark:divide-white/[0.08] dark:border-white/[0.1] dark:bg-[#1C1C1E]">
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => runActionOnIds([contextConv.id], contextConv.isPinned ? 'unpin' : 'pin')}
                className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>{contextConv.isPinned ? 'Desafixar conversa' : 'Fixar conversa'}</span>
                {contextConv.isPinned ? <PinOff className="h-4 w-4 text-[#8E8E93]" /> : <Pin className="h-4 w-4 text-black dark:text-white" />}
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={() => runActionOnIds([contextConv.id], contextConv.isArchived ? 'unarchive' : 'archive')}
                className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>{contextConv.isArchived ? labels.unarchive : labels.archive}</span>
                {contextConv.isArchived ? (
                  <ArchiveRestore className="h-4 w-4 text-black dark:text-white" />
                ) : (
                  <Archive className="h-4 w-4 text-[#8E8E93]" />
                )}
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={() => runActionOnIds([contextConv.id], contextConv.isMuted ? 'unmute' : 'mute')}
                className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>{contextConv.isMuted ? 'Ativar notificações' : 'Silenciar notificações'}</span>
                {contextConv.isMuted ? <Bell className="h-4 w-4 text-black dark:text-white" /> : <BellOff className="h-4 w-4 text-[#8E8E93]" />}
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={() => runActionOnIds([contextConv.id], contextConv.isFavorite ? 'unfavorite' : 'favorite')}
                className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>{contextConv.isFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}</span>
                <Star
                  className={`h-4 w-4 ${
                    contextConv.isFavorite ? 'fill-black text-black dark:fill-white dark:text-white' : 'text-[#8E8E93]'
                  }`}
                />
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={() => runActionOnIds([contextConv.id], contextConv.unreadCount > 0 ? 'read' : 'unread')}
                className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>{contextConv.unreadCount > 0 ? 'Marcar como lida' : 'Marcar como não lida'}</span>
                {contextConv.unreadCount > 0 ? (
                  <CheckCheck className="h-4 w-4 text-black dark:text-white" />
                ) : (
                  <MessageSquareDot className="h-4 w-4 text-[#8E8E93]" />
                )}
              </button>

              {onOpenChatTheme && (
                <button
                  type="button"
                  onClick={() => {
                    const id = contextConv.id;
                    setContextConvId(null);
                    onOpenChatTheme(id);
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
                >
                  <span>Tema e papel de parede</span>
                  <Palette className="h-4 w-4 text-[#8E8E93]" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const id = contextConv.id;
                  setContextConvId(null);
                  setEditMode(true);
                  setSelectedIds([id]);
                }}
                className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-black hover:bg-black/[0.04] dark:text-white dark:hover:bg-white/[0.05]"
              >
                <span>Selecionar várias</span>
                <CheckCircle2 className="h-4 w-4 text-[#8E8E93]" />
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={() => runActionOnIds([contextConv.id], 'leave')}
                className="flex min-h-[48px] w-full items-center justify-between px-4 text-left text-sm font-medium text-[#FF453A] hover:bg-[#FF453A]/10"
              >
                <span>Remover conversa</span>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setContextConvId(null)}
              className="min-h-[48px] w-full rounded-2xl border border-black/10 bg-white text-sm font-semibold text-black shadow-xl dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
            >
              Cancelar
            </button>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </div>
  );
}
