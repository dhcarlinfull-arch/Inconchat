import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, MessageCircle, QrCode, Search, UserPlus, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatConversationDate, parseContactPayload } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type {
  AppLanguage,
  ContactItem,
  ContactRequestItem,
  ConversationSummary,
  MessageItem,
  UserProfile,
} from '../types.ts';
import { Avatar } from './Avatar.tsx';
import { QrScannerModal } from './QrScannerModal.tsx';
import { IosEmojiText } from '../lib/iosEmoji.tsx';

function highlightSnippet(text: string, q: string): ReactNode {
  const term = q.trim();
  if (!term || !text) return <IosEmojiText text={text} />;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  if (parts.length === 1) return <IosEmojiText text={text} />;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark
        key={idx}
        className="rounded-[3px] bg-[#FFE600]/80 px-0.5 text-black dark:bg-[#FFD60A] dark:text-black"
      >
        <IosEmojiText text={part} />
      </mark>
    ) : (
      <IosEmojiText key={idx} text={part} />
    )
  );
}

interface SearchTabProps {
  currentUserId?: string;
  contacts: ContactItem[];
  requests?: ContactRequestItem[];
  language?: AppLanguage;
  onOpenConversation: (conversationId: string, focusMessageId?: string) => void;
  onStartDirectChat: (userId: string) => void;
  onContactsChanged: () => void;
  onOpenUserProfile?: (userId: string) => void;
  onBack?: () => void;
}

export function SearchTab({
  currentUserId,
  contacts,
  requests = [],
  language = 'pt-BR',
  onOpenConversation,
  onStartDirectChat,
  onContactsChanged,
  onOpenUserProfile,
  onBack,
}: SearchTabProps) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const labels = t(language);

  const incomingRequests = currentUserId
    ? requests.filter((r) => r.receiver.id === currentUserId)
    : [];

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setUsers([]);
      setConversations([]);
      setMessages([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiFetch<{
          users: UserProfile[];
          conversations: ConversationSummary[];
          messages: MessageItem[];
        }>(`/api/search?q=${encodeURIComponent(trimmed)}`);
        setUsers(res.users);
        setConversations(res.conversations);
        setMessages(res.messages);
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    }, 240);

    return () => window.clearTimeout(timer);
  }, [query]);

  const handleRequest = async (userId: string) => {
    try {
      await apiFetch('/api/contacts/request', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: userId }),
      });
      setNotice('Solicitação de contato enviada.');
      onContactsChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro ao solicitar contato.');
    }
  };

  const handleRespondRequest = async (reqId: string, action: 'accept' | 'decline') => {
    try {
      await apiFetch(`/api/contacts/requests/${reqId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setNotice(action === 'accept' ? 'Contato adicionado.' : 'Solicitação recusada.');
      onContactsChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Erro ao responder solicitação.');
    }
  };

  return (
    <div className="flex h-full flex-col bg-white text-black dark:bg-black dark:text-white">
      <header className="pt-safe sticky top-0 z-20 border-b border-black/[0.08] bg-white/85 px-4 pb-3 pt-4 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-black/85">
        <div className="flex items-center gap-2.5">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Voltar para conversas"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F2F2F7] text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white"
            >
              <ArrowLeft className="h-4.5 w-4.5" />
            </button>
          )}
          <h1 className="font-display text-[28px] font-bold tracking-tight">{labels.searchTitle}</h1>
          {onOpenUserProfile && (
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              aria-label="Escanear QR Code INCONID"
              className="ml-auto flex h-9 items-center gap-1.5 rounded-full bg-[#F2F2F7] px-3 text-xs font-semibold text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white"
            >
              <QrCode className="h-4 w-4" />
              <span>QR Code</span>
            </button>
          )}
        </div>
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#636366] dark:text-[#98989F]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar @usuário, INCONID, contatos, grupos ou mensagens..."
            className="min-h-[42px] w-full rounded-xl bg-[#F2F2F7] pl-10 pr-10 text-sm text-black placeholder-[#636366] focus:outline-none dark:bg-[#1C1C1E] dark:text-white dark:placeholder-[#98989F]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Limpar busca"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#636366] dark:text-[#98989F]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 space-y-6 overflow-y-auto px-4 pb-28 pt-4 lg:pb-6">
        {notice && (
          <div className="rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-xs font-medium text-black dark:bg-[#1C1C1E] dark:text-white">
            {notice}
          </div>
        )}

        {query.trim().length < 2 && incomingRequests.length > 0 && (
          <section>
            <h2 className="mb-2 px-1 text-xs font-medium text-[#636366] dark:text-[#98989F]">
              Solicitações recebidas ({incomingRequests.length})
            </h2>
            <div className="space-y-2">
              {incomingRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-black/[0.06] bg-[#F2F2F7] px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-[#1C1C1E]"
                >
                  <button
                    type="button"
                    onClick={() => onOpenUserProfile?.(req.sender.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Avatar src={req.sender.avatarUrl} name={req.sender.displayName} size="sm" isOnline={req.sender.isOnline} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{req.sender.displayName}</p>
                      <p className="font-mono-tabular truncate text-[11px] text-[#636366] dark:text-[#98989F]">{req.sender.inconId}</p>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleRespondRequest(req.id, 'accept')}
                      className="flex min-h-[34px] items-center gap-1 rounded-full bg-black px-3 text-xs font-semibold text-white dark:bg-white dark:text-black"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>Aceitar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRespondRequest(req.id, 'decline')}
                      className="flex min-h-[34px] items-center rounded-full bg-black/10 px-3 text-xs font-medium dark:bg-white/10"
                    >
                      Recusar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {query.trim().length < 2 && (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]">
              <Search className="h-5 w-5 text-[#636366] dark:text-[#98989F]" />
            </div>
            <p className="text-[15px] font-semibold">Localizar pessoas & INCONID</p>
            <p className="mt-1 max-w-xs text-xs text-[#636366] dark:text-[#98989F]">
              Digite um INCONID (ex.: INC-XXXX-XX), @usuário ou nome para abrir o perfil, adicionar contato ou iniciar conversa.
            </p>
          </div>
        )}

        {loading && <p className="py-4 text-center text-xs text-[#636366] dark:text-[#98989F]">Pesquisando...</p>}

        {users.length > 0 && (
          <section>
            <h2 className="mb-2 px-1 text-xs font-medium text-[#636366] dark:text-[#98989F]">Pessoas & INCONID</h2>
            <div className="divide-y divide-black/[0.08] overflow-hidden border-t border-b border-black/[0.08] dark:divide-white/[0.08] dark:border-white/[0.08]">
              {users.map((u) => {
                const isContact = contacts.some((c) => c.user.id === u.id);
                return (
                  <div key={u.id} className="flex items-center justify-between gap-2 py-3">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile?.(u.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Avatar src={u.avatarUrl} name={u.displayName} size="sm" isOnline={u.isOnline} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{u.displayName}</p>
                        <p className="font-mono-tabular truncate text-[11px] text-[#636366] dark:text-[#98989F]">
                          {u.username ? `@${u.username} · ` : ''}
                          {u.inconId}
                        </p>
                      </div>
                    </button>
                    {isContact ? (
                      <button
                        type="button"
                        onClick={() => onStartDirectChat(u.id)}
                        className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full bg-black px-3.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
                      >
                        <MessageCircle className="h-3.5 w-3.5" />
                        <span>Abrir</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleRequest(u.id)}
                        className="flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full bg-[#F2F2F7] px-3.5 text-xs font-medium text-black dark:bg-[#1C1C1E] dark:text-white"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>Conectar</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {conversations.length > 0 && (
          <section>
            <h2 className="mb-2 px-1 text-xs font-medium text-[#636366] dark:text-[#98989F]">Conversas e Grupos</h2>
            <div className="divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenConversation(c.id)}
                  className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-black/[0.03] dark:hover:bg-[#2C2C2E]"
                >
                  <Avatar src={c.avatarUrl} name={c.title} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{c.title}</p>
                    <p className="text-xs text-[#636366] dark:text-[#98989F]">
                      {c.type === 'group' ? `${c.participants.length} participantes` : 'Conversa privada'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {messages.length > 0 && (
          <section>
            <h2 className="mb-2 px-1 text-xs font-medium text-[#636366] dark:text-[#98989F]">Mensagens encontradas</h2>
            <div className="divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/5 bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              {messages.map((m) => {
                const snippet =
                  m.type === 'location'
                    ? 'Localização compartilhada'
                    : m.type === 'contact'
                      ? `Contato: ${parseContactPayload(m.content)?.displayName || 'Cartão de contato'}`
                      : m.content || m.mediaName || '';
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOpenConversation(m.conversationId, m.id)}
                    className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-black/[0.03] dark:hover:bg-[#2C2C2E]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-black dark:text-white">
                        {m.conversationTitle ? `${m.conversationTitle} · ` : ''}
                        <span className="font-medium text-[#636366] dark:text-[#98989F]">{m.senderName}</span>
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs text-[#3A3A3C] dark:text-[#D1D1D6]">
                        {highlightSnippet(snippet, query)}
                      </p>
                    </div>
                    <span className="font-mono-tabular shrink-0 text-[11px] text-[#636366] dark:text-[#98989F]">
                      {formatConversationDate(m.createdAt)}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {!loading &&
          query.trim().length >= 2 &&
          users.length === 0 &&
          conversations.length === 0 &&
          messages.length === 0 && (
            <div className="rounded-2xl border border-black/5 bg-white px-6 py-10 text-center text-xs text-[#636366] dark:border-white/[0.06] dark:bg-[#1C1C1E] dark:text-[#98989F]">
              Nenhum resultado encontrado para "{query}".
            </div>
          )}
      </div>

      {scannerOpen && onOpenUserProfile && (
        <QrScannerModal
          currentUserId={currentUserId}
          onResolvedUser={(userId) => {
            setScannerOpen(false);
            onOpenUserProfile(userId);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
}
