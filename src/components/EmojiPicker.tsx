import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import type { Emoji as EmojibaseEntry } from 'emojibase';
import {
  Clock,
  Coffee,
  Dog,
  Flag,
  Gamepad2,
  Heart,
  Lightbulb,
  Plane,
  Search,
  Smile,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { IosEmoji } from '../lib/iosEmoji';

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose?: () => void;
  title?: string;
}

interface ParsedEmojiItem {
  char: string;
  label: string;
  searchKey: string;
  group: number;
  version: number;
  skins?: Record<number, string>;
}

const RECENT_EMOJIS_KEY = 'inconchat_recent_emojis';
const DEFAULT_RECENT = ['❤️', '👍', '😂', '🔥', '🥹', '🫶', '✨', '😎', '🫩', '🩵', '🫨', '🚀'];

const SKIN_TONES = [
  { tone: 0, label: 'Padrão', swatch: '#FFCC22' },
  { tone: 1, label: 'Claro', swatch: '#FADAC1' },
  { tone: 2, label: 'Médio-claro', swatch: '#E2B896' },
  { tone: 3, label: 'Médio', swatch: '#C68C63' },
  { tone: 4, label: 'Médio-escuro', swatch: '#9A643D' },
  { tone: 5, label: 'Escuro', swatch: '#593A27' },
] as const;

const CATEGORY_TABS: Array<{ id: string; group?: number; label: string; icon: typeof Smile }> = [
  { id: 'recent', label: 'Recentes', icon: Clock },
  { id: 'ios26', label: 'Novos iOS 26', icon: Sparkles },
  { id: '0', group: 0, label: 'Rostos', icon: Smile },
  { id: '1', group: 1, label: 'Pessoas', icon: Users },
  { id: '3', group: 3, label: 'Natureza', icon: Dog },
  { id: '4', group: 4, label: 'Comidas', icon: Coffee },
  { id: '5', group: 5, label: 'Viagens', icon: Plane },
  { id: '6', group: 6, label: 'Atividades', icon: Gamepad2 },
  { id: '7', group: 7, label: 'Objetos', icon: Lightbulb },
  { id: '8', group: 8, label: 'Símbolos', icon: Heart },
  { id: '9', group: 9, label: 'Bandeiras', icon: Flag },
];

function normalizeQuery(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

let cachedDataset: ParsedEmojiItem[] | null = null;
let loadingDatasetPromise: Promise<ParsedEmojiItem[]> | null = null;

async function loadFullIosEmojiDataset(): Promise<ParsedEmojiItem[]> {
  if (cachedDataset) return cachedDataset;
  if (!loadingDatasetPromise) {
    loadingDatasetPromise = import('emojibase-data/pt/data.json').then((mod) => {
      const raw = (mod.default || []) as EmojibaseEntry[];
      const parsed: ParsedEmojiItem[] = [];
      for (const entry of raw) {
        if (entry.group === undefined || entry.group === 2 || !entry.emoji) continue;
        let skins: Record<number, string> | undefined;
        if (Array.isArray(entry.skins) && entry.skins.length > 0) {
          skins = {};
          for (const sk of entry.skins) {
            if (typeof sk.tone === 'number' && sk.emoji) {
              skins[sk.tone] = sk.emoji;
            }
          }
        }
        const tagsStr = Array.isArray(entry.tags) ? entry.tags.join(' ') : '';
        const extraTag = entry.version >= 15.1 ? ' ios 26 novo' : '';
        parsed.push({
          char: entry.emoji,
          label: entry.label || '',
          searchKey: normalizeQuery(`${entry.label || ''} ${tagsStr}${extraTag}`),
          group: entry.group,
          version: Number(entry.version || 0),
          skins,
        });
      }
      cachedDataset = parsed;
      return parsed;
    });
  }
  return loadingDatasetPromise;
}

function loadRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_EMOJIS_KEY);
    if (!raw) return DEFAULT_RECENT;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((s): s is string => typeof s === 'string').slice(0, 32);
    }
  } catch {
    // ignore
  }
  return DEFAULT_RECENT;
}

export function EmojiPicker({ onSelect, onClose, title }: EmojiPickerProps) {
  const [dataset, setDataset] = useState<ParsedEmojiItem[] | null>(cachedDataset);
  const [activeCat, setActiveCat] = useState<string>('0');
  const [query, setQuery] = useState('');
  const [skinTone, setSkinTone] = useState<number>(0);
  const [recent, setRecent] = useState<string[]>(loadRecentEmojis);

  useEffect(() => {
    if (cachedDataset) return;
    let cancelled = false;
    loadFullIosEmojiDataset()
      .then((items) => {
        if (!cancelled) setDataset(items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const resolveChar = (item: ParsedEmojiItem): string => {
    if (skinTone > 0 && item.skins && item.skins[skinTone]) {
      return item.skins[skinTone];
    }
    return item.char;
  };

  const searchResults = useMemo(() => {
    const q = normalizeQuery(query);
    if (!q || !dataset) return null;
    const matches: Array<{ char: string; label: string }> = [];
    for (const item of dataset) {
      if (item.searchKey.includes(q) || item.char === q) {
        matches.push({ char: resolveChar(item), label: item.label });
        if (matches.length >= 160) break;
      }
    }
    return matches;
  }, [dataset, query, skinTone]);

  const categoryItems = useMemo(() => {
    if (activeCat === 'recent') {
      return recent.map((char) => ({ char, label: 'Recente' }));
    }
    if (!dataset) return [];
    if (activeCat === 'ios26') {
      return dataset
        .filter((item) => item.version >= 15.1)
        .map((item) => ({ char: resolveChar(item), label: item.label }));
    }
    const groupNum = Number(activeCat);
    return dataset
      .filter((item) => item.group === groupNum)
      .map((item) => ({ char: resolveChar(item), label: item.label }));
  }, [activeCat, dataset, recent, skinTone]);

  const activeCategoryLabel =
    CATEGORY_TABS.find((c) => c.id === activeCat)?.label || 'Emojis';

  const handlePick = (char: string) => {
    const next = [char, ...recent.filter((x) => x !== char)].slice(0, 32);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    onSelect(char);
  };

  const visibleItems = searchResults || categoryItems;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
      className="rounded-2xl border border-black/10 bg-[#F2F2F7] p-2.5 text-black shadow-2xl dark:border-white/10 dark:bg-[#1C1C1E] dark:text-white"
    >
      {title && (
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-xs font-semibold tracking-tight">{title}</span>
        </div>
      )}
      <div className="mb-2 flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E8E93]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar todos os emojis iOS 26..."
            className="h-8 w-full rounded-xl bg-black/5 pl-8 pr-3 text-xs text-black placeholder-[#8E8E93] focus:outline-none dark:bg-[#2C2C2E] dark:text-white"
          />
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar teclado de emojis"
            className="flex h-8 w-8 items-center justify-center rounded-xl bg-black/5 text-[#8E8E93] dark:bg-[#2C2C2E]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Category tabs */}
      {!searchResults && (
        <div className="mb-2 flex items-center gap-0.5 overflow-x-auto border-b border-black/5 pb-1.5 no-scrollbar dark:border-white/[0.06]">
          {CATEGORY_TABS.map((cat) => {
            const Icon = cat.icon;
            const active = activeCat === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCat(cat.id)}
                title={cat.label}
                aria-label={cat.label}
                className={`flex h-8 min-w-[30px] flex-1 items-center justify-center rounded-lg transition-colors ${
                  active ? 'bg-black text-white dark:bg-white dark:text-black' : 'text-[#8E8E93]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>
      )}

      {/* Skin Tone Bar + Active Category Label */}
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-[11px] font-medium text-[#8E8E93]">
          {searchResults
            ? `${searchResults.length} resultado${searchResults.length === 1 ? '' : 's'}`
            : activeCategoryLabel}
        </span>
        <div className="flex items-center gap-1.5">
          {SKIN_TONES.map((tone) => {
            const selected = skinTone === tone.tone;
            return (
              <button
                key={tone.tone}
                type="button"
                onClick={() => setSkinTone(tone.tone)}
                aria-label={tone.label}
                title={tone.label}
                style={{ backgroundColor: tone.swatch }}
                className={`h-4 w-4 rounded-full transition-transform ${
                  selected ? 'scale-110 ring-2 ring-black ring-offset-1 dark:ring-white' : 'opacity-80 hover:opacity-100'
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Complete Emoji Grid */}
      <div className="grid max-h-56 grid-cols-8 gap-1 overflow-y-auto py-1">
        {!dataset && activeCat !== 'recent' ? (
          <p className="col-span-8 py-8 text-center text-xs text-[#8E8E93]">
            Carregando coleção completa de emojis iOS 26...
          </p>
        ) : (
          visibleItems.map((item, i) => (
            <button
              key={`${item.char}-${i}`}
              type="button"
              title={item.label}
              onClick={() => handlePick(item.char)}
              className="flex h-9 items-center justify-center rounded-xl p-1 transition-transform active:scale-90 hover:bg-black/5 dark:hover:bg-white/10"
            >
              <IosEmoji char={item.char} size={26} />
            </button>
          ))
        )}
        {searchResults && searchResults.length === 0 && (
          <p className="col-span-8 py-6 text-center text-xs text-[#8E8E93]">Nenhum emoji encontrado.</p>
        )}
      </div>
    </motion.div>
  );
}
