import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight, MapPin, Star, User, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatConversationDate, parseContactPayload, parseLocationPayload } from '../lib/format.ts';
import type { MessageItem } from '../types.ts';
import { IosEmojiText } from '../lib/iosEmoji.tsx';

interface StarredEntry {
  message: MessageItem;
  conversationTitle: string;
  starredAt: string;
}

interface StarredMessagesModalProps {
  onOpenConversation: (conversationId: string, messageId?: string) => void;
  onClose: () => void;
}

export function StarredMessagesModal({ onOpenConversation, onClose }: StarredMessagesModalProps) {
  const [items, setItems] = useState<StarredEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: StarredEntry[] }>('/api/messages/starred');
      setItems(res.items);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleUnstar = async (messageId: string) => {
    try {
      await apiFetch(`/api/messages/${messageId}/star`, { method: 'POST' });
      setItems((prev) => prev.filter((item) => item.message.id !== messageId));
    } catch {
      // ignore
    }
  };

  const renderSummary = (msg: MessageItem) => {
    if (msg.type === 'e2ee') return 'Mensagem criptografada (abra a conversa para ler)';
    if (msg.type === 'location') {
      const loc = parseLocationPayload(msg.content);
      return loc ? `Localização: ${loc.label}` : 'Localização compartilhada';
    }
    if (msg.type === 'contact') {
      const c = parseContactPayload(msg.content);
      return c ? `Contato: ${c.displayName} (${c.inconId})` : 'Cartão de contato';
    }
    if (msg.type === 'audio') return 'Mensagem de voz';
    if (msg.type === 'image') return msg.mediaName || 'Fotografia';
    if (msg.type === 'video') return msg.mediaName || 'Vídeo';
    if (msg.type === 'file') return msg.mediaName || 'Documento';
    if (msg.type === 'sticker') return `Figurinha ${msg.content}`;
    return msg.content;
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: 36, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 24, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
        className="pb-safe flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-black/10 bg-[#F2F2F7] text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.08] bg-white px-5 py-4 dark:border-white/[0.08] dark:bg-[#101010]">
          <div className="flex items-center gap-2">
            <Star className="h-4.5 w-4.5 fill-black text-black dark:fill-white dark:text-white" />
            <h3 className="text-base font-semibold">Mensagens favoritas</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] text-[#8E8E93] dark:bg-[#1C1C1E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
          {loading && <p className="py-10 text-center text-xs text-[#8E8E93]">Carregando favoritas...</p>}

          {!loading && items.length === 0 && (
            <div className="rounded-2xl border border-black/[0.06] bg-white px-6 py-12 text-center dark:border-white/[0.06] dark:bg-[#1C1C1E]">
              <Star className="mx-auto mb-2.5 h-6 w-6 text-[#8E8E93]" />
              <p className="text-sm font-semibold">Nenhuma mensagem favorita</p>
              <p className="mt-1 text-xs text-[#8E8E93]">
                Segure uma mensagem em qualquer conversa e toque em Favoritar para guardá-la aqui.
              </p>
            </div>
          )}

          {items.map(({ message, conversationTitle }) => (
            <div
              key={message.id}
              className="rounded-2xl border border-black/[0.06] bg-white p-3.5 dark:border-white/[0.06] dark:bg-[#1C1C1E]"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-[#636366] dark:text-[#98989F]">
                <span className="truncate font-semibold text-black dark:text-white">
                  {message.senderName} · {conversationTitle}
                </span>
                <span className="font-mono-tabular shrink-0">{formatConversationDate(message.createdAt)}</span>
              </div>

              <div className="flex items-start gap-2 text-sm">
                {message.type === 'location' && <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#636366] dark:text-[#98989F]" />}
                {message.type === 'contact' && <User className="mt-0.5 h-4 w-4 shrink-0 text-[#636366] dark:text-[#98989F]" />}
                <p className="line-clamp-3 flex-1 break-words text-[14px]">
                  <IosEmojiText text={renderSummary(message)} />
                </p>
              </div>

              <div className="mt-3 flex items-center justify-end gap-2 border-t border-black/[0.05] pt-2.5 dark:border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => handleUnstar(message.id)}
                  className="min-h-[34px] rounded-xl px-3 text-xs font-medium text-[#636366] hover:bg-black/5 dark:text-[#98989F] dark:hover:bg-white/10"
                >
                  Remover estrela
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenConversation(message.conversationId, message.id);
                    onClose();
                  }}
                  className="flex min-h-[34px] items-center gap-1 rounded-xl bg-black px-3 text-xs font-semibold text-white dark:bg-white dark:text-black"
                >
                  <span>Abrir chat</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </motion.div>
    </motion.div>
  );
}
