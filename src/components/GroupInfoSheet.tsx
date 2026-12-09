import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Archive,
  Ban,
  BellOff,
  Camera,
  Check,
  Clock,
  Copy,
  Crown,
  Eraser,
  Flag,
  History,
  Image as ImageIcon,
  Lock,
  LogOut,
  Palette,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Star,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { computeKeyFingerprint } from '../lib/e2ee.ts';
import { formatConversationDate, formatTime } from '../lib/format.ts';
import { useAuthorizedMediaUrl } from '../lib/media.ts';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';
import type {
  ContactItem,
  ConversationSummary,
  GroupAuditLogItem,
  GroupBanItem,
  GroupJoinRequestItem,
  GroupPermissions,
  UserProfile,
} from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { ProfilePhotoEditorModal } from './ProfilePhotoEditorModal.tsx';

interface GroupInfoSheetProps {
  conversation: ConversationSummary;
  currentUserId: string;
  contacts: ContactItem[];
  onClose: () => void;
  onUpdated: () => void;
  onLeftOrBlocked: () => void;
  onOpenThemeEditor: (conversationId: string) => void;
  onOpenMediaGallery?: () => void;
  onOpenUserProfile?: (userId: string) => void;
  onOpenSearch?: () => void;
  onOpenPrivacySettings?: () => void;
  onClearChat?: () => void;
}

const DEFAULT_PERMS: GroupPermissions = {
  sendMessages: 'all',
  sendMedia: 'all',
  editInfo: 'admins',
  addMembers: 'admins',
  requireJoinApproval: false,
};

export function GroupInfoSheet({
  conversation,
  currentUserId,
  contacts,
  onClose,
  onUpdated,
  onLeftOrBlocked,
  onOpenThemeEditor,
  onOpenMediaGallery,
  onOpenUserProfile,
  onOpenSearch,
  onOpenPrivacySettings,
  onClearChat,
}: GroupInfoSheetProps) {
  const [title, setTitle] = useState(conversation.title);
  const [description, setDescription] = useState(conversation.description);
  const [auditLogs, setAuditLogs] = useState<GroupAuditLogItem[]>([]);
  const [joinRequests, setJoinRequests] = useState<GroupJoinRequestItem[]>([]);
  const [bans, setBans] = useState<GroupBanItem[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [showBans, setShowBans] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [confirmClearChat, setConfirmClearChat] = useState(false);
  const [confirmDeleteChat, setConfirmDeleteChat] = useState(false);
  const [confirmBanUserId, setConfirmBanUserId] = useState<string | null>(null);
  const [banReason, setBanReason] = useState('');
  const [confirmTransferUserId, setConfirmTransferUserId] = useState<string | null>(null);
  const [inviteExpiryHours, setInviteExpiryHours] = useState<string>('');
  const [peerBlocked, setPeerBlocked] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Spam ou comportamento abusivo');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');
  const [addMemberModalOpen, setAddMemberModalOpen] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [searchedUsers, setSearchedUsers] = useState<UserProfile[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [selectedAddIds, setSelectedAddIds] = useState<string[]>([]);
  const [addingMembers, setAddingMembers] = useState(false);
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const [groupPhotoEditorOpen, setGroupPhotoEditorOpen] = useState(false);
  const { resolvedUrl: resolvedGroupAvatar } = useAuthorizedMediaUrl(conversation.avatarUrl);

  const myPart = conversation.participants.find((p) => p.user.id === currentUserId);
  const otherPart = conversation.participants.find((p) => p.user.id !== currentUserId);
  const isAdminOrOwner = myPart?.role === 'owner' || myPart?.role === 'admin';
  const isOwner = myPart?.role === 'owner';
  const perms: GroupPermissions = conversation.permissions || DEFAULT_PERMS;
  const canEditGroupInfo = isAdminOrOwner || perms.editInfo === 'all';
  const canAddMembers = isAdminOrOwner || perms.addMembers === 'all';
  const currentPrivacy: 'public' | 'private' | 'closed' =
    conversation.privacy || (perms.requireJoinApproval ? 'private' : 'public');

  useEffect(() => {
    setTitle(conversation.title);
    setDescription(conversation.description);
  }, [conversation.title, conversation.description]);

  const loadJoinRequests = useCallback(() => {
    if (conversation.type !== 'group' || !isAdminOrOwner) return;
    apiFetch<{ requests: GroupJoinRequestItem[] }>(`/api/conversations/${conversation.id}/join-requests`)
      .then((res) => setJoinRequests(res.requests || []))
      .catch(() => {});
  }, [conversation.id, conversation.type, isAdminOrOwner]);

  const loadBans = useCallback(() => {
    if (conversation.type !== 'group' || !isAdminOrOwner) return;
    apiFetch<{ bans: GroupBanItem[] }>(`/api/conversations/${conversation.id}/bans`)
      .then((res) => setBans(res.bans || []))
      .catch(() => {});
  }, [conversation.id, conversation.type, isAdminOrOwner]);

  const loadAuditLogs = useCallback(() => {
    apiFetch<{ auditLogs: GroupAuditLogItem[] }>(`/api/conversations/${conversation.id}`)
      .then((res) => setAuditLogs(res.auditLogs || []))
      .catch(() => {});
  }, [conversation.id]);

  useEffect(() => {
    loadAuditLogs();
    loadJoinRequests();
    loadBans();
  }, [conversation.id, conversation.participants.length, loadAuditLogs, loadJoinRequests, loadBans]);

  useEffect(() => {
    if (!addMemberModalOpen) return;
    const q = addQuery.trim();
    if (q.length < 2) {
      setSearchedUsers([]);
      setSearchingUsers(false);
      return;
    }
    let cancelled = false;
    setSearchingUsers(true);
    const timer = window.setTimeout(() => {
      apiFetch<{ users: UserProfile[] }>(`/api/users/search?q=${encodeURIComponent(q)}`)
        .then((res) => {
          if (!cancelled) setSearchedUsers(res.users || []);
        })
        .catch(() => {
          if (!cancelled) setSearchedUsers([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingUsers(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [addMemberModalOpen, addQuery]);

  useEffect(() => {
    if (conversation.type === 'direct' && otherPart) {
      if (otherPart.e2eePublicKey) {
        computeKeyFingerprint(otherPart.e2eePublicKey).then(setFingerprint).catch(() => {});
      }
      apiFetch<{ isBlocked: boolean }>(`/api/users/${otherPart.user.id}/profile`)
        .then((res) => setPeerBlocked(Boolean(res.isBlocked)))
        .catch(() => {});
    }
  }, [conversation.type, otherPart?.user.id, otherPart?.e2eePublicKey]);

  const flashNotice = (msg: string) => {
    setActionNotice(msg);
    window.setTimeout(() => setActionNotice(null), 2600);
  };

  const patchConv = async (body: Record<string, unknown>, noticeMsg?: string) => {
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/api/conversations/${conversation.id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      if (noticeMsg) flashNotice(noticeMsg);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar.');
    } finally {
      setSaving(false);
    }
  };

  const handleMuteDuration = async (hours: number | null | 'unmute') => {
    if (hours === 'unmute') {
      await patchConv({ isMuted: false, mutedUntil: null }, 'Notificações reativadas.');
      return;
    }
    const mutedUntil =
      hours === null ? null : new Date(Date.now() + hours * 3600_000).toISOString();
    await patchConv(
      { isMuted: true, mutedUntil },
      hours === null ? 'Conversa silenciada para sempre.' : `Silenciada por ${hours === 8 ? '8 horas' : '7 dias'}.`
    );
  };

  const handleAddMember = async (userId: string) => {
    setError(null);
    setAddingMembers(true);
    try {
      await apiFetch(`/api/conversations/${conversation.id}/participants`, {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      flashNotice('Participante adicionado ao grupo.');
      loadAuditLogs();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao adicionar membro.');
    } finally {
      setAddingMembers(false);
    }
  };

  const handleConfirmAddMembers = async () => {
    setError(null);
    setAddingMembers(true);
    try {
      if (selectedAddIds.length > 0) {
        const res = await apiFetch<{
          addedCount?: number;
          skipped?: Array<{ token: string; reason: string }>;
        }>(`/api/conversations/${conversation.id}/participants`, {
          method: 'POST',
          body: JSON.stringify({ userIds: selectedAddIds }),
        });
        const count = res.addedCount || 0;
        const skippedMsg =
          res.skipped && res.skipped.length > 0 ? ` (${res.skipped[0].reason})` : '';
        flashNotice(
          count === 1
            ? `1 participante adicionado ao grupo.${skippedMsg}`
            : `${count} participantes adicionados ao grupo.${skippedMsg}`
        );
      } else if (addQuery.trim().length >= 2) {
        await apiFetch(`/api/conversations/${conversation.id}/participants`, {
          method: 'POST',
          body: JSON.stringify({ identifier: addQuery.trim() }),
        });
        flashNotice('Participante adicionado ao grupo.');
      } else {
        setAddingMembers(false);
        return;
      }
      setSelectedAddIds([]);
      setAddQuery('');
      setAddMemberModalOpen(false);
      loadAuditLogs();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao adicionar participantes.');
    } finally {
      setAddingMembers(false);
    }
  };

  const handleRoleToggle = async (userId: string, currentRole: string) => {
    setError(null);
    try {
      const nextRole = currentRole === 'admin' ? 'member' : 'admin';
      await apiFetch(`/api/conversations/${conversation.id}/participants/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      flashNotice(nextRole === 'admin' ? 'Membro promovido a administrador.' : 'Permissão de administrador removida.');
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao alterar permissão.');
    }
  };

  const handleRemoveMember = async (userId: string) => {
    setError(null);
    try {
      await apiFetch(`/api/conversations/${conversation.id}/participants/${userId}`, {
        method: 'DELETE',
      });
      if (userId === currentUserId) {
        onLeftOrBlocked();
        onClose();
      } else {
        onUpdated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover participante.');
    }
  };

  const handleBanMember = async (userId: string) => {
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/api/conversations/${conversation.id}/bans`, {
        method: 'POST',
        body: JSON.stringify({ userId, reason: banReason.trim() }),
      });
      setConfirmBanUserId(null);
      setBanReason('');
      flashNotice('Participante banido do grupo.');
      loadBans();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao banir participante.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnbanMember = async (userId: string) => {
    setError(null);
    try {
      await apiFetch(`/api/conversations/${conversation.id}/bans/${userId}`, {
        method: 'DELETE',
      });
      flashNotice('Banimento revogado.');
      loadBans();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao revogar banimento.');
    }
  };

  const handleTransferOwnership = async (userId: string) => {
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/api/conversations/${conversation.id}/transfer-owner`, {
        method: 'POST',
        body: JSON.stringify({ targetUserId: userId }),
      });
      setConfirmTransferUserId(null);
      flashNotice('Propriedade do grupo transferida.');
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao transferir propriedade.');
    } finally {
      setSaving(false);
    }
  };

  const handleRespondJoinRequest = async (reqId: string, action: 'approve' | 'reject') => {
    setError(null);
    try {
      await apiFetch(`/api/conversations/${conversation.id}/join-requests/${reqId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      loadJoinRequests();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao responder solicitação.');
    }
  };

  const handleDeleteConversation = async () => {
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/api/conversations/${conversation.id}`, { method: 'DELETE' });
      onLeftOrBlocked();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir conversa.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearLocalHistory = async () => {
    setError(null);
    setSaving(true);
    try {
      await apiFetch(`/api/conversations/${conversation.id}/clear`, { method: 'POST' });
      setConfirmClearChat(false);
      flashNotice('Histórico local limpo para você.');
      onClearChat?.();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao limpar histórico.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBlockPeer = async () => {
    if (!otherPart) return;
    setError(null);
    try {
      if (peerBlocked) {
        await apiFetch(`/api/blocks/${otherPart.user.id}`, { method: 'DELETE' });
        setPeerBlocked(false);
        flashNotice('Usuário desbloqueado.');
        onUpdated();
      } else {
        await apiFetch('/api/blocks', {
          method: 'POST',
          body: JSON.stringify({ targetUserId: otherPart.user.id }),
        });
        setPeerBlocked(true);
        onLeftOrBlocked();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível atualizar bloqueio.');
    }
  };

  const handleSubmitReport = async () => {
    if (!otherPart) return;
    setError(null);
    setReportSubmitting(true);
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: otherPart.user.id,
          conversationId: conversation.id,
          reason: reportReason,
          details: reportDetails.trim(),
        }),
      });
      setReportOpen(false);
      setReportDetails('');
      flashNotice('Denúncia registrada com segurança.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar a denúncia.');
    } finally {
      setReportSubmitting(false);
    }
  };

  const addableContacts = contacts.filter(
    (c) => !conversation.participants.some((p) => p.user.id === c.user.id)
  );

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 36, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 24, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
        className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-3xl border border-black/10 bg-[#F2F2F7] p-5 pb-safe text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">
            {conversation.type === 'group' ? 'Dados do Grupo' : 'Dados da Conversa'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/5 dark:bg-[#1C1C1E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto pr-1">
          {/* Header Identity */}
          <div className="flex flex-col items-center text-center">
            <div className="relative">
              {conversation.type === 'group' && canEditGroupInfo ? (
                <button
                  type="button"
                  onClick={() => setGroupPhotoEditorOpen(true)}
                  aria-label="Editar foto do grupo"
                  className="block rounded-full transition-transform active:scale-95"
                >
                  <Avatar src={conversation.avatarUrl} name={conversation.title} size="xl" />
                </button>
              ) : conversation.avatarUrl ? (
                <button
                  type="button"
                  onClick={() => setAvatarLightboxOpen(true)}
                  aria-label="Ampliar foto"
                  className="block rounded-full transition-transform active:scale-95"
                >
                  <Avatar src={conversation.avatarUrl} name={conversation.title} size="xl" />
                </button>
              ) : (
                <Avatar src={conversation.avatarUrl} name={conversation.title} size="xl" />
              )}
              {conversation.type === 'group' && canEditGroupInfo && (
                <button
                  type="button"
                  onClick={() => setGroupPhotoEditorOpen(true)}
                  aria-label="Alterar foto do grupo"
                  className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#F2F2F7] bg-black text-white dark:border-[#101010] dark:bg-white dark:text-black"
                >
                  <Camera className="h-4 w-4" />
                </button>
              )}
            </div>
            <h3 className="mt-3 font-display text-xl font-bold">{conversation.title}</h3>
            <p className="font-mono-tabular mt-0.5 text-xs text-[#8E8E93]">
              {conversation.type === 'group'
                ? `${conversation.participants.length} participantes · ${
                    currentPrivacy === 'closed' ? 'Fechado' : currentPrivacy === 'private' ? 'Privado' : 'Público'
                  }`
                : otherPart?.user.username
                  ? `@${otherPart.user.username} · ${otherPart.user.inconId}`
                  : otherPart?.user.inconId}
            </p>
            {conversation.type === 'group' && conversation.createdAt && (
              <p className="mt-0.5 text-[11px] text-[#8E8E93]">
                Criado em {formatConversationDate(conversation.createdAt)}
              </p>
            )}
            {conversation.type === 'direct' && (otherPart?.user.statusEmoji || otherPart?.user.statusText) && (
              <p className="mt-1.5 flex items-center justify-center gap-1.5 text-xs font-medium text-black dark:text-white">
                {otherPart.user.statusEmoji && <IosEmoji char={otherPart.user.statusEmoji} size={15} />}
                {otherPart.user.statusText && <IosEmojiText text={otherPart.user.statusText} />}
              </p>
            )}
            {conversation.type === 'direct' && otherPart?.user.bio && (
              <p className="mt-1.5 max-w-xs text-xs text-[#8E8E93]">{otherPart.user.bio}</p>
            )}
            {conversation.type === 'group' && conversation.description && (
              <p className="mt-1.5 max-w-xs text-xs text-[#8E8E93]">{conversation.description}</p>
            )}
            {conversation.type === 'direct' && otherPart && onOpenUserProfile && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenUserProfile(otherPart.user.id);
                }}
                className="mt-2 text-xs font-semibold text-black hover:underline dark:text-white"
              >
                Abrir perfil completo
              </button>
            )}
          </div>

          {error && <p className="rounded-xl bg-[#FF453A]/15 px-3 py-2 text-xs text-[#FF6961]">{error}</p>}
          {actionNotice && (
            <p className="rounded-xl bg-black/5 px-3 py-2 text-center text-xs font-semibold text-[#16A34A] dark:bg-white/10 dark:text-[#30D158]">
              {actionNotice}
            </p>
          )}


          {/* Quick Preference Toggles */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => patchConv({ isFavorite: !conversation.isFavorite })}
              className={`flex min-h-[48px] flex-col items-center justify-center rounded-2xl border px-2 py-2 text-xs font-medium transition-colors ${
                conversation.isFavorite
                  ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                  : 'border-black/5 bg-white text-black dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:text-white'
              }`}
            >
              <Star className={`mb-1 h-4 w-4 ${conversation.isFavorite ? 'fill-current' : ''}`} />
              <span>Favorita</span>
            </button>
            <button
              type="button"
              onClick={() => patchConv({ isMuted: !conversation.isMuted, mutedUntil: null })}
              className={`flex min-h-[48px] flex-col items-center justify-center rounded-2xl border px-2 py-2 text-xs font-medium transition-colors ${
                conversation.isMuted
                  ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                  : 'border-black/5 bg-white text-black dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:text-white'
              }`}
            >
              <BellOff className="mb-1 h-4 w-4" />
              <span>{conversation.isMuted ? 'Silenciada' : 'Silenciar'}</span>
            </button>
            <button
              type="button"
              onClick={() => patchConv({ isArchived: !conversation.isArchived })}
              className={`flex min-h-[48px] flex-col items-center justify-center rounded-2xl border px-2 py-2 text-xs font-medium transition-colors ${
                conversation.isArchived
                  ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                  : 'border-black/5 bg-white text-black dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:text-white'
              }`}
            >
              <Archive className="mb-1 h-4 w-4" />
              <span>{conversation.isArchived ? 'Arquivada' : 'Arquivar'}</span>
            </button>
          </div>

          {/* Timed Mute Selector */}
          <div className="rounded-2xl border border-black/5 bg-white p-3.5 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#8E8E93]">Silenciamento temporizado</span>
              {conversation.isMuted && conversation.mutedUntil && (
                <span className="font-mono-tabular text-[11px] text-[#8E8E93]">
                  Até {new Date(conversation.mutedUntil).toLocaleString('pt-BR')}
                </span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleMuteDuration(8)}
                className="min-h-[34px] rounded-xl bg-[#F2F2F7] px-2 text-[11px] font-medium hover:bg-black/10 dark:bg-[#2C2C2E] dark:hover:bg-white/10"
              >
                8 horas
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleMuteDuration(168)}
                className="min-h-[34px] rounded-xl bg-[#F2F2F7] px-2 text-[11px] font-medium hover:bg-black/10 dark:bg-[#2C2C2E] dark:hover:bg-white/10"
              >
                1 semana
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleMuteDuration(null)}
                className="min-h-[34px] rounded-xl bg-[#F2F2F7] px-2 text-[11px] font-medium hover:bg-black/10 dark:bg-[#2C2C2E] dark:hover:bg-white/10"
              >
                Sempre
              </button>
              <button
                type="button"
                disabled={saving || !conversation.isMuted}
                onClick={() => void handleMuteDuration('unmute')}
                className="min-h-[34px] rounded-xl bg-black px-2 text-[11px] font-semibold text-white disabled:opacity-35 dark:bg-white dark:text-black"
              >
                Ativar
              </button>
            </div>
          </div>

          {onOpenSearch && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSearch();
              }}
              className="flex min-h-[50px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 py-3 text-left dark:border-white/[0.06] dark:bg-[#1C1C1E]"
            >
              <div className="flex items-center gap-2.5">
                <Search className="h-4 w-4 text-black dark:text-white" />
                <div>
                  <p className="text-sm font-medium">Pesquisar mensagens</p>
                  <p className="text-[11px] text-[#8E8E93]">Buscar palavras ou arquivos nesta conversa</p>
                </div>
              </div>
              <span className="text-xs font-semibold text-black dark:text-white">Buscar</span>
            </button>
          )}

          {onOpenMediaGallery && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenMediaGallery();
              }}
              className="flex min-h-[50px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 py-3 text-left dark:border-white/[0.06] dark:bg-[#1C1C1E]"
            >
              <div className="flex items-center gap-2.5">
                <ImageIcon className="h-4 w-4 text-black dark:text-white" />
                <div>
                  <p className="text-sm font-medium">Mídias, áudios, arquivos e links</p>
                  <p className="text-[11px] text-[#8E8E93]">Central completa com busca, download e compartilhamento</p>
                </div>
              </div>
              <span className="text-xs font-semibold text-black dark:text-white">Ver</span>
            </button>
          )}

          {/* Per-Chat Wallpaper & Bubble Theme */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenThemeEditor(conversation.id);
            }}
            className="flex min-h-[50px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 py-3 text-left dark:border-white/[0.06] dark:bg-[#1C1C1E]"
          >
            <div className="flex items-center gap-2.5">
              <Palette className="h-4 w-4 text-black dark:text-white" />
              <div>
                <p className="text-sm font-medium">Tema e papel de parede</p>
                <p className="text-[11px] text-[#8E8E93]">Personalizar apenas esta conversa</p>
              </div>
            </div>
            <span className="text-xs font-semibold text-black dark:text-white">Alterar</span>
          </button>

          {onOpenPrivacySettings && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPrivacySettings();
              }}
              className="flex min-h-[50px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 py-3 text-left dark:border-white/[0.06] dark:bg-[#1C1C1E]"
            >
              <div className="flex items-center gap-2.5">
                <Lock className="h-4 w-4 text-black dark:text-white" />
                <div>
                  <p className="text-sm font-medium">Privacidade da conta</p>
                  <p className="text-[11px] text-[#8E8E93]">Recibo de leitura, visto por último e bloqueios</p>
                </div>
              </div>
              <span className="text-xs font-semibold text-black dark:text-white">Abrir</span>
            </button>
          )}

          {/* Disappearing Messages */}
          <div className="flex items-center justify-between rounded-2xl border border-black/5 bg-white px-4 py-3 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            <div className="flex items-center gap-2.5">
              <Clock className="h-4 w-4 text-black dark:text-white" />
              <span className="text-sm font-medium">Mensagens temporárias</span>
            </div>
            <select
              value={conversation.disappearingSeconds ?? ''}
              onChange={(e) =>
                patchConv({ disappearingSeconds: e.target.value ? Number(e.target.value) : null })
              }
              className="bg-transparent text-xs font-semibold text-black focus:outline-none dark:text-white"
            >
              <option value="" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Desativado</option>
              <option value="3600" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">1 hora</option>
              <option value="86400" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">24 horas</option>
              <option value="604800" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">7 dias</option>
            </select>
          </div>

          {/* E2EE Verification Fingerprint (Direct Chats) */}
          {conversation.type === 'direct' && (
            <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Shield className={`h-4 w-4 ${conversation.e2eeReady ? 'text-black dark:text-white' : 'text-[#8E8E93]'}`} />
                <span>
                  {conversation.e2eeReady
                    ? 'Criptografia ponta a ponta ativa (ECDH P-256)'
                    : 'Transporte TLS protegido (aguardando chave pública do contato)'}
                </span>
              </div>
              {fingerprint && (
                <p className="font-mono-tabular mt-2 text-[11px] text-[#8E8E93]">
                  Impressão digital da chave: {fingerprint}
                </p>
              )}
            </div>
          )}

          {/* Clear Chat History (Local) */}
          {confirmClearChat ? (
            <div className="space-y-2 rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/10 p-3">
              <p className="text-center text-xs font-medium text-[#FF6961]">
                Limpar todo o histórico desta conversa apenas para você?
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClearChat(false)}
                  className="min-h-[38px] rounded-xl bg-white text-xs font-semibold text-black dark:bg-[#1C1C1E] dark:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleClearLocalHistory()}
                  className="min-h-[38px] rounded-xl bg-[#FF453A] text-xs font-semibold text-white"
                >
                  Limpar agora
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClearChat(true)}
              className="flex min-h-[46px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-left text-sm font-medium dark:border-white/[0.06] dark:bg-[#1C1C1E]"
            >
              <span className="flex items-center gap-2.5">
                <Eraser className="h-4 w-4 text-[#8E8E93]" />
                <span>Limpar histórico local</span>
              </span>
              <span className="text-xs text-[#8E8E93]">Só para mim</span>
            </button>
          )}

          {/* Group Editing, Privacy, Permissions, Join Requests, Invite Link, Bans */}
          {conversation.type === 'group' && (
            <>
              {canEditGroupInfo && (
                <div className="space-y-2.5 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Nome do grupo"
                    className="w-full rounded-xl bg-black/5 px-3 py-2 text-sm text-black focus:outline-none dark:bg-[#101010] dark:text-white"
                  />
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={2}
                    placeholder="Descrição do grupo"
                    className="w-full resize-none rounded-xl bg-black/5 px-3 py-2 text-xs text-black focus:outline-none dark:bg-[#101010] dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={saving || !title.trim()}
                    onClick={() =>
                      void patchConv(
                        { title: title.trim(), description: description.trim() },
                        'Dados do grupo salvos com sucesso!'
                      )
                    }
                    className="min-h-[40px] w-full rounded-xl bg-black text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
                  >
                    {saving ? 'Salvando dados...' : 'Salvar dados do grupo'}
                  </button>
                </div>
              )}

              {/* Granular Group Permissions & Privacy Mode (Admin/Owner) */}
              {isAdminOrOwner && (
                <div className="divide-y divide-black/5 rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                  <div className="flex items-center gap-2 px-4 py-3">
                    <Lock className="h-4 w-4 text-[#8E8E93]" />
                    <span className="text-xs font-semibold text-[#8E8E93]">Privacidade e permissões</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <div>
                      <p className="text-xs font-medium">Privacidade do grupo</p>
                      <p className="text-[11px] text-[#8E8E93]">Controla quem entra pelo link de convite</p>
                    </div>
                    <select
                      value={currentPrivacy}
                      onChange={(e) =>
                        patchConv({ privacy: e.target.value as 'public' | 'private' | 'closed' }, 'Privacidade atualizada.')
                      }
                      className="bg-transparent text-xs font-semibold text-black focus:outline-none dark:text-white"
                    >
                      <option value="public" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Público</option>
                      <option value="private" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Privado (aprovar)</option>
                      <option value="closed" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Fechado</option>
                    </select>
                  </div>
                  {(
                    [
                      { key: 'sendMessages', label: 'Enviar mensagens' },
                      { key: 'sendMedia', label: 'Enviar mídias e áudios' },
                      { key: 'editInfo', label: 'Editar dados do grupo' },
                      { key: 'addMembers', label: 'Adicionar participantes' },
                    ] as const
                  ).map((item) => (
                    <div key={item.key} className="flex items-center justify-between px-4 py-3">
                      <span className="text-xs font-medium">{item.label}</span>
                      <select
                        value={perms[item.key]}
                        onChange={(e) =>
                          patchConv({
                            permissions: { ...perms, [item.key]: e.target.value as 'all' | 'admins' },
                          })
                        }
                        className="bg-transparent text-xs font-semibold text-black focus:outline-none dark:text-white"
                      >
                        <option value="all" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Todos</option>
                        <option value="admins" className="bg-white text-black dark:bg-[#1C1C1E] dark:text-white">Apenas admins</option>
                      </select>
                    </div>
                  ))}
                  <div className="flex items-center justify-between px-4 py-3">
                    <div>
                      <p className="text-xs font-medium">Aprovar novos membros</p>
                      <p className="text-[11px] text-[#8E8E93]">Convites exigem aprovação de admin</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={perms.requireJoinApproval}
                      onClick={() =>
                        patchConv({
                          permissions: { ...perms, requireJoinApproval: !perms.requireJoinApproval },
                        })
                      }
                      className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                        perms.requireJoinApproval ? 'bg-black dark:bg-white' : 'bg-black/15 dark:bg-[#3A3A3C]'
                      }`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          perms.requireJoinApproval ? 'translate-x-5 dark:bg-black' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}

              {/* Pending Join Requests */}
              {isAdminOrOwner && joinRequests.length > 0 && (
                <div className="rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                  <h4 className="mb-2.5 text-xs font-semibold text-[#8E8E93]">
                    Solicitações de entrada ({joinRequests.length})
                  </h4>
                  <div className="space-y-2">
                    {joinRequests.map((req) => (
                      <div key={req.id} className="flex items-center justify-between rounded-xl bg-black/5 px-3 py-2 dark:bg-[#2C2C2E]">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar src={req.user.avatarUrl} name={req.user.displayName} size="xs" />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold">{req.user.displayName}</p>
                            <p className="font-mono-tabular text-[10px] text-[#8E8E93]">{req.user.inconId}</p>
                          </div>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleRespondJoinRequest(req.id, 'approve')}
                            className="rounded-lg bg-black px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-white dark:text-black"
                          >
                            Aprovar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRespondJoinRequest(req.id, 'reject')}
                            className="rounded-lg bg-black/10 px-2.5 py-1 text-[11px] dark:bg-white/10"
                          >
                            Recusar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Invite Link & Expiry / Revocation */}
              {(conversation.inviteCode || isAdminOrOwner) && (
                <div className="space-y-2.5 rounded-2xl border border-black/5 bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs text-[#8E8E93]">Código de convite</p>
                      <p className="font-mono-tabular text-sm font-semibold">
                        {conversation.inviteCode || 'Convite revogado'}
                      </p>
                      {conversation.inviteExpiresAt && (
                        <p className="font-mono-tabular text-[10px] text-[#8E8E93]">
                          Expira em {new Date(conversation.inviteExpiresAt).toLocaleString('pt-BR')}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {conversation.inviteCode && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(conversation.inviteCode || '');
                            setCopiedCode(true);
                            window.setTimeout(() => setCopiedCode(false), 1800);
                          }}
                          aria-label="Copiar código"
                          className="flex h-9 w-9 items-center justify-center rounded-xl bg-black/5 dark:bg-[#2C2C2E]"
                        >
                          {copiedCode ? <Check className="h-4 w-4 text-black dark:text-white" /> : <Copy className="h-4 w-4" />}
                        </button>
                      )}
                      {isAdminOrOwner && (
                        <button
                          type="button"
                          onClick={() =>
                            patchConv(
                              {
                                regenerateInvite: true,
                                inviteExpiresInHours: inviteExpiryHours ? Number(inviteExpiryHours) : null,
                              },
                              'Novo código de convite gerado.'
                            )
                          }
                          aria-label="Gerar novo código de convite"
                          className="flex h-9 w-9 items-center justify-center rounded-xl bg-black/5 dark:bg-[#2C2C2E]"
                        >
                          <RefreshCw className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  {isAdminOrOwner && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/5 pt-2.5 dark:border-white/[0.06]">
                      <select
                        value={inviteExpiryHours}
                        onChange={(e) => {
                          const val = e.target.value;
                          setInviteExpiryHours(val);
                          void patchConv(
                            { inviteExpiresInHours: val ? Number(val) : null },
                            val ? 'Validade do convite atualizada.' : 'Convite definido sem expiração.'
                          );
                        }}
                        className="rounded-lg bg-black/5 px-2.5 py-1.5 text-[11px] font-medium focus:outline-none dark:bg-[#2C2C2E]"
                      >
                        <option value="">Sem expiração</option>
                        <option value="24">Expira em 24h</option>
                        <option value="168">Expira em 7 dias</option>
                        <option value="720">Expira em 30 dias</option>
                      </select>
                      {conversation.inviteCode && (
                        <button
                          type="button"
                          onClick={() => patchConv({ revokeInvite: true }, 'Convite revogado.')}
                          className="rounded-lg bg-[#FF453A]/15 px-3 py-1.5 text-[11px] font-semibold text-[#FF453A]"
                        >
                          Revogar convite
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Participants */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h4 className="text-xs font-medium text-[#8E8E93]">
                    Participantes ({conversation.participants.length})
                  </h4>
                  {canAddMembers && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setSelectedAddIds([]);
                        setAddQuery('');
                        setAddMemberModalOpen(true);
                      }}
                      className="flex items-center gap-1 rounded-lg bg-black px-2.5 py-1 text-[11px] font-semibold text-white transition-transform active:scale-95 dark:bg-white dark:text-black"
                    >
                      <UserPlus className="h-3 w-3" />
                      <span>Adicionar</span>
                    </button>
                  )}
                </div>
                <div className="divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                  {canAddMembers && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setSelectedAddIds([]);
                        setAddQuery('');
                        setAddMemberModalOpen(true);
                      }}
                      className="flex w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F2F2F7] text-black dark:bg-[#2C2C2E] dark:text-white">
                        <UserPlus className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-black dark:text-white">Adicionar participantes</p>
                        <p className="text-[11px] text-[#8E8E93]">Por contatos, INCONID ou @usuário</p>
                      </div>
                    </button>
                  )}
                  {conversation.participants.map((p) => {
                    const canBanTarget =
                      isAdminOrOwner &&
                      p.user.id !== currentUserId &&
                      p.role !== 'owner' &&
                      (p.role !== 'admin' || isOwner);
                    return (
                      <div key={p.user.id} className="px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (p.user.id !== currentUserId && onOpenUserProfile) {
                                onClose();
                                onOpenUserProfile(p.user.id);
                              }
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <Avatar src={p.user.avatarUrl} name={p.user.displayName} size="sm" isOnline={p.user.isOnline} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-sm font-medium">{p.user.displayName}</p>
                                {p.role !== 'member' && (
                                  <span
                                    className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                                      p.role === 'owner'
                                        ? 'bg-black text-white dark:bg-white dark:text-black'
                                        : 'bg-black/10 text-black dark:bg-[#2C2C2E] dark:text-white'
                                    }`}
                                  >
                                    {p.role === 'owner' ? 'Dono' : 'Admin'}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-[#8E8E93]">
                                {p.role === 'owner' ? 'Proprietário' : p.role === 'admin' ? 'Administrador' : 'Participante'}
                              </p>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            {isOwner && p.role !== 'owner' && (
                              <button
                                type="button"
                                onClick={() => handleRoleToggle(p.user.id, p.role)}
                                className="rounded-lg bg-black/5 px-2 py-1 text-[11px] font-semibold transition-colors hover:bg-black/10 dark:bg-[#2C2C2E] dark:hover:bg-[#3A3A3C]"
                              >
                                {p.role === 'admin' ? 'Rebaixar' : 'Admin'}
                              </button>
                            )}
                            {isOwner && p.user.id !== currentUserId && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmTransferUserId(confirmTransferUserId === p.user.id ? null : p.user.id)
                                }
                                aria-label={`Transferir propriedade para ${p.user.displayName}`}
                                title="Transferir propriedade"
                                className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 text-black dark:bg-[#2C2C2E] dark:text-white"
                              >
                                <Crown className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canBanTarget && (
                              <button
                                type="button"
                                onClick={() => setConfirmBanUserId(confirmBanUserId === p.user.id ? null : p.user.id)}
                                aria-label={`Banir ${p.user.displayName}`}
                                title="Banir do grupo"
                                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF9500]/15 text-[#FF9500]"
                              >
                                <Ban className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {isAdminOrOwner && p.user.id !== currentUserId && p.role !== 'owner' && (
                              <button
                                type="button"
                                onClick={() => handleRemoveMember(p.user.id)}
                                aria-label={`Remover ${p.user.displayName}`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF453A]/15 text-[#FF6961]"
                              >
                                <UserMinus className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {confirmTransferUserId === p.user.id && (
                          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-black/5 p-2.5 dark:bg-[#2C2C2E]">
                            <span className="text-[11px] font-medium">
                              Transferir posse do grupo para {p.user.displayName}?
                            </span>
                            <div className="flex shrink-0 gap-1">
                              <button
                                type="button"
                                onClick={() => setConfirmTransferUserId(null)}
                                className="rounded-lg bg-white px-2 py-1 text-[11px] dark:bg-[#1C1C1E]"
                              >
                                Não
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleTransferOwnership(p.user.id)}
                                className="rounded-lg bg-black px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-white dark:text-black"
                              >
                                Transferir
                              </button>
                            </div>
                          </div>
                        )}

                        {confirmBanUserId === p.user.id && (
                          <div className="mt-2 space-y-2 rounded-xl bg-[#FF453A]/10 p-2.5">
                            <input
                              type="text"
                              value={banReason}
                              onChange={(e) => setBanReason(e.target.value)}
                              placeholder="Motivo do banimento (opcional)"
                              className="w-full rounded-lg bg-white px-2.5 py-1.5 text-xs focus:outline-none dark:bg-[#1C1C1E]"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmBanUserId(null);
                                  setBanReason('');
                                }}
                                className="rounded-lg bg-white px-2.5 py-1 text-[11px] dark:bg-[#1C1C1E]"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleBanMember(p.user.id)}
                                className="rounded-lg bg-[#FF453A] px-2.5 py-1 text-[11px] font-semibold text-white"
                              >
                                Banir usuário
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Banned Users (Admin/Owner) */}
              {isAdminOrOwner && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowBans((s) => !s)}
                    className="flex min-h-[42px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-xs font-medium dark:border-white/[0.06] dark:bg-[#1C1C1E]"
                  >
                    <span className="flex items-center gap-2">
                      <Ban className="h-4 w-4 text-[#FF9500]" />
                      <span>Usuários banidos ({bans.length})</span>
                    </span>
                    <span className="text-[#8E8E93]">{showBans ? 'Ocultar' : 'Gerenciar'}</span>
                  </button>
                  {showBans && (
                    <div className="mt-2 space-y-2 rounded-2xl bg-white p-3 dark:bg-[#1C1C1E]">
                      {bans.length === 0 ? (
                        <p className="py-2 text-center text-xs text-[#8E8E93]">Nenhum usuário banido.</p>
                      ) : (
                        bans.map((b) => (
                          <div key={b.user.id} className="flex items-center justify-between gap-2 rounded-xl bg-black/5 px-3 py-2 dark:bg-[#2C2C2E]">
                            <div className="flex min-w-0 items-center gap-2">
                              <Avatar src={b.user.avatarUrl} name={b.user.displayName} size="xs" />
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold">{b.user.displayName}</p>
                                <p className="truncate text-[10px] text-[#8E8E93]">
                                  {b.reason ? `Motivo: ${b.reason}` : `Banido por ${b.bannedByName}`}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleUnbanMember(b.user.id)}
                              className="shrink-0 rounded-lg bg-black px-2.5 py-1 text-[11px] font-semibold text-white dark:bg-white dark:text-black"
                            >
                              Desbanir
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

              {canAddMembers && addableContacts.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="text-xs font-medium text-[#8E8E93]">Contatos para adicionar rápido</h4>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setSelectedAddIds([]);
                        setAddQuery('');
                        setAddMemberModalOpen(true);
                      }}
                      className="text-[11px] font-semibold text-black underline-offset-2 hover:underline dark:text-white"
                    >
                      Buscar por INCONID
                    </button>
                  </div>
                  {addableContacts.length > 4 && (
                    <div className="relative mb-2">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E8E93]" />
                      <input
                        type="text"
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="Filtrar contatos por nome ou INCONID..."
                        className="min-h-[36px] w-full rounded-xl bg-white pl-8 pr-3 text-xs placeholder-[#8E8E93] focus:outline-none dark:bg-[#1C1C1E]"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {addableContacts
                      .filter((c) => {
                        const q = memberSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          c.user.displayName.toLowerCase().includes(q) ||
                          c.user.inconId.toLowerCase().includes(q) ||
                          (c.user.username || '').toLowerCase().includes(q)
                        );
                      })
                      .map((c) => (
                        <button
                          key={c.user.id}
                          type="button"
                          disabled={addingMembers}
                          onClick={() => handleAddMember(c.user.id)}
                          className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-medium shadow-sm hover:bg-black/5 disabled:opacity-50 dark:bg-[#1C1C1E] dark:hover:bg-[#2C2C2E]"
                        >
                          <UserPlus className="h-3.5 w-3.5 text-black dark:text-white" />
                          <span>{c.user.displayName}</span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {/* Audit Log */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowLogs((s) => !s)}
                  className="flex min-h-[42px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-4 text-xs font-medium dark:border-white/[0.06] dark:bg-[#1C1C1E]"
                >
                  <span className="flex items-center gap-2">
                    <History className="h-4 w-4 text-black dark:text-white" />
                    <span>Histórico de alterações do grupo</span>
                  </span>
                  <span className="text-[#8E8E93]">{showLogs ? 'Ocultar' : 'Ver'}</span>
                </button>
                {showLogs && (
                  <div className="mt-2 max-h-40 space-y-2 overflow-y-auto rounded-2xl bg-white p-3 dark:bg-[#1C1C1E]/60">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="text-xs">
                        <span className="font-medium">{log.details}</span>
                        <span className="ml-2 font-mono-tabular text-[10px] text-[#8E8E93]">
                          {formatTime(log.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleRemoveMember(currentUserId)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/10 text-sm font-medium text-[#FF6961]"
              >
                <LogOut className="h-4 w-4" />
                <span>Sair do grupo</span>
              </button>

              {isOwner && (
                confirmDeleteGroup ? (
                  <div className="space-y-2 rounded-2xl border border-[#FF453A]/40 bg-[#FF453A]/10 p-3">
                    <p className="text-center text-xs font-medium text-[#FF6961]">
                      Tem certeza? Todas as mensagens e membros deste grupo serão apagados para todos.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteGroup(false)}
                        className="min-h-[38px] rounded-xl bg-white text-xs font-semibold text-black dark:bg-[#1C1C1E] dark:text-white"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleDeleteConversation}
                        className="min-h-[38px] rounded-xl bg-[#FF453A] text-xs font-semibold text-white disabled:opacity-50"
                      >
                        Excluir definitivo
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteGroup(true)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#FF453A]/30 bg-transparent text-xs font-semibold text-[#FF6961]"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>Excluir grupo permanentemente</span>
                  </button>
                )
              )}
            </>
          )}

          {/* Direct Chat Actions: Delete for me, Report, Block/Unblock */}
          {conversation.type === 'direct' && otherPart && (
            <div className="space-y-2.5">
              {confirmDeleteChat ? (
                <div className="space-y-2 rounded-2xl border border-[#FF453A]/40 bg-[#FF453A]/10 p-3">
                  <p className="text-center text-xs font-medium text-[#FF6961]">
                    Excluir esta conversa apenas da sua conta? O outro participante manterá o histórico dele.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteChat(false)}
                      className="min-h-[38px] rounded-xl bg-white text-xs font-semibold text-black dark:bg-[#1C1C1E] dark:text-white"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleDeleteConversation}
                      className="min-h-[38px] rounded-xl bg-[#FF453A] text-xs font-semibold text-white disabled:opacity-50"
                    >
                      Excluir para mim
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteChat(true)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#FF453A]/30 bg-transparent text-xs font-semibold text-[#FF6961]"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Excluir conversa (para mim)</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setReportOpen((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-black/10 bg-white text-sm font-medium text-black dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white"
              >
                <Flag className="h-4 w-4 text-[#FF9500]" />
                <span>Denunciar usuário</span>
              </button>

              {reportOpen && (
                <div className="space-y-2 rounded-2xl border border-black/10 bg-white p-3.5 dark:border-white/[0.08] dark:bg-[#1C1C1E]">
                  <select
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-xs font-medium focus:outline-none dark:bg-[#2C2C2E]"
                  >
                    <option value="Spam ou comportamento abusivo">Spam ou comportamento abusivo</option>
                    <option value="Assédio ou ameaça">Assédio ou ameaça</option>
                    <option value="Conteúdo impróprio">Conteúdo impróprio</option>
                    <option value="Golpe ou falsidade ideológica">Golpe ou falsidade ideológica</option>
                  </select>
                  <textarea
                    value={reportDetails}
                    onChange={(e) => setReportDetails(e.target.value)}
                    rows={2}
                    placeholder="Descreva o ocorrido (opcional)"
                    className="w-full resize-none rounded-xl bg-[#F2F2F7] px-3 py-2 text-xs focus:outline-none dark:bg-[#2C2C2E]"
                  />
                  <button
                    type="button"
                    disabled={reportSubmitting}
                    onClick={() => void handleSubmitReport()}
                    className="min-h-[38px] w-full rounded-xl bg-[#FF9500] text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {reportSubmitting ? 'Enviando...' : 'Enviar denúncia'}
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleToggleBlockPeer()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/10 text-sm font-medium text-[#FF6961]"
              >
                <ShieldAlert className="h-4 w-4" />
                <span>{peerBlocked ? 'Desbloquear usuário' : 'Bloquear usuário'}</span>
              </button>
            </div>
          )}
        </div>
      </motion.div>

      <AnimatePresence>
        {avatarLightboxOpen && resolvedGroupAvatar && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => {
              e.stopPropagation();
              setAvatarLightboxOpen(false);
            }}
            className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black/95 p-6 text-white"
          >
            <button
              type="button"
              onClick={() => setAvatarLightboxOpen(false)}
              aria-label="Fechar foto"
              className="absolute right-5 top-5 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={resolvedGroupAvatar}
              alt={conversation.title}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[75vh] max-w-[90vw] rounded-3xl object-contain shadow-2xl"
            />
            <p className="mt-4 text-sm font-semibold">{conversation.title}</p>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {addMemberModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => {
              e.stopPropagation();
              setAddMemberModalOpen(false);
            }}
            className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center"
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-3xl border border-black/10 bg-[#F2F2F7] p-5 pb-safe text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-semibold">Adicionar participantes</h3>
                  <p className="text-[11px] text-[#8E8E93]">{conversation.title}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setAddMemberModalOpen(false)}
                  aria-label="Fechar busca de participantes"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-black/5 dark:bg-[#1C1C1E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="relative mb-3">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]" />
                <input
                  type="text"
                  autoFocus
                  value={addQuery}
                  onChange={(e) => setAddQuery(e.target.value)}
                  placeholder="Buscar por INCONID (INC-...), @usuário ou nome"
                  className="min-h-[44px] w-full rounded-xl border border-black/10 bg-white pl-10 pr-4 text-sm text-black placeholder-[#8E8E93] focus:border-black focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white dark:focus:border-white"
                />
              </div>

              {error && (
                <p className="mb-2.5 rounded-xl bg-[#FF453A]/15 px-3 py-2 text-xs text-[#FF453A]">
                  {error}
                </p>
              )}

              <div className="flex-1 space-y-2 overflow-y-auto pr-1">
                {(() => {
                  const q = addQuery.trim().toLowerCase();
                  const existingIds = new Set(conversation.participants.map((p) => p.user.id));
                  const filteredContacts = addableContacts
                    .map((c) => c.user)
                    .filter((u) => {
                      if (!q) return true;
                      return (
                        u.displayName.toLowerCase().includes(q) ||
                        u.inconId.toLowerCase().includes(q) ||
                        (u.username || '').toLowerCase().includes(q)
                      );
                    });

                  const mergedMap = new Map<string, { user: UserProfile; isContact: boolean }>();
                  for (const u of filteredContacts) {
                    mergedMap.set(u.id, { user: u, isContact: true });
                  }
                  for (const u of searchedUsers) {
                    if (!existingIds.has(u.id) && !mergedMap.has(u.id)) {
                      mergedMap.set(u.id, { user: u, isContact: false });
                    }
                  }
                  const candidates = Array.from(mergedMap.values());

                  if (searchingUsers && candidates.length === 0) {
                    return <p className="py-8 text-center text-xs text-[#8E8E93]">Pesquisando usuários...</p>;
                  }

                  if (candidates.length === 0) {
                    return (
                      <div className="py-8 text-center">
                        <p className="text-xs text-[#8E8E93]">
                          {q.length >= 2
                            ? 'Nenhum usuário disponível encontrado para esta busca.'
                            : 'Digite o INCONID, @usuário ou nome da pessoa para adicionar.'}
                        </p>
                      </div>
                    );
                  }

                  return candidates.map(({ user: candidate, isContact }) => {
                    const isSelected = selectedAddIds.includes(candidate.id);
                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() =>
                          setSelectedAddIds((prev) =>
                            prev.includes(candidate.id)
                              ? prev.filter((id) => id !== candidate.id)
                              : [...prev, candidate.id]
                          )
                        }
                        className={`flex min-h-[54px] w-full items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                          isSelected
                            ? 'border-black bg-black/5 dark:border-white dark:bg-white/10'
                            : 'border-black/5 bg-white hover:bg-black/[0.02] dark:border-white/[0.06] dark:bg-[#1C1C1E]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar
                            src={candidate.avatarUrl}
                            name={candidate.displayName}
                            size="sm"
                            isOnline={candidate.isOnline}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-sm font-medium">{candidate.displayName}</p>
                              {isContact && (
                                <span className="shrink-0 rounded-md bg-black/5 px-1.5 py-0.5 text-[10px] font-medium text-[#636366] dark:bg-[#2C2C2E] dark:text-[#98989F]">
                                  Contato
                                </span>
                              )}
                            </div>
                            <p className="font-mono-tabular truncate text-[11px] text-[#8E8E93]">
                              {candidate.username ? `@${candidate.username} · ` : ''}
                              {candidate.inconId}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                            isSelected
                              ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                              : 'border-[#8E8E93]/50 bg-transparent'
                          }`}
                        >
                          {isSelected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  });
                })()}
              </div>

              <button
                type="button"
                disabled={addingMembers || (selectedAddIds.length === 0 && addQuery.trim().length < 2)}
                onClick={() => void handleConfirmAddMembers()}
                className="mt-3 min-h-[46px] w-full rounded-2xl bg-black text-sm font-semibold text-white transition-transform active:scale-[0.99] disabled:opacity-40 dark:bg-white dark:text-black"
              >
                {addingMembers
                  ? 'Adicionando...'
                  : selectedAddIds.length > 0
                    ? `Adicionar ao grupo (${selectedAddIds.length})`
                    : 'Adicionar pelo código digitado'}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {groupPhotoEditorOpen && (
          <ProfilePhotoEditorModal
            currentAvatarUrl={conversation.avatarUrl}
            subjectName={conversation.title}
            title="Foto do grupo"
            onSaveUrl={async (nextUrl) => {
              await patchConv({ avatarUrl: nextUrl });
            }}
            onClose={() => setGroupPhotoEditorOpen(false)}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
}
