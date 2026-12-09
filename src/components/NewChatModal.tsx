import { useState } from 'react';
import { Camera, Check, Link2, Lock, MessageSquarePlus, QrCode, Search, UserPlus, Users, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { ContactItem, ConversationSummary, UserProfile } from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { ProfilePhotoEditorModal } from './ProfilePhotoEditorModal.tsx';
import { QrScannerModal } from './QrScannerModal.tsx';

interface NewChatModalProps {
  contacts: ContactItem[];
  onClose: () => void;
  onConversationReady: (conversation: ConversationSummary) => void;
  onContactsChanged: () => void;
  onOpenUserProfile?: (userId: string) => void;
}

export function NewChatModal({
  contacts,
  onClose,
  onConversationReady,
  onContactsChanged,
  onOpenUserProfile,
}: NewChatModalProps) {
  const [mode, setMode] = useState<'direct' | 'group' | 'join' | 'inconid'>('direct');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [searching, setSearching] = useState(false);

  const [groupTitle, setGroupTitle] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupPrivacy, setGroupPrivacy] = useState<'public' | 'private'>('private');
  const [groupAvatarUrl, setGroupAvatarUrl] = useState<string | null>(null);
  const [groupPhotoEditorOpen, setGroupPhotoEditorOpen] = useState(false);
  const [lockedForAnnouncements, setLockedForAnnouncements] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupMemberQuery, setGroupMemberQuery] = useState('');
  const [groupSearchResults, setGroupSearchResults] = useState<UserProfile[]>([]);
  const [inviteCode, setInviteCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const startDirect = async (targetUserId: string) => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ conversation: ConversationSummary }>('/api/conversations/direct', {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      onConversationReady(res.conversation);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao abrir conversa.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSearchUsers = async (q: string) => {
    setSearchQuery(q);
    setError(null);
    if (q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await apiFetch<{ users: UserProfile[] }>(`/api/users/search?q=${encodeURIComponent(q.trim())}`);
      setSearchResults(res.users);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleGroupMemberSearch = async (q: string) => {
    setGroupMemberQuery(q);
    if (q.trim().length < 2) {
      setGroupSearchResults([]);
      return;
    }
    try {
      const res = await apiFetch<{ users: UserProfile[] }>(`/api/users/search?q=${encodeURIComponent(q.trim())}`);
      setGroupSearchResults(res.users || []);
    } catch {
      setGroupSearchResults([]);
    }
  };

  const handleSendRequest = async (userId: string) => {
    setError(null);
    setFeedback(null);
    try {
      await apiFetch('/api/contacts/request', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: userId, message: 'Olá! Vamos conversar no INCONCHAT.' }),
      });
      setFeedback('Solicitação de conexão enviada.');
      onContactsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar solicitação.');
    }
  };

  const handleCreateGroup = async () => {
    if (groupTitle.trim().length < 2) {
      setError('Digite um nome para o grupo.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ conversation: ConversationSummary }>('/api/conversations/group', {
        method: 'POST',
        body: JSON.stringify({
          title: groupTitle.trim(),
          description: groupDesc.trim(),
          privacy: groupPrivacy,
          avatarUrl: groupAvatarUrl,
          memberIds: selectedIds,
          lockedForAnnouncements,
          permissions: {
            requireJoinApproval: groupPrivacy === 'private',
          },
        }),
      });
      onConversationReady(res.conversation);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar grupo.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinGroup = async () => {
    if (!inviteCode.trim()) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        conversation?: ConversationSummary;
        pendingApproval?: boolean;
        groupTitle?: string;
      }>(`/api/conversations/join/${encodeURIComponent(inviteCode.trim())}`, { method: 'POST' });
      if (res.pendingApproval) {
        setInviteCode('');
        setFeedback(
          `Solicitação enviada para "${res.groupTitle || 'o grupo'}". Aguarde aprovação de um administrador.`
        );
      } else if (res.conversation) {
        onConversationReady(res.conversation);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código de convite inválido.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleMember = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div
        className="flex max-h-[88vh] w-full max-w-lg flex-col rounded-t-3xl border border-black/10 bg-[#F2F2F7] p-5 pb-safe text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">Nova Conversa</h2>
          <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full bg-black/5 dark:bg-[#1C1C1E]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 grid grid-cols-4 gap-1 rounded-xl bg-black/5 p-1 dark:bg-[#1C1C1E]">
          {[
            { id: 'direct', label: 'Contato', icon: MessageSquarePlus },
            { id: 'group', label: 'Grupo', icon: Users },
            { id: 'inconid', label: 'INCONID', icon: UserPlus },
            { id: 'join', label: 'Convite', icon: Link2 },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id as typeof mode);
                  setError(null);
                  setFeedback(null);
                }}
                className={`flex min-h-[38px] items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
                  mode === tab.id ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white' : 'text-[#8E8E93]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {error && <p className="mb-3 rounded-xl bg-[#FF453A]/15 px-3 py-2 text-xs text-[#FF453A]">{error}</p>}
        {feedback && (
          <p className="mb-3 rounded-xl border border-black/10 bg-white px-3 py-2 text-xs font-medium text-black dark:border-white/10 dark:bg-[#1C1C1E] dark:text-white">
            {feedback}
          </p>
        )}

        <div className="flex-1 overflow-y-auto pr-1">
          {mode === 'direct' && (
            <div className="space-y-2">
              {contacts.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#8E8E93]">
                  Você ainda não tem contatos adicionados. Use a aba INCONID para conectar-se com alguém.
                </p>
              ) : (
                contacts.map((c) => (
                  <button
                    key={c.user.id}
                    type="button"
                    disabled={submitting}
                    onClick={() => startDirect(c.user.id)}
                    className="flex min-h-[58px] w-full items-center justify-between rounded-2xl border border-black/5 bg-white px-3.5 py-2.5 text-left hover:bg-black/[0.03] dark:border-white/[0.06] dark:bg-[#1C1C1E]/80 dark:hover:bg-[#1C1C1E]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar src={c.user.avatarUrl} name={c.user.displayName} size="sm" isOnline={c.user.isOnline} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-black dark:text-white">{c.user.displayName}</p>
                        <p className="font-mono-tabular text-[11px] text-[#8E8E93]">
                          {c.user.username ? `@${c.user.username} · ` : ''}
                          {c.user.inconId}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-black dark:text-white">Conversar</span>
                  </button>
                ))
              )}
            </div>
          )}

          {mode === 'inconid' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => handleSearchUsers(e.target.value)}
                    placeholder="Buscar por INCONID, @usuário ou nome"
                    className="min-h-[44px] w-full rounded-xl border border-black/10 bg-white pl-10 pr-4 text-sm text-black placeholder-[#8E8E93] focus:border-black focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white dark:focus:border-white"
                  />
                </div>
                {onOpenUserProfile && (
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    aria-label="Escanear QR Code"
                    className="flex h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-black px-3.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
                  >
                    <QrCode className="h-4 w-4" />
                    <span>QR</span>
                  </button>
                )}
              </div>

              {searching && <p className="py-4 text-center text-xs text-[#8E8E93]">Pesquisando...</p>}

              {!searching && searchQuery.trim().length >= 2 && searchResults.length === 0 && (
                <p className="py-6 text-center text-xs text-[#8E8E93]">Nenhum usuário encontrado.</p>
              )}

              <div className="space-y-2">
                {searchResults.map((u) => {
                  const isContact = contacts.some((c) => c.user.id === u.id);
                  return (
                    <div key={u.id} className="flex items-center justify-between gap-2 rounded-2xl border border-black/5 bg-white px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenUserProfile) {
                            onClose();
                            onOpenUserProfile(u.id);
                          }
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <Avatar src={u.avatarUrl} name={u.displayName} size="sm" isOnline={u.isOnline} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-black dark:text-white">{u.displayName}</p>
                          <p className="font-mono-tabular truncate text-[11px] text-[#8E8E93]">
                            {u.username ? `@${u.username} · ` : ''}
                            {u.inconId}
                          </p>
                        </div>
                      </button>
                      {isContact ? (
                        <button
                          type="button"
                          onClick={() => startDirect(u.id)}
                          className="shrink-0 rounded-xl bg-black px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
                        >
                          Mensagem
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSendRequest(u.id)}
                          className="shrink-0 rounded-xl bg-black/5 px-3 py-1.5 text-xs font-semibold text-black dark:bg-[#2C2C2E] dark:text-white"
                        >
                          Conectar
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {mode === 'group' && (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setGroupPhotoEditorOpen(true)}
                  aria-label="Definir foto do grupo"
                  className="relative shrink-0 transition-transform active:scale-95"
                >
                  <Avatar src={groupAvatarUrl} name={groupTitle || 'Grupo'} size="lg" />
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#F2F2F7] bg-black text-white dark:border-[#101010] dark:bg-white dark:text-black">
                    <Camera className="h-3 w-3" />
                  </span>
                </button>
                <div className="min-w-0 flex-1 space-y-2">
                  <input
                    type="text"
                    value={groupTitle}
                    onChange={(e) => setGroupTitle(e.target.value)}
                    placeholder="Nome do grupo"
                    className="min-h-[44px] w-full rounded-xl border border-black/10 bg-white px-4 text-sm text-black placeholder-[#8E8E93] focus:border-black focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white dark:focus:border-white"
                  />
                </div>
              </div>
              <input
                type="text"
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Descrição do grupo (opcional)"
                className="min-h-[44px] w-full rounded-xl border border-black/10 bg-white px-4 text-sm text-black placeholder-[#8E8E93] focus:border-black focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white dark:focus:border-white"
              />
              <div className="rounded-xl border border-black/5 bg-white p-3 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                <p className="mb-2 text-xs font-semibold">Privacidade de entrada</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setGroupPrivacy('private')}
                    className={`min-h-[38px] rounded-xl px-2.5 text-xs font-semibold transition-colors ${
                      groupPrivacy === 'private'
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'bg-[#F2F2F7] text-[#8E8E93] dark:bg-[#2C2C2E]'
                    }`}
                  >
                    Privado (aprovar)
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupPrivacy('public')}
                    className={`min-h-[38px] rounded-xl px-2.5 text-xs font-semibold transition-colors ${
                      groupPrivacy === 'public'
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'bg-[#F2F2F7] text-[#8E8E93] dark:bg-[#2C2C2E]'
                    }`}
                  >
                    Público (livre)
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-black/5 bg-white px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-semibold">
                    <Lock className="h-3.5 w-3.5 text-[#FF9500]" />
                    <span>Grupo fechado para anúncios</span>
                  </p>
                  <p className="text-[11px] text-[#8E8E93]">Somente administradores enviam mensagens</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={lockedForAnnouncements}
                  onClick={() => setLockedForAnnouncements((v) => !v)}
                  style={lockedForAnnouncements ? { backgroundColor: 'var(--ios-switch-bg, #20C878)' } : undefined}
                  className={`h-7 w-12 shrink-0 rounded-full p-1 transition-colors ${
                    lockedForAnnouncements ? 'ring-1 ring-black/10 dark:ring-white/15' : 'bg-black/15 dark:bg-[#3A3A3C]'
                  }`}
                >
                  <span
                    style={lockedForAnnouncements ? { backgroundColor: 'var(--ios-switch-thumb, #FFFFFF)' } : undefined}
                    className={`block h-5 w-5 rounded-full shadow-sm transition-transform ${
                      lockedForAnnouncements ? 'translate-x-5' : 'translate-x-0 bg-white'
                    }`}
                  />
                </button>
              </div>
              <p className="pt-1 text-xs font-medium text-[#8E8E93]">
                Selecionar participantes ({selectedIds.length})
              </p>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E8E93]" />
                <input
                  type="text"
                  value={groupMemberQuery}
                  onChange={(e) => void handleGroupMemberSearch(e.target.value)}
                  placeholder="Buscar por nome, @usuário ou INCONID..."
                  className="min-h-[38px] w-full rounded-xl border border-black/10 bg-white pl-8 pr-3 text-xs text-black placeholder-[#8E8E93] focus:border-black focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white dark:focus:border-white"
                />
              </div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {(() => {
                  const q = groupMemberQuery.trim().toLowerCase();
                  const merged = new Map<string, UserProfile>();
                  for (const c of contacts) {
                    const u = c.user;
                    if (
                      !q ||
                      u.displayName.toLowerCase().includes(q) ||
                      u.inconId.toLowerCase().includes(q) ||
                      (u.username || '').toLowerCase().includes(q)
                    ) {
                      merged.set(u.id, u);
                    }
                  }
                  for (const u of groupSearchResults) {
                    if (!merged.has(u.id)) merged.set(u.id, u);
                  }
                  const list = Array.from(merged.values());
                  if (list.length === 0) {
                    return (
                      <p className="py-3 text-center text-xs text-[#8E8E93]">
                        Nenhum usuário encontrado. Você também pode adicionar depois nos dados do grupo.
                      </p>
                    );
                  }
                  return list.map((u) => {
                    const selected = selectedIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => toggleMember(u.id)}
                        className={`flex min-h-[48px] w-full items-center justify-between rounded-xl px-3 py-2 text-left ${
                          selected
                            ? 'border border-black bg-black/5 dark:border-white dark:bg-white/10'
                            : 'border border-black/5 bg-white dark:border-white/[0.06] dark:bg-[#1C1C1E]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar src={u.avatarUrl} name={u.displayName} size="xs" />
                          <div className="min-w-0">
                            <p className="truncate text-sm text-black dark:text-white">{u.displayName}</p>
                            <p className="font-mono-tabular truncate text-[10px] text-[#8E8E93]">
                              {u.username ? `@${u.username} · ` : ''}
                              {u.inconId}
                            </p>
                          </div>
                        </div>
                        {selected && <Check className="h-4 w-4 shrink-0 text-black dark:text-white" />}
                      </button>
                    );
                  });
                })()}
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handleCreateGroup}
                className="min-h-[46px] w-full rounded-xl bg-black text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
              >
                {submitting ? 'Criando...' : 'Criar grupo'}
              </button>
            </div>
          )}

          {mode === 'join' && (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-[#8E8E93]">
                Cole o código de convite de um grupo do INCONCHAT (ex.: INC-GRP-XXXXXX) para entrar ou solicitar entrada.
              </p>
              <input
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="INC-GRP-XXXXXX"
                className="font-mono-tabular min-h-[44px] w-full rounded-xl border border-black/10 bg-white px-4 text-sm uppercase text-black placeholder-[#8E8E93] focus:border-black focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white dark:focus:border-white"
              />
              <button
                type="button"
                disabled={submitting || !inviteCode.trim()}
                onClick={handleJoinGroup}
                className="min-h-[46px] w-full rounded-xl bg-black text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
              >
                {submitting ? 'Enviando...' : 'Entrar no grupo'}
              </button>
            </div>
          )}
        </div>
      </div>

      {groupPhotoEditorOpen && (
        <ProfilePhotoEditorModal
          currentAvatarUrl={groupAvatarUrl}
          subjectName={groupTitle || 'Grupo INCONCHAT'}
          title="Foto do grupo"
          allowRemove={true}
          onSaveUrl={async (nextUrl) => {
            setGroupAvatarUrl(nextUrl);
          }}
          onClose={() => setGroupPhotoEditorOpen(false)}
        />
      )}

      {scannerOpen && onOpenUserProfile && (
        <QrScannerModal
          onResolvedUser={(userId) => {
            setScannerOpen(false);
            onClose();
            onOpenUserProfile(userId);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
}
