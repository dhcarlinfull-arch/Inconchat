import { useState } from 'react';
import { motion } from 'motion/react';
import { Check, Smile, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { UserProfile } from '../types.ts';
import { EmojiPicker } from './EmojiPicker.tsx';
import { IosEmoji } from '../lib/iosEmoji.tsx';

interface StatusEmojiModalProps {
  currentEmoji: string | null | undefined;
  currentText: string | null | undefined;
  onUpdated: (user: UserProfile) => void;
  onClose: () => void;
}

const STATUS_PRESETS = [
  { emoji: '🟢', text: 'Disponível' },
  { emoji: '💼', text: 'No trabalho' },
  { emoji: '🌙', text: 'Modo foco' },
  { emoji: '🎧', text: 'Ouvindo música' },
  { emoji: '☕', text: 'Pausa para café' },
  { emoji: '✈️', text: 'Em viagem' },
  { emoji: '🏋️', text: 'Treinando' },
  { emoji: '🫧', text: 'Sem pressa' },
];

export function StatusEmojiModal({
  currentEmoji,
  currentText,
  onUpdated,
  onClose,
}: StatusEmojiModalProps) {
  const [emoji, setEmoji] = useState(currentEmoji || '🟢');
  const [text, setText] = useState(currentText || '');
  const [showPicker, setShowPicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (nextEmoji: string | null, nextText: string | null) => {
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          statusEmoji: nextEmoji,
          statusText: nextText,
        }),
      });
      onUpdated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar status.');
    } finally {
      setSaving(false);
    }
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
        className="pb-safe w-full max-w-md overflow-hidden rounded-t-3xl border border-black/10 bg-white text-black shadow-2xl dark:border-white/[0.1] dark:bg-[#101010] dark:text-white sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.08] px-5 py-4 dark:border-white/[0.08]">
          <h3 className="text-base font-semibold">Status com emoji</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F2F2F7] text-[#8E8E93] dark:bg-[#1C1C1E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {error && <p className="text-xs text-[#FF453A]">{error}</p>}

          {/* Current Input */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowPicker((v) => !v)}
              aria-label="Escolher emoji do status"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-black/10 bg-[#F2F2F7] text-2xl transition-transform active:scale-95 dark:border-white/[0.1] dark:bg-[#1C1C1E]"
            >
              {emoji ? <IosEmoji char={emoji} size={26} /> : <Smile className="h-5 w-5 text-[#8E8E93]" />}
            </button>
            <input
              type="text"
              maxLength={60}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Como você está agora?"
              className="min-h-[48px] flex-1 rounded-2xl border border-black/10 bg-[#F2F2F7] px-3.5 text-sm text-black placeholder-[#8E8E93] focus:border-black focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-white dark:focus:border-white"
            />
          </div>

          {showPicker && (
            <EmojiPicker
              onSelect={(selected) => {
                setEmoji(selected);
                setShowPicker(false);
              }}
              onClose={() => setShowPicker(false)}
            />
          )}

          {/* Quick Presets */}
          <div>
            <p className="mb-2 text-xs font-medium text-[#8E8E93]">Sugestões rápidas</p>
            <div className="grid grid-cols-2 gap-2">
              {STATUS_PRESETS.map((preset) => (
                <button
                  key={preset.text}
                  type="button"
                  onClick={() => {
                    setEmoji(preset.emoji);
                    setText(preset.text);
                  }}
                  className="flex min-h-[42px] items-center gap-2 rounded-xl bg-[#F2F2F7] px-3 text-left text-xs font-medium hover:bg-[#E5E5EA] dark:bg-[#1C1C1E] dark:hover:bg-[#2C2C2E]"
                >
                  <IosEmoji char={preset.emoji} size={18} />
                  <span className="truncate">{preset.text}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-2 pt-1">
            {(currentEmoji || currentText) && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(null, null)}
                className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl bg-[#F2F2F7] px-4 text-xs font-semibold text-[#FF453A] dark:bg-[#1C1C1E]"
              >
                <Trash2 className="h-4 w-4" />
                <span>Limpar</span>
              </button>
            )}
            <button
              type="button"
              disabled={saving || (!emoji && !text.trim())}
              onClick={() => handleSave(emoji || null, text.trim() || null)}
              className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-2xl bg-black text-sm font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
            >
              <Check className="h-4 w-4" />
              <span>{saving ? 'Salvando...' : 'Salvar status'}</span>
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
