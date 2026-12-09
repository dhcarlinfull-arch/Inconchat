import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  Copy,
  FolderPlus,
  Link2,
  Lock,
  LogOut,
  Megaphone,
  MessageSquare,
  Pencil,
  Plus,
  Send,
  Share2,
  Shield,
  ShieldCheck,
  Trash2,
  Unlock,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatTime } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { shareContent } from '../lib/nativeBridge.ts';
import type {
  AppLanguage,
  CommunityAnnouncementItem,
  CommunityItem,
  ConversationSummary,
  UserProfile,
} from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { IosEmoji, IosEmojiText } from '../lib/iosEmoji.tsx';

const QUICK_ANNOUNCEMENT_EMOJIS = ['👍', '❤️', '😂', '😮', '🔥', '👏'];

interface CommunitiesTabProps {
  currentUser: UserProfile;
  conversations: ConversationSummary[];
  language?: AppLanguage;
  onOpenConversation: (conversationId: string) => void;
  onConversationsChanged: () => void;
}

export function CommunitiesTab({
  currentUser,
  conversations,
  language = 'pt-BR',
  onOpenConversation,
  onConversationsChanged,
}: CommunitiesTabProps) {
  const [communities, setCommunities] = useState<CommunityItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Announcement mural state (read + react + comment)
  const [announcements, setAnnouncements] = useState<CommunityAnnouncementItem[]>([]);
  const [loadingAnnouncements, setLoadingAnnouncements] = useState(false);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [submittingCommentId, setSubmittingCommentId] = useState<string | null>(null);
  const [reactingAnnouncementId, setReactingAnnouncementId] = useState<string | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newGroupIds, setNewGroupIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  // Join by code modal
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);

  // Detail actions (owner only)
  const [announcementText, setAnnouncementText] = useState('');
  const [sendingAnnouncement, setSendingAnnouncement] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Create group inside community modal (owner only)
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupLocked, setGroupLocked] = useState(true);
  const [creatingGroup, setCreatingGroup] = useState(false);

  // Edit community modal (owner only)
  const [editCommunityOpen, setEditCommunityOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Invite modal (owner only)
  const [inviteOpen, setInviteOpen] = useState(false);

  const labels = t(language);

  const showToast = (msg: string) => {
    setError(null);
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2600);
  };

  const fetchCommunities = useCallback(async () => {
    try {
      const res = await apiFetch<{ communities: CommunityItem[] }>('/api/communities');
      setCommunities(res.communities);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchAnnouncements = useCallback(async (communityId: string) => {
    setLoadingAnnouncements(true);
    try {
      const res = await apiFetch<{ announcements: CommunityAnnouncementItem[] }>(
        `/api/communities/${communityId}/announcements`
      );
      setAnnouncements(Array.isArray(res.announcements) ? res.announcements : []);
    } catch {
      setAnnouncements([]);
    } finally {
      setLoadingAnnouncements(false);
    }
  }, []);

  useEffect(() => {
    fetchCommunities();
  }, [fetchCommunities]);

  useEffect(() => {
    if (!selectedId) {
      setAnnouncements([]);
      return;
    }
    void fetchAnnouncements(selectedId);
    const onSync = () => {
      void fetchAnnouncements(selectedId);
    };
    window.addEventListener('inconchat:community-sync', onSync);
    return () => window.removeEventListener('inconchat:community-sync', onSync);
  }, [selectedId, fetchAnnouncements]);

  const safeConversations = Array.isArray(conversations) ? conversations : [];
  const ownedGroups = safeConversations.filter(
    (c) =>
      c &&
      c.type === 'group' &&
      Array.isArray(c.participants) &&
      c.participants.some(
        (p) => p && p.user && currentUser && p.user.id === currentUser.id && (p.role === 'owner' || p.role === 'admin')
      )
  );

  const selectedCommunity = selectedId ? communities.find((c) => c && c.id === selectedId) || null : null;

  const handleCreate = async () => {
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiFetch<{ community: CommunityItem }>('/api/communities', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          description: newDesc.trim(),
          groupIds: newGroupIds,
        }),
      });
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      setNewGroupIds([]);
      await fetchCommunities();
      onConversationsChanged();
      setSelectedId(res.community.id);
      showToast('Comunidade e canal de avisos criados.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar comunidade.');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinByCode = async () => {
    if (!joinCode.trim()) return;
    setJoining(true);
    setError(null);
    try {
      const res = await apiFetch<{ community: CommunityItem }>(
        `/api/communities/join/${encodeURIComponent(joinCode.trim().toUpperCase())}`,
        { method: 'POST' }
      );
      setJoinOpen(false);
      setJoinCode('');
      await fetchCommunities();
      onConversationsChanged();
      setSelectedId(res.community.id);
      showToast(`Você entrou na comunidade "${res.community.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código de convite inválido.');
    } finally {
      setJoining(false);
    }
  };

  const handleSendAnnouncement = async () => {
    if (
      !selectedCommunity ||
      (selectedCommunity.myRole !== 'owner' && selectedCommunity.myRole !== 'admin') ||
      !announcementText.trim()
    ) {
      return;
    }
    setSendingAnnouncement(true);
    setError(null);
    try {
      await apiFetch(`/api/communities/${selectedCommunity.id}/announcements`, {
        method: 'POST',
        body: JSON.stringify({ content: announcementText.trim() }),
      });
      setAnnouncementText('');
      await fetchAnnouncements(selectedCommunity.id);
      onConversationsChanged();
      showToast('Aviso publicado para todos os membros.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar aviso.');
    } finally {
      setSendingAnnouncement(false);
    }
  };

  const handleReactAnnouncement = async (messageId: string, emoji: string) => {
    if (!selectedCommunity) return;
    const item = announcements.find((a) => a.message.id === messageId);
    if (item?.message.reactions.some((r) => r.reactedByMe)) {
      setError('Você já reagiu a este anúncio (apenas 1 reação permitida).');
      window.setTimeout(() => setError(null), 2600);
      return;
    }
    setReactingAnnouncementId(messageId);
    setError(null);
    try {
      const res = await apiFetch<{ reactions: CommunityAnnouncementItem['message']['reactions'] }>(
        `/api/messages/${messageId}/reactions`,
        {
          method: 'POST',
          body: JSON.stringify({ emoji }),
        }
      );
      setAnnouncements((prev) =>
        prev.map((a) =>
          a.message.id === messageId ? { ...a, message: { ...a.message, reactions: res.reactions } } : a
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível registrar reação.');
    } finally {
      setReactingAnnouncementId(null);
    }
  };

  const handlePostComment = async (messageId: string) => {
    const draft = (commentDrafts[messageId] || '').trim();
    if (!draft) return;
    setSubmittingCommentId(messageId);
    setError(null);
    try {
      const res = await apiFetch<{ comment: CommunityAnnouncementItem['comments'][number] }>(
        `/api/messages/${messageId}/comments`,
        {
          method: 'POST',
          body: JSON.stringify({ content: draft }),
        }
      );
      setAnnouncements((prev) =>
        prev.map((a) =>
          a.message.id === messageId ? { ...a, comments: [...a.comments, res.comment] } : a
        )
      );
      setCommentDrafts((prev) => ({ ...prev, [messageId]: '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar comentário.');
    } finally {
      setSubmittingCommentId(null);
    }
  };

  const handleLinkGroup = async (conversationId: string) => {
    if (!selectedCommunity || (selectedCommunity.myRole !== 'owner' && selectedCommunity.myRole !== 'admin')) return;
    try {
      const res = await apiFetch<{ community: CommunityItem }>(`/api/communities/${selectedCommunity.id}/groups`, {
        method: 'POST',
        body: JSON.stringify({ conversationId }),
      });
      setCommunities((prev) => prev.map((c) => (c.id === res.community.id ? res.community : c)));
      showToast('Grupo vinculado à comunidade.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao vincular grupo.');
    }
  };

  const handleUnlinkGroup = async (conversationId: string) => {
    if (!selectedCommunity || (selectedCommunity.myRole !== 'owner' && selectedCommunity.myRole !== 'admin')) return;
    try {
      await apiFetch(`/api/communities/${selectedCommunity.id}/groups/${conversationId}`, { method: 'DELETE' });
      await fetchCommunities();
      showToast('Grupo desvinculado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao desvincular grupo.');
    }
  };

  const handleToggleMemberRole = async (userId: string, currentRole: 'owner' | 'admin' | 'member') => {
    if (!selectedCommunity || selectedCommunity.myRole !== 'owner' || currentRole === 'owner') return;
    const nextRole = currentRole === 'admin' ? 'member' : 'admin';
    try {
      const res = await apiFetch<{ community: CommunityItem }>(
        `/api/communities/${selectedCommunity.id}/members/${userId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ role: nextRole }),
        }
      );
      setCommunities((prev) => prev.map((c) => (c.id === res.community.id ? res.community : c)));
      showToast(nextRole === 'admin' ? 'Membro promovido a administrador.' : 'Cargo de administrador removido.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar papel do membro.');
    }
  };

  const handleRemoveMember = async (userId: string) => {
    if (!selectedCommunity) return;
    if (
      userId !== currentUser.id &&
      selectedCommunity.myRole !== 'owner' &&
      selectedCommunity.myRole !== 'admin'
    ) {
      return;
    }
    try {
      await apiFetch(`/api/communities/${selectedCommunity.id}/members/${userId}`, { method: 'DELETE' });
      if (userId === currentUser.id) {
        setSelectedId(null);
        await fetchCommunities();
        onConversationsChanged();
        showToast('Você saiu da comunidade.');
      } else {
        await fetchCommunities();
        showToast('Membro removido.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover membro.');
    }
  };

  const handleDeleteCommunity = async () => {
    if (!selectedCommunity || selectedCommunity.myRole !== 'owner') return;
    try {
      await apiFetch(`/api/communities/${selectedCommunity.id}`, { method: 'DELETE' });
      setSelectedId(null);
      await fetchCommunities();
      onConversationsChanged();
      showToast('Comunidade excluída.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir comunidade.');
    }
  };

  const handleCreateCommunityGroup = async () => {
    if (
      !selectedCommunity ||
      (selectedCommunity.myRole !== 'owner' && selectedCommunity.myRole !== 'admin') ||
      groupTitle.trim().length < 2
    ) {
      return;
    }
    setCreatingGroup(true);
    setError(null);
    try {
      const code = `grp_${Math.random().toString(36).substring(2, 10)}`;
      const inviteUrl = `https://inconchat.gg/invite/${code}`;
      const finalDesc = groupDesc.trim()
        ? `${groupDesc.trim()} • Convite: ${inviteUrl}`
        : `Link de convite do grupo: ${inviteUrl}`;

      await apiFetch('/api/conversations/group', {
        method: 'POST',
        body: JSON.stringify({
          title: groupTitle.trim(),
          description: finalDesc,
          memberIds: [],
          lockedForAnnouncements: groupLocked,
          communityId: selectedCommunity.id,
        }),
      });
      setNewGroupOpen(false);
      setGroupTitle('');
      setGroupDesc('');
      setGroupLocked(true);
      await fetchCommunities();
      onConversationsChanged();
      showToast(
        groupLocked
          ? 'Grupo bloqueado para anúncios criado na comunidade.'
          : 'Grupo criado e vinculado à comunidade.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar grupo na comunidade.');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleToggleGroupLock = async (conversationId: string, currentlyLocked: boolean) => {
    if (!selectedCommunity || (selectedCommunity.myRole !== 'owner' && selectedCommunity.myRole !== 'admin')) return;
    setError(null);
    const nextPerm = currentlyLocked ? 'all' : 'admins';
    try {
      await apiFetch(`/api/conversations/${conversationId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          permissions: {
            sendMessages: nextPerm,
            sendMedia: nextPerm,
          },
        }),
      });
      await fetchCommunities();
      onConversationsChanged();
      showToast(
        currentlyLocked
          ? 'Grupo liberado para todos os participantes.'
          : 'Grupo bloqueado apenas para anúncios de administradores.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível atualizar permissões.');
    }
  };

  const handleEditCommunity = async () => {
    if (
      !selectedCommunity ||
      (selectedCommunity.myRole !== 'owner' && selectedCommunity.myRole !== 'admin') ||
      editName.trim().length < 2
    ) {
      return;
    }
    setSavingEdit(true);
    setError(null);
    try {
      const res = await apiFetch<{ community: CommunityItem }>(`/api/communities/${selectedCommunity.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          description: editDesc.trim(),
        }),
      });
      setCommunities((prev) => prev.map((c) => (c.id === res.community.id ? res.community : c)));
      setEditCommunityOpen(false);
      onConversationsChanged();
      showToast('Informações da comunidade atualizadas.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao editar comunidade.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleShareCommunityInvite = async () => {
    if (!selectedCommunity || (selectedCommunity.myRole !== 'owner' && selectedCommunity.myRole !== 'admin')) return;
    const shareText = `Entre na comunidade "${selectedCommunity.name}" no INCONCHAT com o código: ${selectedCommunity.inviteCode}`;
    const shared = await shareContent({
      title: selectedCommunity.name,
      text: shareText,
    });
    if (shared) return;
    try {
      await navigator.clipboard?.writeText(selectedCommunity.inviteCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
      showToast('Código de convite copiado.');
    } catch {
      // ignore
    }
  };

  if (selectedCommunity) {
    const isOwner = selectedCommunity.myRole === 'owner';
    const isAdmin = selectedCommunity.myRole === 'admin';
    const canManage = isOwner || isAdmin;
    const communityGroups = Array.isArray(selectedCommunity.groups) ? selectedCommunity.groups : [];
    const communityMembers = Array.isArray(selectedCommunity.members) ? selectedCommunity.members : [];
    const linkableGroups = ownedGroups.filter(
      (g) =>
        g.id !== selectedCommunity.announcementConversationId &&
        !communityGroups.some((lg) => lg.conversationId === g.id)
    );

    return (
      <div className="flex h-full flex-col bg-white text-black dark:bg-black dark:text-white">
        <header className="pt-safe sticky top-0 z-20 flex items-center justify-between border-b border-black/[0.08] bg-white px-3 py-3 dark:border-white/[0.08] dark:bg-black">
          <button
            type="button"
            onClick={() => setSelectedId(null)}
            className="flex items-center gap-1 text-sm font-medium text-black dark:text-white"
          >
            <ArrowLeft className="h-5 w-5" />
            <span>Comunidades</span>
          </button>
          <span className="truncate text-sm font-semibold">{selectedCommunity.name}</span>
          <div className="w-16" />
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-28 pt-4 lg:pb-6">
          {notice && (
            <div className="rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-xs font-medium dark:bg-[#1C1C1E]">
              {notice}
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/10 px-4 py-2.5 text-xs text-[#FF453A]">
              {error}
            </div>
          )}

          {/* Community Overview */}
          <div className="rounded-2xl border border-black/[0.06] bg-white p-5 text-center dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-black text-white dark:bg-white dark:text-black">
              <Users className="h-6 w-6" />
            </div>
            <h2 className="font-display text-xl font-bold">{selectedCommunity.name}</h2>
            {selectedCommunity.description && (
              <p className="mt-1.5 text-xs leading-relaxed text-[#8E8E93]">
                <IosEmojiText text={selectedCommunity.description} />
              </p>
            )}
            <p className="font-mono-tabular mt-2 text-xs text-[#8E8E93]">
              {selectedCommunity.membersCount} membros · {communityGroups.length} grupo(s)
            </p>
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
              <span className="rounded-full bg-[#F2F2F7] px-3 py-1 text-[11px] font-semibold dark:bg-[#2C2C2E]">
                {isOwner
                  ? 'Proprietário · Controle Total'
                  : isAdmin
                    ? 'Administrador · Avisos e Grupos'
                    : 'Membro · Leitura, Reação e Comentários'}
              </span>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(selectedCommunity.inviteCode);
                    setCopiedCode(true);
                    window.setTimeout(() => setCopiedCode(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F2F2F7] px-3.5 py-1 text-xs font-semibold dark:bg-[#2C2C2E]"
                >
                  <span className="font-mono-tabular">{selectedCommunity.inviteCode}</span>
                  {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5 text-[#8E8E93]" />}
                </button>
              )}
            </div>
          </div>

          {/* iOS Community Quick Actions (Owner & Admins) */}
          {canManage && (
            <div className="grid grid-cols-4 gap-2.5">
              {selectedCommunity.announcementConversationId && (
                <button
                  type="button"
                  onClick={() => onOpenConversation(selectedCommunity.announcementConversationId!)}
                  className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-black/[0.06] bg-white p-2.5 text-center transition-transform active:scale-95 dark:border-white/[0.06] dark:bg-[#1C1C1E]"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]">
                    <Megaphone className="h-4 w-4" />
                  </span>
                  <span className="text-[11px] font-semibold">Avisos</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setGroupTitle('');
                  setGroupDesc('');
                  setGroupLocked(true);
                  setNewGroupOpen(true);
                }}
                className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-black/[0.06] bg-white p-2.5 text-center transition-transform active:scale-95 dark:border-white/[0.06] dark:bg-[#1C1C1E]"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#34C759]/12 text-[#18A862] dark:bg-[#34C759]/15 dark:text-[#34C759]">
                  <FolderPlus className="h-4 w-4" />
                </span>
                <span className="text-[11px] font-semibold">Novo Grupo</span>
              </button>

              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-black/[0.06] bg-white p-2.5 text-center transition-transform active:scale-95 dark:border-white/[0.06] dark:bg-[#1C1C1E]"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#5856D6]/12 text-[#5856D6] dark:bg-[#5E5CE6]/15 dark:text-[#5E5CE6]">
                  <Share2 className="h-4 w-4" />
                </span>
                <span className="text-[11px] font-semibold">Convidar</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setEditName(selectedCommunity.name);
                  setEditDesc(selectedCommunity.description || '');
                  setEditCommunityOpen(true);
                }}
                className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-black/[0.06] bg-white p-2.5 text-center transition-transform active:scale-95 dark:border-white/[0.06] dark:bg-[#1C1C1E]"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FF9500]/12 text-[#FF9500]">
                  <Pencil className="h-4 w-4" />
                </span>
                <span className="text-[11px] font-semibold">Editar</span>
              </button>
            </div>
          )}

          {/* Official Announcement Channel & Mural (Owner writes, members read, react & comment) */}
          {selectedCommunity.announcementConversationId && (
            <section className="space-y-3.5 rounded-2xl border border-black/[0.06] bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-black text-white dark:bg-white dark:text-black">
                    <Megaphone className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold">Canal de avisos</p>
                    <p className="flex items-center gap-1 text-[11px] font-medium text-[#8E8E93]">
                      <Lock className="h-3 w-3 shrink-0" />
                      <span>Proprietário e admins publicam · membros leem, reagem e comentam</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenConversation(selectedCommunity.announcementConversationId!)}
                  className="shrink-0 rounded-xl bg-[#F2F2F7] px-3 py-1.5 text-xs font-semibold text-black dark:bg-[#2C2C2E] dark:text-white"
                >
                  Abrir chat
                </button>
              </div>

              {canManage && (
                <div className="flex gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.06]">
                  <input
                    type="text"
                    value={announcementText}
                    onChange={(e) => setAnnouncementText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSendAnnouncement();
                    }}
                    placeholder="Publicar aviso oficial para todos os membros..."
                    className="min-h-[40px] flex-1 rounded-xl bg-[#F2F2F7] px-3 text-xs text-black placeholder-[#8E8E93] focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={sendingAnnouncement || !announcementText.trim()}
                    onClick={() => void handleSendAnnouncement()}
                    aria-label="Enviar aviso"
                    className="flex min-h-[40px] items-center gap-1 rounded-xl bg-black px-3 text-xs font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Publicar</span>
                  </button>
                </div>
              )}

              {/* Live Announcement Cards with Reactions & Comments */}
              <div className="space-y-3 border-t border-black/[0.06] pt-3 dark:border-white/[0.06]">
                {loadingAnnouncements ? (
                  <p className="py-4 text-center text-xs text-[#8E8E93]">Carregando avisos...</p>
                ) : announcements.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[#8E8E93]">
                    Nenhum anúncio publicado ainda nesta comunidade.
                  </p>
                ) : (
                  announcements.map(({ message: msg, comments }) => {
                    const userAlreadyReacted = msg.reactions.some((r) => r.reactedByMe);
                    const draft = commentDrafts[msg.id] || '';
                    return (
                      <div
                        key={msg.id}
                        className="space-y-2.5 rounded-2xl border border-black/[0.06] bg-[#F8F8FA] p-3.5 dark:border-white/[0.06] dark:bg-[#141416]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Avatar src={msg.senderAvatar} name={msg.senderName} size="xs" />
                            <div>
                              <p className="text-xs font-semibold">{msg.senderName}</p>
                              <p className="text-[10px] text-[#8E8E93]">Proprietário · {formatTime(msg.createdAt)}</p>
                            </div>
                          </div>
                        </div>

                        <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">
                          <IosEmojiText text={msg.content} />
                        </p>

                        {/* Reactions (1 per member) */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {msg.reactions.map((r) => (
                            <button
                              key={r.emoji}
                              type="button"
                              disabled={reactingAnnouncementId === msg.id}
                              onClick={() => void handleReactAnnouncement(msg.id, r.emoji)}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
                                r.reactedByMe
                                  ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                                  : 'border-black/10 bg-white text-black dark:border-white/10 dark:bg-[#1C1C1E] dark:text-white'
                              }`}
                            >
                              <IosEmoji char={r.emoji} size={14} />
                              <span className="font-mono-tabular text-[10px] font-semibold">{r.count}</span>
                            </button>
                          ))}

                          {!userAlreadyReacted && (
                            <div className="flex items-center gap-1 rounded-full bg-black/[0.04] px-2 py-0.5 dark:bg-white/[0.06]">
                              {QUICK_ANNOUNCEMENT_EMOJIS.map((em) => (
                                <button
                                  key={em}
                                  type="button"
                                  disabled={reactingAnnouncementId === msg.id}
                                  onClick={() => void handleReactAnnouncement(msg.id, em)}
                                  aria-label={`Reagir com ${em}`}
                                  className="flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110 active:scale-90"
                                >
                                  <IosEmoji char={em} size={15} />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Member Comments */}
                        <div className="space-y-2 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.06]">
                          {comments.length > 0 && (
                            <div className="space-y-1.5">
                              {comments.map((c) => (
                                <div key={c.id} className="flex items-start gap-2 rounded-xl bg-white px-2.5 py-2 dark:bg-[#1C1C1E]">
                                  <Avatar src={c.userAvatar} name={c.userName} size="xs" />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="truncate text-[11px] font-semibold">{c.userName}</span>
                                      <span className="font-mono-tabular shrink-0 text-[10px] text-[#8E8E93]">
                                        {formatTime(c.createdAt)}
                                      </span>
                                    </div>
                                    <p className="mt-0.5 break-words text-xs text-black/85 dark:text-white/85">
                                      <IosEmojiText text={c.content} />
                                    </p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={draft}
                              onChange={(e) =>
                                setCommentDrafts((prev) => ({ ...prev, [msg.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handlePostComment(msg.id);
                              }}
                              placeholder="Comentar o que achou..."
                              className="min-h-[34px] flex-1 rounded-xl bg-white px-3 text-xs text-black placeholder-[#8E8E93] focus:outline-none dark:bg-[#1C1C1E] dark:text-white"
                            />
                            <button
                              type="button"
                              disabled={submittingCommentId === msg.id || !draft.trim()}
                              onClick={() => void handlePostComment(msg.id)}
                              aria-label="Enviar comentário"
                              className="flex h-[34px] items-center gap-1 rounded-xl bg-black px-2.5 text-[11px] font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
                            >
                              <Send className="h-3 w-3" />
                              <span>Comentar</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* Linked Groups */}
          <section className="space-y-2.5">
            <h3 className="px-1 text-xs font-semibold text-[#8E8E93]">Grupos vinculados</h3>
            {communityGroups.length === 0 ? (
              <div className="rounded-2xl border border-black/[0.06] bg-white p-4 text-center text-xs text-[#8E8E93] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                Nenhum grupo vinculado ainda.
              </div>
            ) : (
              <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.06] bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                {communityGroups.map((g) => (
                  <div key={g.conversationId} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar src={g.avatarUrl} name={g.title} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{g.title}</p>
                        <p className="font-mono-tabular flex items-center gap-1.5 text-[11px] text-[#8E8E93]">
                          <span>{g.memberCount} participantes</span>
                          {g.isLockedForAnnouncements && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-0.5 font-sans font-semibold text-[#FF9500]">
                                <Lock className="h-3 w-3" />
                                Chat bloqueado para anúncios
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {g.isJoined && (
                        <button
                          type="button"
                          onClick={() => onOpenConversation(g.conversationId)}
                          className="flex h-8 items-center gap-1 rounded-lg bg-black px-2.5 text-[11px] font-semibold text-white dark:bg-white dark:text-black"
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>Abrir</span>
                        </button>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => handleToggleGroupLock(g.conversationId, Boolean(g.isLockedForAnnouncements))}
                          title={g.isLockedForAnnouncements ? 'Liberar mensagens para todos' : 'Bloquear para anúncios'}
                          aria-label={g.isLockedForAnnouncements ? `Destrancar ${g.title}` : `Bloquear ${g.title} para anúncios`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 text-[#8E8E93] hover:text-black dark:bg-[#2C2C2E] dark:hover:text-white"
                        >
                          {g.isLockedForAnnouncements ? (
                            <Unlock className="h-3.5 w-3.5 text-[#34C759]" />
                          ) : (
                            <Lock className="h-3.5 w-3.5 text-[#FF9500]" />
                          )}
                        </button>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => handleUnlinkGroup(g.conversationId)}
                          aria-label={`Desvincular ${g.title}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8E8E93] hover:text-[#FF453A]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {canManage && linkableGroups.length > 0 && (
              <div className="rounded-2xl border border-black/[0.06] bg-white p-3.5 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                <p className="mb-2 text-[11px] font-medium text-[#8E8E93]">Vincular um dos seus grupos</p>
                <div className="flex flex-wrap gap-1.5">
                  {linkableGroups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleLinkGroup(g.id)}
                      className="flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3 py-1.5 text-xs font-medium hover:bg-[#E5E5EA] dark:bg-[#2C2C2E]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{g.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Members */}
          <section className="space-y-2">
            <h3 className="px-1 text-xs font-semibold text-[#8E8E93]">Membros ({selectedCommunity.membersCount})</h3>
            <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.06] bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              {communityMembers.map((m) => {
                const canRemoveThisMember =
                  m.user.id !== currentUser.id &&
                  ((isOwner && m.role !== 'owner') || (isAdmin && m.role === 'member'));
                return (
                  <div key={m.user.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar src={m.user.avatarUrl} name={m.user.displayName} size="sm" isOnline={m.user.isOnline} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{m.user.displayName}</p>
                        <p className="text-[11px] text-[#8E8E93]">
                          {m.role === 'owner' ? 'Proprietário' : m.role === 'admin' ? 'Administrador' : 'Membro'} ·{' '}
                          <span className="font-mono-tabular">{m.user.inconId}</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {isOwner && m.user.id !== currentUser.id && m.role !== 'owner' && (
                        <button
                          type="button"
                          onClick={() => handleToggleMemberRole(m.user.id, m.role)}
                          title={m.role === 'admin' ? 'Remover administrador' : 'Promover a administrador'}
                          aria-label={m.role === 'admin' ? `Rebaixar ${m.user.displayName}` : `Promover ${m.user.displayName}`}
                          className={`flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold ${
                            m.role === 'admin'
                              ? 'bg-[#FF9500]/15 text-[#FF9500]'
                              : 'bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]'
                          }`}
                        >
                          {m.role === 'admin' ? <Shield className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                          <span>{m.role === 'admin' ? 'Admin' : 'Promover'}</span>
                        </button>
                      )}
                      {canRemoveThisMember && (
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(m.user.id)}
                          aria-label={`Remover ${m.user.displayName}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF453A]/10 text-[#FF453A]"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="space-y-2">
            {!isOwner && (
              <button
                type="button"
                onClick={() => handleRemoveMember(currentUser.id)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/10 text-xs font-semibold text-[#FF453A]"
              >
                <LogOut className="h-4 w-4" />
                <span>Sair da comunidade</span>
              </button>
            )}
            {isOwner && (
              <button
                type="button"
                onClick={handleDeleteCommunity}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#FF453A]/30 bg-[#FF453A]/10 text-xs font-semibold text-[#FF453A]"
              >
                <Trash2 className="h-4 w-4" />
                <span>Excluir comunidade</span>
              </button>
            )}
          </div>
        </div>

        {/* Create Locked Group Inside Community Modal */}
        <AnimatePresence>
          {newGroupOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
              onClick={() => setNewGroupOpen(false)}
            >
              <motion.div
                initial={{ y: 36, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 24, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="pb-safe w-full max-w-md space-y-3 rounded-t-3xl border border-black/10 bg-white p-5 text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold">Novo grupo na comunidade</h3>
                  <button
                    type="button"
                    onClick={() => setNewGroupOpen(false)}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <input
                  type="text"
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  placeholder="Nome do grupo"
                  className="min-h-[44px] w-full rounded-xl bg-[#F2F2F7] px-3.5 text-sm focus:outline-none dark:bg-[#1C1C1E]"
                />
                <textarea
                  rows={2}
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="Descrição opcional (link de convite será incluído)..."
                  className="w-full resize-none rounded-xl bg-[#F2F2F7] p-3.5 text-xs focus:outline-none dark:bg-[#1C1C1E]"
                />

                <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#F2F2F7] px-3.5 py-3 dark:bg-[#1C1C1E]">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <Lock className="h-3.5 w-3.5 text-[#FF9500]" />
                      <span>Grupo fechado para anúncios</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#8E8E93]">
                      Somente administradores podem enviar mensagens ao criar.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={groupLocked}
                    onClick={() => setGroupLocked((v) => !v)}
                    style={groupLocked ? { backgroundColor: 'var(--ios-switch-bg, #20C878)' } : undefined}
                    className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                      groupLocked ? 'ring-1 ring-black/10 dark:ring-white/15' : 'bg-black/15 dark:bg-[#3A3A3C]'
                    }`}
                  >
                    <span
                      style={groupLocked ? { backgroundColor: 'var(--ios-switch-thumb, #FFFFFF)' } : undefined}
                      className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                        groupLocked ? 'translate-x-5' : 'translate-x-0 bg-white'
                      }`}
                    />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={creatingGroup || groupTitle.trim().length < 2}
                  onClick={handleCreateCommunityGroup}
                  className="min-h-[46px] w-full rounded-xl bg-black text-xs font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
                >
                  {creatingGroup ? 'Criando...' : 'Criar grupo na comunidade'}
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Edit Community Modal */}
        <AnimatePresence>
          {editCommunityOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
              onClick={() => setEditCommunityOpen(false)}
            >
              <motion.div
                initial={{ y: 36, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 24, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="pb-safe w-full max-w-md space-y-3 rounded-t-3xl border border-black/10 bg-white p-5 text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold">Editar comunidade</h3>
                  <button
                    type="button"
                    onClick={() => setEditCommunityOpen(false)}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Nome da comunidade"
                  className="min-h-[44px] w-full rounded-xl bg-[#F2F2F7] px-3.5 text-sm focus:outline-none dark:bg-[#1C1C1E]"
                />
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  placeholder="Descrição da comunidade"
                  className="w-full resize-none rounded-xl bg-[#F2F2F7] p-3.5 text-xs focus:outline-none dark:bg-[#1C1C1E]"
                />
                <button
                  type="button"
                  disabled={savingEdit || editName.trim().length < 2}
                  onClick={handleEditCommunity}
                  className="min-h-[46px] w-full rounded-xl bg-black text-xs font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
                >
                  {savingEdit ? 'Salvando...' : 'Salvar alterações'}
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Invite Modal */}
        <AnimatePresence>
          {inviteOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
              onClick={() => setInviteOpen(false)}
            >
              <motion.div
                initial={{ y: 36, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 24, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="pb-safe w-full max-w-sm space-y-3 rounded-t-3xl border border-black/10 bg-white p-5 text-center text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold">Convidar para comunidade</h3>
                  <button
                    type="button"
                    onClick={() => setInviteOpen(false)}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="text-xs text-[#8E8E93]">
                  Compartilhe este código para novos membros entrarem direto em <strong className="text-black dark:text-white">{selectedCommunity.name}</strong>.
                </p>
                <div className="rounded-2xl bg-[#F2F2F7] px-4 py-3 font-mono-tabular text-base font-bold tracking-wider dark:bg-[#1C1C1E]">
                  {selectedCommunity.inviteCode}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(selectedCommunity.inviteCode);
                      setCopiedCode(true);
                      window.setTimeout(() => setCopiedCode(false), 1800);
                    }}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] text-xs font-semibold dark:bg-[#1C1C1E]"
                  >
                    {copiedCode ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    <span>{copiedCode ? 'Copiado' : 'Copiar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShareCommunityInvite}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-black text-xs font-semibold text-white dark:bg-white dark:text-black"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>Compartilhar</span>
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-white text-black dark:bg-black dark:text-white">
      <header className="pt-safe sticky top-0 z-20 border-b border-black/[0.08] bg-white px-4 pb-3 pt-3.5 dark:border-white/[0.08] dark:bg-black">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight">{labels.communitiesTitle}</h1>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setJoinOpen(true)}
              className="flex min-h-[34px] items-center gap-1.5 rounded-full bg-[#F2F2F7] px-3 text-xs font-semibold text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Entrar</span>
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              aria-label="Criar comunidade"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black text-white dark:bg-white dark:text-black"
            >
              <Plus className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-28 pt-4 lg:pb-6">
        {notice && (
          <div className="rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-xs font-medium dark:bg-[#1C1C1E]">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/10 px-4 py-2.5 text-xs text-[#FF453A]">
            {error}
          </div>
        )}

        {loading ? (
          <p className="py-10 text-center text-xs text-[#8E8E93]">Carregando comunidades...</p>
        ) : communities.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]">
              <Users className="h-5 w-5 text-[#8E8E93]" />
            </div>
            <p className="text-[15px] font-semibold">Nenhuma comunidade ativa</p>
            <p className="mt-1 max-w-xs text-xs text-[#8E8E93]">
              Crie uma comunidade para reunir vários grupos e publicar comunicados no canal de avisos, ou entre com um código de convite.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {communities.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedId(c.id)}
                className="flex w-full items-center gap-3.5 rounded-2xl border border-black/[0.06] bg-white p-4 text-left transition-colors hover:bg-black/[0.02] dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:hover:bg-[#2C2C2E]"
              >
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-black text-white dark:bg-white dark:text-black">
                  <Users className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[15px] font-semibold">
                      <IosEmojiText text={c.name} />
                    </p>
                    <span className="shrink-0 rounded-full bg-[#F2F2F7] px-2 py-0.5 text-[10px] font-semibold dark:bg-[#2C2C2E]">
                      {c.myRole === 'owner' ? 'Proprietário' : c.myRole === 'admin' ? 'Administrador' : 'Membro'}
                    </span>
                  </div>
                  {c.description && (
                    <p className="mt-0.5 truncate text-xs text-[#8E8E93]">
                      <IosEmojiText text={c.description} />
                    </p>
                  )}
                  <p className="font-mono-tabular mt-1 text-[11px] text-[#8E8E93]">
                    {c.membersCount} membros · {c.groups.length} grupos · Canal de avisos
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Create Community Modal */}
      <AnimatePresence>
        {createOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
            onClick={() => setCreateOpen(false)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="pb-safe flex max-h-[85vh] w-full max-w-md flex-col rounded-t-3xl border border-black/10 bg-white p-5 text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            >
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold">Nova comunidade</h3>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3 overflow-y-auto">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nome da comunidade"
                  className="min-h-[42px] w-full rounded-xl bg-[#F2F2F7] px-3.5 text-sm focus:outline-none dark:bg-[#1C1C1E]"
                />
                <textarea
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Descrição opcional..."
                  className="w-full resize-none rounded-xl bg-[#F2F2F7] p-3.5 text-xs focus:outline-none dark:bg-[#1C1C1E]"
                />

                {ownedGroups.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-medium text-[#8E8E93]">Vincular grupos existentes (opcional)</p>
                    <div className="max-h-36 space-y-1.5 overflow-y-auto">
                      {ownedGroups.map((g) => {
                        const checked = newGroupIds.includes(g.id);
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() =>
                              setNewGroupIds((prev) =>
                                prev.includes(g.id) ? prev.filter((x) => x !== g.id) : [...prev, g.id]
                              )
                            }
                            className="flex min-h-[40px] w-full items-center justify-between rounded-xl bg-[#F2F2F7] px-3 text-left text-xs dark:bg-[#1C1C1E]"
                          >
                            <span className="truncate font-medium">{g.title}</span>
                            {checked && <Check className="h-4 w-4 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={creating || newName.trim().length < 2}
                  onClick={handleCreate}
                  className="min-h-[46px] w-full rounded-xl bg-black text-xs font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
                >
                  {creating ? 'Criando...' : 'Criar comunidade e canal de avisos'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Join by Invite Code Modal */}
      <AnimatePresence>
        {joinOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
            onClick={() => setJoinOpen(false)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="pb-safe w-full max-w-sm space-y-3 rounded-t-3xl border border-black/10 bg-white p-5 text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold">Entrar com código</h3>
                <button
                  type="button"
                  onClick={() => setJoinOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="COM-XXXXXXXX"
                className="font-mono-tabular min-h-[42px] w-full rounded-xl bg-[#F2F2F7] px-3.5 text-sm uppercase focus:outline-none dark:bg-[#1C1C1E]"
              />
              <button
                type="button"
                disabled={joining || !joinCode.trim()}
                onClick={handleJoinByCode}
                className="min-h-[44px] w-full rounded-xl bg-black text-xs font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
              >
                {joining ? 'Entrando...' : 'Entrar na comunidade'}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
