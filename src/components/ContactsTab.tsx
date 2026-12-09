import { useRef, useState, type ChangeEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Clock,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldBan,
  Star,
  Upload,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import type { AppLanguage, ContactItem, ContactRequestItem, UserProfile } from '../types.ts';
import { Avatar } from './Avatar.tsx';

interface ContactsTabProps {
  currentUser: UserProfile;
  contacts: ContactItem[];
  requests: ContactRequestItem[];
  blockedUsers: UserProfile[];
  language?: AppLanguage;
  onContactsChanged: () => void;
  onStartDirectChat: (userId: string) => void;
  onOpenUserProfile?: (userId: string) => void;
}

interface SyncMatch {
  user: UserProfile;
  isAlreadyContact: boolean;
}

interface SyncEntry {
  name?: string;
  email?: string;
  inconId?: string;
  username?: string;
}

function parseVcfOrCsvEntries(rawText: string): SyncEntry[] {
  const entries: SyncEntry[] = [];
  const trimmed = rawText.trim();
  if (!trimmed) return entries;

  if (trimmed.includes('BEGIN:VCARD')) {
    const cards = trimmed.split(/END:VCARD/i);
    for (const card of cards) {
      const emailMatches = card.match(/EMAIL[^:]*:([^\r\n]+)/gi) || [];
      const fnMatch = card.match(/FN[^:]*:([^\r\n]+)/i);
      const name = fnMatch?.[1]?.trim();
      for (const line of emailMatches) {
        const idx = line.indexOf(':');
        const email = idx !== -1 ? line.slice(idx + 1).trim() : '';
        if (email.includes('@')) entries.push({ name, email });
      }
      const incMatches = card.match(/INC-[A-Z0-9]{4}-[A-Z0-9]{2}/gi) || [];
      for (const inc of incMatches) {
        entries.push({ name, inconId: inc.toUpperCase() });
      }
    }
    return entries;
  }

  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const tokens = line.split(/[,;\t]/).map((s) => s.trim().replace(/^["']|["']$/g, ''));
    for (const tok of tokens) {
      if (!tok) continue;
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(tok)) {
        entries.push({ email: tok });
      } else if (/^INC-[A-Z0-9]{4}-[A-Z0-9]{2}$/i.test(tok)) {
        entries.push({ inconId: tok.toUpperCase() });
      } else if (/^@[a-zA-Z0-9_]{3,24}$/.test(tok)) {
        entries.push({ username: tok.slice(1).toLowerCase() });
      }
    }
  }
  return entries;
}

export function ContactsTab({
  currentUser,
  contacts,
  requests,
  blockedUsers,
  language = 'pt-BR',
  onContactsChanged,
  onStartDirectChat,
  onOpenUserProfile,
}: ContactsTabProps) {
  const [filter, setFilter] = useState<'all' | 'favorites' | 'requests' | 'blocked'>('all');
  const [search, setSearch] = useState('');
  const [addInput, setAddInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Sync modal state
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncText, setSyncText] = useState('');
  const [syncMatches, setSyncMatches] = useState<SyncMatch[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const labels = t(language);
  const incomingRequests = requests.filter((r) => r.receiver.id === currentUser.id);
  const sentRequests = requests.filter((r) => r.sender.id === currentUser.id);

  const toast = (msg: string) => {
    setError(null);
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 2600);
  };

  const handleAddByInconIdOrUsername = async () => {
    const val = addInput.trim();
    if (!val) return;
    setAdding(true);
    setError(null);
    try {
      const payload = val.startsWith('@')
        ? { username: val.slice(1).toLowerCase() }
        : val.includes('@')
          ? { email: val.toLowerCase() }
          : { inconId: val.toUpperCase() };
      await apiFetch('/api/contacts/request', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAddInput('');
      onContactsChanged();
      toast('Solicitação de contato enviada.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Usuário não encontrado.');
    } finally {
      setAdding(false);
    }
  };

  const handleRespondRequest = async (id: string, action: 'accept' | 'decline') => {
    try {
      await apiFetch(`/api/contacts/requests/${id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onContactsChanged();
      toast(action === 'accept' ? 'Contato adicionado.' : 'Solicitação recusada.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao responder solicitação.');
    }
  };

  const handleCancelSent = async (id: string) => {
    try {
      await apiFetch(`/api/contacts/requests/${id}`, { method: 'DELETE' });
      onContactsChanged();
      toast('Solicitação cancelada.');
    } catch {
      setError('Erro ao cancelar solicitação.');
    }
  };

  const handleToggleFavorite = async (c: ContactItem) => {
    try {
      await apiFetch(`/api/contacts/${c.user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isFavorite: !c.isFavorite }),
      });
      onContactsChanged();
    } catch {
      // ignore
    }
  };

  const handleRemoveContact = async (userId: string) => {
    try {
      await apiFetch(`/api/contacts/${userId}`, { method: 'DELETE' });
      onContactsChanged();
      toast('Contato removido.');
    } catch {
      setError('Não foi possível remover contato.');
    }
  };

  const handleUnblock = async (userId: string) => {
    try {
      await apiFetch(`/api/blocks/${userId}`, { method: 'DELETE' });
      onContactsChanged();
      toast('Usuário desbloqueado.');
    } catch {
      setError('Não foi possível desbloquear.');
    }
  };

  const runSyncEntries = async (entries: SyncEntry[]) => {
    if (entries.length === 0) {
      setError('Nenhum e-mail, @usuário ou INCONID válido encontrado.');
      return;
    }
    setSyncBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ matched: SyncMatch[] }>('/api/contacts/sync', {
        method: 'POST',
        body: JSON.stringify({ entries }),
      });
      setSyncMatches(res.matched);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao sincronizar contatos.');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleNativePickerSync = async () => {
    const nav = navigator as Navigator & {
      contacts?: {
        select: (props: string[], opts?: { multiple?: boolean }) => Promise<Array<{ name?: string[]; email?: string[] }>>;
      };
    };
    if (!nav.contacts?.select) {
      setError('Seletor nativo disponível apenas em navegadores móveis compatíveis. Importe um arquivo .vcf/.csv ou cole abaixo.');
      return;
    }
    try {
      const picked = await nav.contacts.select(['name', 'email', 'tel'], { multiple: true });
      const entries: SyncEntry[] = [];
      for (const p of picked) {
        const name = p.name?.[0];
        for (const em of p.email || []) {
          if (em) entries.push({ name, email: em });
        }
      }
      await runSyncEntries(entries);
    } catch {
      setError('Permissão da agenda não concedida.');
    }
  };

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const entries = parseVcfOrCsvEntries(text);
    await runSyncEntries(entries);
  };

  const q = search.trim().toLowerCase();
  const visibleContacts = contacts.filter((c) => {
    if (filter === 'favorites' && !c.isFavorite) return false;
    if (!q) return true;
    return (
      c.user.displayName.toLowerCase().includes(q) ||
      c.user.inconId.toLowerCase().includes(q) ||
      (c.user.username || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex h-full flex-col bg-white text-black dark:bg-black dark:text-white">
      <header className="pt-safe sticky top-0 z-20 border-b border-black/[0.08] bg-white px-4 pb-3 pt-3.5 dark:border-white/[0.08] dark:bg-black">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight">{labels.contactsTitle}</h1>
          <button
            type="button"
            onClick={() => {
              setSyncMatches(null);
              setSyncOpen(true);
            }}
            className="flex min-h-[34px] items-center gap-1.5 rounded-full bg-[#F2F2F7] px-3 text-xs font-semibold text-black hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:text-white dark:hover:bg-[#2C2C2E]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Sincronizar</span>
          </button>
        </div>

        {/* Add by INCONID or @username */}
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            value={addInput}
            onChange={(e) => setAddInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddByInconIdOrUsername();
            }}
            placeholder="Adicionar por INC-XXXX-XX ou @usuário"
            className="font-mono-tabular min-h-[40px] flex-1 rounded-xl bg-[#F2F2F7] px-3.5 text-xs text-black placeholder-[#8E8E93] focus:outline-none dark:bg-[#1C1C1E] dark:text-white"
          />
          <button
            type="button"
            disabled={adding || !addInput.trim()}
            onClick={handleAddByInconIdOrUsername}
            className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-black px-3.5 text-xs font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-black"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Conectar</span>
          </button>
        </div>

        {/* Filter Search + Tabs */}
        <div className="relative mt-2.5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E8E93]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar lista de contatos..."
            className="min-h-[36px] w-full rounded-xl bg-[#F2F2F7] pl-9 pr-8 text-xs text-black placeholder-[#8E8E93] focus:outline-none dark:bg-[#1C1C1E] dark:text-white"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Limpar filtro"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E8E93]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="mt-2.5 grid grid-cols-4 gap-1 rounded-xl bg-[#F2F2F7] p-1 dark:bg-[#1C1C1E]">
          {[
            { id: 'all', label: `Todos (${contacts.length})` },
            { id: 'favorites', label: 'Favoritos' },
            { id: 'requests', label: `Pedidos${incomingRequests.length ? ` (${incomingRequests.length})` : ''}` },
            { id: 'blocked', label: `Bloq. (${blockedUsers.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`min-h-[32px] rounded-lg px-1 text-[11px] font-semibold transition-colors ${
                filter === tab.id
                  ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                  : 'text-[#8E8E93]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-28 pt-4 lg:pb-6">
        {feedback && (
          <div className="rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-xs font-medium text-black dark:bg-[#1C1C1E] dark:text-white">
            {feedback}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/10 px-4 py-2.5 text-xs text-[#FF453A]">
            {error}
          </div>
        )}

        {(filter === 'all' || filter === 'favorites') && (
          visibleContacts.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]">
                <Users className="h-5 w-5 text-[#8E8E93]" />
              </div>
              <p className="text-[15px] font-semibold">
                {filter === 'favorites' ? 'Nenhum contato favorito' : 'Nenhum contato encontrado'}
              </p>
              <p className="mt-1 max-w-xs text-xs text-[#8E8E93]">
                Adicione pessoas pelo INCONID exclusivo ou sincronize sua lista autorizada.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.06] bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              {visibleContacts.map((c) => (
                <div key={c.user.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => (onOpenUserProfile ? onOpenUserProfile(c.user.id) : onStartDirectChat(c.user.id))}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Avatar src={c.user.avatarUrl} name={c.user.displayName} size="sm" isOnline={c.user.isOnline} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{c.user.displayName}</p>
                      <p className="font-mono-tabular truncate text-[11px] text-[#8E8E93]">
                        {c.user.username ? `@${c.user.username} · ` : ''}
                        {c.user.inconId}
                      </p>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onStartDirectChat(c.user.id)}
                      aria-label={`Conversar com ${c.user.displayName}`}
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F2F2F7] text-black hover:bg-[#E5E5EA] dark:bg-[#2C2C2E] dark:text-white"
                    >
                      <MessageCircle className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleFavorite(c)}
                      aria-label="Favoritar contato"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-[#8E8E93] hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Star
                        className={`h-4 w-4 ${c.isFavorite ? 'fill-black text-black dark:fill-white dark:text-white' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveContact(c.user.id)}
                      aria-label={`Remover ${c.user.displayName}`}
                      className="flex h-9 w-9 items-center justify-center rounded-full text-[#8E8E93] hover:text-[#FF453A]"
                    >
                      <UserX className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {filter === 'requests' && (
          <div className="space-y-4">
            <section className="rounded-2xl border border-black/[0.06] bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <h2 className="mb-2.5 text-xs font-semibold text-[#8E8E93]">
                Solicitações recebidas ({incomingRequests.length})
              </h2>
              {incomingRequests.length === 0 ? (
                <p className="py-3 text-center text-xs text-[#8E8E93]">Nenhuma solicitação recebida.</p>
              ) : (
                <div className="space-y-2">
                  {incomingRequests.map((req) => (
                    <div key={req.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3 py-2.5 dark:bg-[#2C2C2E]">
                      <button
                        type="button"
                        onClick={() => onOpenUserProfile?.(req.sender.id)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <Avatar src={req.sender.avatarUrl} name={req.sender.displayName} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{req.sender.displayName}</p>
                          <p className="font-mono-tabular text-[11px] text-[#8E8E93]">{req.sender.inconId}</p>
                        </div>
                      </button>
                      <div className="flex shrink-0 gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleRespondRequest(req.id, 'accept')}
                          className="rounded-lg bg-black px-2.5 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
                        >
                          Aceitar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRespondRequest(req.id, 'decline')}
                          className="rounded-lg bg-black/10 px-2.5 py-1.5 text-xs dark:bg-white/10"
                        >
                          Recusar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-black/[0.06] bg-white p-4 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <h2 className="mb-2.5 text-xs font-semibold text-[#8E8E93]">
                Convites enviados ({sentRequests.length})
              </h2>
              {sentRequests.length === 0 ? (
                <p className="py-3 text-center text-xs text-[#8E8E93]">Nenhum convite pendente enviado.</p>
              ) : (
                <div className="space-y-2">
                  {sentRequests.map((req) => (
                    <div key={req.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3 py-2.5 dark:bg-[#2C2C2E]">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar src={req.receiver.avatarUrl} name={req.receiver.displayName} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{req.receiver.displayName}</p>
                          <p className="font-mono-tabular flex items-center gap-1 text-[11px] text-[#8E8E93]">
                            <Clock className="h-3 w-3" />
                            <span>{req.receiver.inconId}</span>
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCancelSent(req.id)}
                        className="rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-xs font-semibold dark:border-white/10 dark:bg-[#1C1C1E]"
                      >
                        Cancelar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {filter === 'blocked' && (
          <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.06] bg-white dark:divide-white/[0.06] dark:border-white/[0.06] dark:bg-[#1C1C1E]">
            {blockedUsers.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-12 text-center">
                <ShieldBan className="mb-2 h-5 w-5 text-[#8E8E93]" />
                <p className="text-xs text-[#8E8E93]">Nenhum usuário bloqueado.</p>
              </div>
            ) : (
              blockedUsers.map((b) => (
                <div key={b.id} className="flex items-center justify-between px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar src={b.avatarUrl} name={b.displayName} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{b.displayName}</p>
                      <p className="font-mono-tabular text-[11px] text-[#8E8E93]">{b.inconId}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleUnblock(b.id)}
                    className="rounded-xl bg-[#F2F2F7] px-3 py-1.5 text-xs font-semibold text-black dark:bg-[#2C2C2E] dark:text-white"
                  >
                    Desbloquear
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Contact Sync Modal */}
      <AnimatePresence>
        {syncOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 sm:items-center"
            onClick={() => setSyncOpen(false)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="pb-safe flex max-h-[88vh] w-full max-w-md flex-col rounded-t-3xl border border-black/10 bg-white p-5 text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
            >
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-base font-semibold">Sincronizar contatos</h3>
                <button
                  type="button"
                  onClick={() => setSyncOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="mb-3 text-xs leading-relaxed text-[#8E8E93]">
                Encontre pessoas cadastradas no INCONCHAT selecionando sua agenda do aparelho, importando um arquivo `.vcf` / `.csv` ou colando e-mails / INCONIDs.
              </p>

              <input
                ref={fileInputRef}
                type="file"
                accept=".vcf,.csv,.txt,text/vcard,text/csv,text/plain"
                onChange={handleFileImport}
                className="hidden"
              />

              <div className="mb-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={handleNativePickerSync}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-black px-3 text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>Agenda do aparelho</span>
                </button>
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3 text-xs font-semibold text-black disabled:opacity-50 dark:bg-[#1C1C1E] dark:text-white"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Importar .vcf / .csv</span>
                </button>
              </div>

              <textarea
                rows={3}
                value={syncText}
                onChange={(e) => setSyncText(e.target.value)}
                placeholder="Ou cole e-mails, @usuários ou códigos INC-XXXX-XX separados por vírgula ou linha..."
                className="mb-2.5 w-full resize-none rounded-xl bg-[#F2F2F7] p-3 text-xs text-black placeholder-[#8E8E93] focus:outline-none dark:bg-[#1C1C1E] dark:text-white"
              />

              <button
                type="button"
                disabled={syncBusy || !syncText.trim()}
                onClick={() => runSyncEntries(parseVcfOrCsvEntries(syncText))}
                className="mb-3 min-h-[40px] w-full rounded-xl border border-black/15 bg-black/5 text-xs font-semibold disabled:opacity-40 dark:border-white/15 dark:bg-[#2C2C2E]"
              >
                {syncBusy ? 'Verificando...' : 'Buscar correspondências'}
              </button>

              {syncMatches && (
                <div className="flex-1 space-y-2 overflow-y-auto border-t border-black/[0.06] pt-3 dark:border-white/[0.06]">
                  <p className="text-xs font-semibold text-[#8E8E93]">
                    {syncMatches.length} {syncMatches.length === 1 ? 'usuário encontrado' : 'usuários encontrados'}
                  </p>
                  {syncMatches.length === 0 ? (
                    <p className="py-4 text-center text-xs text-[#8E8E93]">
                      Nenhum usuário do INCONCHAT corresponde aos dados fornecidos.
                    </p>
                  ) : (
                    syncMatches.map((m) => (
                      <div
                        key={m.user.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3 py-2 dark:bg-[#1C1C1E]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar src={m.user.avatarUrl} name={m.user.displayName} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold">{m.user.displayName}</p>
                            <p className="font-mono-tabular truncate text-[11px] text-[#8E8E93]">{m.user.inconId}</p>
                          </div>
                        </div>
                        {m.isAlreadyContact ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSyncOpen(false);
                              onStartDirectChat(m.user.id);
                            }}
                            className="flex items-center gap-1 rounded-lg bg-black px-2.5 py-1.5 text-[11px] font-semibold text-white dark:bg-white dark:text-black"
                          >
                            <Check className="h-3 w-3" />
                            <span>Conversar</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch('/api/contacts/request', {
                                method: 'POST',
                                body: JSON.stringify({ targetUserId: m.user.id }),
                              });
                              onContactsChanged();
                              toast(`Convite enviado para ${m.user.displayName}.`);
                            }}
                            className="rounded-lg bg-black px-2.5 py-1.5 text-[11px] font-semibold text-white dark:bg-white dark:text-black"
                          >
                            Adicionar
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
