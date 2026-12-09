import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowUpDown,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  Music,
  Play,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatConversationDate, formatFileSize } from '../lib/format.ts';
import { fetchAuthorizedMediaUrl, useAuthorizedMediaUrl } from '../lib/media.ts';
import { shareContent } from '../lib/nativeBridge.ts';
import type { ConversationMediaGallery, MessageItem } from '../types.ts';

interface ConversationMediaModalProps {
  conversationId: string;
  conversationTitle: string;
  currentUserId: string;
  isGroupAdminOrOwner?: boolean;
  onClose: () => void;
  onOpenLightbox: (media: { url: string; type: 'image' | 'video'; name?: string | null }) => void;
  onOpenDocument: (file: { url: string; mime?: string | null; name?: string | null; size?: number | null }) => void;
  onMediaDeleted?: () => void;
}

function AuthorizedThumb({
  url,
  type,
  alt,
  onClick,
}: {
  url: string;
  type: 'image' | 'video';
  alt: string;
  onClick: () => void;
}) {
  const { resolvedUrl, failed } = useAuthorizedMediaUrl(url);
  const [renderFailed, setRenderFailed] = useState(false);

  if (failed || renderFailed) {
    return (
      <div className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl bg-[#F2F2F7] px-2 text-center text-[11px] text-[#8E8E93] dark:bg-[#1C1C1E]">
        <ImageIcon className="h-5 w-5 opacity-70" />
        <span>Mídia indisponível</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="relative aspect-square w-full overflow-hidden rounded-xl bg-[#F2F2F7] dark:bg-[#1C1C1E]"
    >
      {resolvedUrl ? (
        type === 'video' ? (
          <>
            <video
              src={resolvedUrl}
              muted
              playsInline
              preload="metadata"
              onError={() => setRenderFailed(true)}
              className="h-full w-full object-cover"
            />
            <span className="absolute inset-0 flex items-center justify-center bg-black/25">
              <Play className="h-6 w-6 fill-white text-white" />
            </span>
          </>
        ) : (
          <img
            src={resolvedUrl}
            alt={alt}
            onError={() => setRenderFailed(true)}
            className="h-full w-full object-cover"
          />
        )
      ) : (
        <span className="flex h-full w-full items-center justify-center text-[#8E8E93]">
          <ImageIcon className="h-5 w-5" />
        </span>
      )}
    </button>
  );
}

function AuthorizedAudioRow({
  item,
  canDeleteEveryone,
  onDownload,
  onShare,
  onDelete,
}: {
  item: MessageItem;
  canDeleteEveryone: boolean;
  onDownload: () => void;
  onShare: () => void;
  onDelete: (scope: 'me' | 'everyone') => void;
}) {
  const { resolvedUrl, failed } = useAuthorizedMediaUrl(item.mediaUrl);
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="space-y-2 rounded-2xl border border-black/[0.06] bg-[#F2F2F7]/60 p-3 dark:border-white/[0.06] dark:bg-[#1C1C1E]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black text-white dark:bg-white dark:text-black">
            <Music className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold">{item.mediaName || 'Mensagem de áudio'}</p>
            <p className="font-mono-tabular text-[11px] text-[#8E8E93]">
              {item.senderName} · {formatFileSize(item.mediaSize)} · {formatConversationDate(item.createdAt)}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onDownload}
            aria-label="Baixar áudio"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onShare}
            aria-label="Compartilhar áudio"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white"
          >
            <Share2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setConfirming((v) => !v)}
            aria-label="Excluir áudio"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF453A]/15 text-[#FF453A]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {failed ? (
        <p className="text-xs text-[#8E8E93]">Áudio indisponível ou expirado.</p>
      ) : resolvedUrl ? (
        <audio src={resolvedUrl} controls preload="metadata" className="h-9 w-full" />
      ) : (
        <p className="text-[11px] text-[#8E8E93]">Carregando áudio...</p>
      )}

      {confirming && (
        <div className="flex items-center justify-end gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="rounded-lg bg-black/10 px-2.5 py-1 text-[11px] font-medium dark:bg-white/10"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => onDelete('me')}
            className="rounded-lg bg-[#FF453A]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FF453A]"
          >
            Para mim
          </button>
          {canDeleteEveryone && (
            <button
              type="button"
              onClick={() => onDelete('everyone')}
              className="rounded-lg bg-[#FF453A] px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              Para todos
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function ConversationMediaModal({
  conversationId,
  conversationTitle,
  currentUserId,
  isGroupAdminOrOwner = false,
  onClose,
  onOpenLightbox,
  onOpenDocument,
  onMediaDeleted,
}: ConversationMediaModalProps) {
  const [tab, setTab] = useState<'media' | 'audios' | 'files' | 'links'>('media');
  const [gallery, setGallery] = useState<ConversationMediaGallery | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadGallery = useCallback(() => {
    setLoading(true);
    apiFetch<ConversationMediaGallery>(`/api/conversations/${conversationId}/media`)
      .then((res) =>
        setGallery({
          media: res.media || [],
          audios: res.audios || [],
          files: res.files || [],
          links: res.links || [],
        })
      )
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [conversationId]);

  useEffect(() => {
    loadGallery();
  }, [loadGallery]);

  const showTempNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2200);
  };

  const canDeleteForEveryone = (item: MessageItem) => {
    if (item.isDeleted) return false;
    if (isGroupAdminOrOwner) return true;
    if (item.senderId !== currentUserId) return false;
    return Date.now() - new Date(item.createdAt).getTime() <= 48 * 60 * 60 * 1000;
  };

  const handleDownloadMedia = async (item: MessageItem) => {
    if (!item.mediaUrl) return;
    try {
      const resolved = await fetchAuthorizedMediaUrl(item.mediaUrl);
      const a = document.createElement('a');
      a.href = resolved;
      a.download = item.mediaName || `inconchat-${item.type}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showTempNotice('Download iniciado.');
    } catch {
      showTempNotice('Não foi possível baixar o arquivo.');
    }
  };

  const handleShareMedia = async (item: MessageItem) => {
    const shareTitle = item.mediaName || conversationTitle;
    const shareText = item.content || `Arquivo de ${conversationTitle}`;
    await shareContent({
      title: shareTitle,
      text: shareText,
      url: item.mediaUrl ? `${window.location.origin}${item.mediaUrl}` : undefined,
    });
    showTempNotice('Opções de compartilhamento abertas.');
  };

  const handleDeleteMedia = async (msgId: string, scope: 'me' | 'everyone') => {
    try {
      await apiFetch(`/api/messages/${msgId}?scope=${scope}`, { method: 'DELETE' });
      setDeleteConfirmId(null);
      loadGallery();
      onMediaDeleted?.();
      showTempNotice(scope === 'everyone' ? 'Mídia excluída para todos.' : 'Mídia removida para você.');
    } catch (err) {
      showTempNotice(err instanceof Error ? err.message : 'Erro ao excluir mídia.');
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const sortByDate = useCallback(
    <T extends { createdAt: string }>(items: T[]) => {
      const copy = [...items];
      copy.sort((a, b) =>
        sortOrder === 'newest'
          ? b.createdAt.localeCompare(a.createdAt)
          : a.createdAt.localeCompare(b.createdAt)
      );
      return copy;
    },
    [sortOrder]
  );

  const filteredMedia = useMemo(() => {
    const list = gallery?.media || [];
    const filtered = normalizedQuery
      ? list.filter(
          (m) =>
            (m.mediaName || '').toLowerCase().includes(normalizedQuery) ||
            (m.content || '').toLowerCase().includes(normalizedQuery) ||
            m.senderName.toLowerCase().includes(normalizedQuery)
        )
      : list;
    return sortByDate(filtered);
  }, [gallery?.media, normalizedQuery, sortByDate]);

  const filteredAudios = useMemo(() => {
    const list = gallery?.audios || [];
    const filtered = normalizedQuery
      ? list.filter(
          (a) =>
            (a.mediaName || '').toLowerCase().includes(normalizedQuery) ||
            a.senderName.toLowerCase().includes(normalizedQuery)
        )
      : list;
    return sortByDate(filtered);
  }, [gallery?.audios, normalizedQuery, sortByDate]);

  const filteredFiles = useMemo(() => {
    const list = gallery?.files || [];
    const filtered = normalizedQuery
      ? list.filter(
          (f) =>
            (f.mediaName || '').toLowerCase().includes(normalizedQuery) ||
            f.senderName.toLowerCase().includes(normalizedQuery)
        )
      : list;
    return sortByDate(filtered);
  }, [gallery?.files, normalizedQuery, sortByDate]);

  const filteredLinks = useMemo(() => {
    const list = gallery?.links || [];
    const filtered = normalizedQuery
      ? list.filter(
          (l) =>
            l.url.toLowerCase().includes(normalizedQuery) ||
            l.snippet.toLowerCase().includes(normalizedQuery) ||
            l.senderName.toLowerCase().includes(normalizedQuery)
        )
      : list;
    return sortByDate(filtered);
  }, [gallery?.links, normalizedQuery, sortByDate]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 36, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 24, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
        onClick={(e) => e.stopPropagation()}
        className="pb-safe flex h-[86vh] w-full max-w-lg flex-col rounded-t-3xl border border-black/10 bg-white p-5 text-black dark:border-white/[0.08] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">Central de Mídias e Arquivos</h2>
            <p className="truncate text-xs text-[#8E8E93]">{conversationTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar galeria"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#F2F2F7] dark:bg-[#1C1C1E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-3 grid grid-cols-4 gap-1 rounded-xl bg-[#F2F2F7] p-1 dark:bg-[#1C1C1E]">
          {[
            { id: 'media', label: `Mídias (${gallery?.media.length ?? 0})` },
            { id: 'audios', label: `Áudios (${gallery?.audios.length ?? 0})` },
            { id: 'files', label: `Docs (${gallery?.files.length ?? 0})` },
            { id: 'links', label: `Links (${gallery?.links.length ?? 0})` },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id as typeof tab);
                setDeleteConfirmId(null);
              }}
              className={`min-h-[34px] rounded-lg px-1.5 text-[11px] font-semibold transition-colors ${
                tab === item.id
                  ? 'bg-white text-black shadow-sm dark:bg-[#2C2C2E] dark:text-white'
                  : 'text-[#8E8E93]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Search & Sort Controls */}
        <div className="mb-3 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E8E93]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por nome, autor ou link..."
              className="min-h-[38px] w-full rounded-xl bg-[#F2F2F7] pl-8 pr-3 text-xs text-black placeholder-[#8E8E93] focus:outline-none dark:bg-[#1C1C1E] dark:text-white"
            />
          </div>
          <button
            type="button"
            onClick={() => setSortOrder((o) => (o === 'newest' ? 'oldest' : 'newest'))}
            className="flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3 text-[11px] font-semibold text-black dark:bg-[#1C1C1E] dark:text-white"
          >
            <ArrowUpDown className="h-3.5 w-3.5" />
            <span>{sortOrder === 'newest' ? 'Recentes' : 'Antigos'}</span>
          </button>
        </div>

        {notice && (
          <p className="mb-2.5 rounded-xl bg-black/5 px-3 py-1.5 text-center text-xs font-medium dark:bg-white/10">
            {notice}
          </p>
        )}

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <p className="py-12 text-center text-xs text-[#8E8E93]">Carregando itens da conversa...</p>
          ) : tab === 'media' ? (
            filteredMedia.length === 0 ? (
              <div className="py-14 text-center text-xs text-[#8E8E93]">
                {normalizedQuery ? 'Nenhuma mídia encontrada para esta busca.' : 'Nenhuma foto, vídeo ou GIF compartilhado.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                {filteredMedia.map(
                  (m) =>
                    m.mediaUrl && (
                      <div
                        key={m.id}
                        className="flex flex-col overflow-hidden rounded-2xl border border-black/[0.06] bg-[#F2F2F7]/50 p-1.5 dark:border-white/[0.06] dark:bg-[#1C1C1E]/60"
                      >
                        <div className="relative">
                          <AuthorizedThumb
                            url={m.mediaUrl}
                            type={m.type === 'video' ? 'video' : 'image'}
                            alt={m.mediaName || 'Mídia'}
                            onClick={() => {
                              onClose();
                              onOpenLightbox({
                                url: m.mediaUrl!,
                                type: m.type === 'video' ? 'video' : 'image',
                                name: m.mediaName,
                              });
                            }}
                          />
                          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">
                            {m.type === 'video' ? 'Vídeo' : m.type === 'gif' ? 'GIF' : 'Foto'}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-1 px-1">
                          <span className="truncate text-[10px] text-[#8E8E93]">
                            {formatConversationDate(m.createdAt)}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDownloadMedia(m)}
                              aria-label="Baixar mídia"
                              className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-black dark:bg-[#2C2C2E] dark:text-white"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleShareMedia(m)}
                              aria-label="Compartilhar mídia"
                              className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-black dark:bg-[#2C2C2E] dark:text-white"
                            >
                              <Share2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteConfirmId(deleteConfirmId === m.id ? null : m.id)}
                              aria-label="Excluir mídia"
                              className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FF453A]/15 text-[#FF453A]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        {deleteConfirmId === m.id && (
                          <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1 border-t border-black/[0.06] pt-1.5 dark:border-white/[0.06]">
                            <button
                              type="button"
                              onClick={() => void handleDeleteMedia(m.id, 'me')}
                              className="rounded-lg bg-[#FF453A]/15 px-2 py-1 text-[10px] font-semibold text-[#FF453A]"
                            >
                              Para mim
                            </button>
                            {canDeleteForEveryone(m) && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMedia(m.id, 'everyone')}
                                className="rounded-lg bg-[#FF453A] px-2 py-1 text-[10px] font-semibold text-white"
                              >
                                Para todos
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )
                )}
              </div>
            )
          ) : tab === 'audios' ? (
            filteredAudios.length === 0 ? (
              <div className="py-14 text-center text-xs text-[#8E8E93]">
                {normalizedQuery ? 'Nenhum áudio encontrado.' : 'Nenhuma mensagem de áudio nesta conversa.'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredAudios.map((a) => (
                  <AuthorizedAudioRow
                    key={a.id}
                    item={a}
                    canDeleteEveryone={canDeleteForEveryone(a)}
                    onDownload={() => void handleDownloadMedia(a)}
                    onShare={() => void handleShareMedia(a)}
                    onDelete={(scope) => void handleDeleteMedia(a.id, scope)}
                  />
                ))}
              </div>
            )
          ) : tab === 'files' ? (
            filteredFiles.length === 0 ? (
              <div className="py-14 text-center text-xs text-[#8E8E93]">
                {normalizedQuery ? 'Nenhum documento encontrado.' : 'Nenhum documento compartilhado.'}
              </div>
            ) : (
              <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.06] dark:divide-white/[0.06] dark:border-white/[0.06]">
                {filteredFiles.map((f) => (
                  <div key={f.id} className="px-3.5 py-2.5">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (!f.mediaUrl) return;
                          onClose();
                          onOpenDocument({
                            url: f.mediaUrl,
                            mime: f.mediaMime,
                            name: f.mediaName,
                            size: f.mediaSize,
                          });
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-black text-white dark:bg-white dark:text-black">
                          <FileText className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{f.mediaName || 'Documento'}</p>
                          <p className="font-mono-tabular text-[11px] text-[#8E8E93]">
                            {formatFileSize(f.mediaSize)} · {formatConversationDate(f.createdAt)}
                          </p>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDownloadMedia(f)}
                          aria-label="Baixar arquivo"
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F2F2F7] text-black dark:bg-[#1C1C1E] dark:text-white"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShareMedia(f)}
                          aria-label="Compartilhar arquivo"
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F2F2F7] text-black dark:bg-[#1C1C1E] dark:text-white"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(deleteConfirmId === f.id ? null : f.id)}
                          aria-label="Excluir arquivo"
                          className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FF453A]/15 text-[#FF453A]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {deleteConfirmId === f.id && (
                      <div className="mt-2 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmId(null)}
                          className="rounded-lg bg-black/10 px-2.5 py-1 text-[11px] dark:bg-white/10"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMedia(f.id, 'me')}
                          className="rounded-lg bg-[#FF453A]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FF453A]"
                        >
                          Para mim
                        </button>
                        {canDeleteForEveryone(f) && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteMedia(f.id, 'everyone')}
                            className="rounded-lg bg-[#FF453A] px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            Para todos
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : filteredLinks.length === 0 ? (
            <div className="py-14 text-center text-xs text-[#8E8E93]">
              {normalizedQuery ? 'Nenhum link encontrado.' : 'Nenhum link compartilhado nesta conversa.'}
            </div>
          ) : (
            <div className="divide-y divide-black/[0.06] overflow-hidden rounded-2xl border border-black/[0.06] dark:divide-white/[0.06] dark:border-white/[0.06]">
              {filteredLinks.map((lk, idx) => (
                <div key={`${lk.messageId}-${idx}`} className="flex items-start justify-between gap-3 px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <Link2 className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
                      <span className="truncate">{lk.url}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-[#8E8E93]">{lk.snippet}</p>
                    <p className="font-mono-tabular mt-1 text-[10px] text-[#8E8E93]">
                      {lk.senderName} · {formatConversationDate(lk.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        void shareContent({ title: lk.url, text: lk.snippet, url: lk.url });
                        showTempNotice('Opções de compartilhamento abertas.');
                      }}
                      aria-label="Compartilhar link"
                      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2F2F7] text-black dark:bg-[#1C1C1E] dark:text-white"
                    >
                      <Share2 className="h-4 w-4" />
                    </button>
                    {isSafeHttpUrl(lk.url) && (
                      <a
                        href={lk.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Abrir link"
                        className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F2F2F7] text-black dark:bg-[#1C1C1E] dark:text-white"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
