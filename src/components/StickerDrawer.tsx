import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Clock,
  Film,
  FolderPlus,
  Hand,
  Heart,
  ImagePlus,
  Loader2,
  Plus,
  Search,
  Send,
  Smile,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, uploadFileWithProgress } from '../lib/api.ts';
import { useAuthorizedMediaUrl } from '../lib/media.ts';
import type { StickerItem, StickerPackItem } from '../types.ts';
import { IosEmoji } from '../lib/iosEmoji.tsx';

export interface StickerSelectPayload {
  kind: 'emoji' | 'image' | 'gif';
  content: string;
  mediaUrl?: string | null;
  label?: string;
}

interface StickerDrawerProps {
  onSelectSticker: (payload: StickerSelectPayload) => void;
  onClose?: () => void;
}

const RECENT_STORAGE_KEY = 'inconchat_recent_stickers';
const DEFAULT_RECENT = ['😎', '🫶', '🔥', '😂', '✨', '👍', '🖤', '🚀'];

const EMOJI_STICKER_PACKS = [
  {
    id: 'expressions',
    label: 'Expressões',
    icon: Smile,
    stickers: ['😎', '🥹', '😂', '🫶', '🔥', '🤯', '🥳', '🫡', '🫣', '🫠', '😴', '🤔', '😭', '🤩', '😏', '🫩'],
  },
  {
    id: 'gestures',
    label: 'Gestos',
    icon: Hand,
    stickers: ['👍', '👏', '🙌', '🤝', '🙏', '✌️', '🤞', '💪', '👌', '🤙', '🫰', '✋', '👋', '👀', '💯', '⚡'],
  },
  {
    id: 'lifestyle',
    label: 'Estilo',
    icon: Sparkles,
    stickers: ['🚀', '✨', '🖤', '🤍', '🩶', '🎧', '☕', '🍕', '🎉', '🏆', '🎯', '📍', '🌙', '☀️', '📸', '🫟'],
  },
  {
    id: 'love',
    label: 'Afeto',
    icon: Heart,
    stickers: ['❤️', '🩷', '🩵', '❤️‍🔥', '😘', '🥰', '😍', '💐', '🌹', '🥂', '🧸', '💫', '🫂', '💌', '🎀', '🫧'],
  },
];

function loadRecentStickers(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return DEFAULT_RECENT;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((s): s is string => typeof s === 'string').slice(0, 16);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_RECENT;
}

function AuthorizedStickerMedia({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const { resolvedUrl } = useAuthorizedMediaUrl(src);
  if (!resolvedUrl) {
    return <div className={`animate-pulse rounded-xl bg-black/10 dark:bg-white/10 ${className || ''}`} />;
  }
  return <img src={resolvedUrl} alt={alt} className={className} />;
}

async function cropSquareStickerFile(file: File): Promise<File> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const size = 512;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas indisponível.'));
          return;
        }
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;

        ctx.clearRect(0, 0, size, size);
        ctx.save();
        const r = 72;
        ctx.beginPath();
        ctx.moveTo(r, 0);
        ctx.lineTo(size - r, 0);
        ctx.quadraticCurveTo(size, 0, size, r);
        ctx.lineTo(size, size - r);
        ctx.quadraticCurveTo(size, size, size - r, size);
        ctx.lineTo(r, size);
        ctx.quadraticCurveTo(0, size, 0, size - r);
        ctx.lineTo(0, r);
        ctx.quadraticCurveTo(0, 0, r, 0);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        ctx.restore();

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) {
              reject(new Error('Falha ao processar figurinha.'));
              return;
            }
            const cleanName = (file.name || 'figurinha').replace(/\.[^.]+$/, '');
            resolve(new File([blob], `${cleanName}-sticker.png`, { type: 'image/png' }));
          },
          'image/png',
          0.95
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error('Erro ao recortar figurinha.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Imagem inválida.'));
    };
    img.src = objectUrl;
  });
}

export function StickerDrawer({ onSelectSticker, onClose }: StickerDrawerProps) {
  const [section, setSection] = useState<'stickers' | 'gifs' | 'create'>('stickers');
  const [activePack, setActivePack] = useState<string>('expressions');
  const [recent, setRecent] = useState<string[]>(loadRecentStickers);
  const [packs, setPacks] = useState<StickerPackItem[]>([]);
  const [loadingPacks, setLoadingPacks] = useState(true);
  const [gifSearch, setGifSearch] = useState('');
  const [pendingItem, setPendingItem] = useState<StickerItem | null>(null);

  // Pack / sticker creator state
  const [newPackName, setNewPackName] = useState('');
  const [newPackKind, setNewPackKind] = useState<'sticker' | 'gif'>('sticker');
  const [targetPackId, setTargetPackId] = useState<string>('');
  const [itemLabel, setItemLabel] = useState('');
  const [busyCreate, setBusyCreate] = useState(false);
  const [createMsg, setCreateMsg] = useState<string | null>(null);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const stickerFileRef = useRef<HTMLInputElement | null>(null);
  const gifFileRef = useRef<HTMLInputElement | null>(null);

  const fetchPacks = async () => {
    setLoadingPacks(true);
    try {
      const res = await apiFetch<{ packs: StickerPackItem[] }>('/api/stickers/packs');
      setPacks(res.packs);
      const customFirst = res.packs.find((p) => !p.isSystem);
      if (customFirst && !targetPackId) {
        setTargetPackId(customFirst.id);
      }
    } catch {
      // keep local emoji packs usable
    } finally {
      setLoadingPacks(false);
    }
  };

  useEffect(() => {
    void fetchPacks();
  }, []);

  const stickerPacks = useMemo(() => packs.filter((p) => p.kind === 'sticker'), [packs]);
  const gifPacks = useMemo(() => packs.filter((p) => p.kind === 'gif'), [packs]);
  const customPacks = useMemo(() => packs.filter((p) => !p.isSystem), [packs]);

  const filteredGifs = useMemo(() => {
    const q = gifSearch.trim().toLowerCase();
    const all = gifPacks.flatMap((p) =>
      p.items.map((item) => ({
        ...item,
        packName: p.name,
        isSystemPack: p.isSystem,
      }))
    );
    if (!q) return all;
    return all.filter(
      (g) =>
        g.label.toLowerCase().includes(q) ||
        g.content.toLowerCase().includes(q) ||
        g.packName.toLowerCase().includes(q)
    );
  }, [gifPacks, gifSearch]);

  const handlePickEmoji = (sticker: string) => {
    const nextRecent = [sticker, ...recent.filter((item) => item !== sticker)].slice(0, 16);
    setRecent(nextRecent);
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(nextRecent));
    } catch {
      // ignore storage errors
    }
    onSelectSticker({ kind: 'emoji', content: sticker });
  };

  const handleConfirmPending = () => {
    if (!pendingItem) return;
    onSelectSticker({
      kind: pendingItem.kind === 'gif' ? 'gif' : pendingItem.kind === 'image' ? 'image' : 'emoji',
      content: pendingItem.content || pendingItem.label || '',
      mediaUrl: pendingItem.mediaUrl,
      label: pendingItem.label,
    });
    setPendingItem(null);
  };

  const handleCreatePack = async () => {
    if (newPackName.trim().length < 2) {
      setCreateErr('Informe um nome com ao menos 2 caracteres.');
      return;
    }
    setBusyCreate(true);
    setCreateErr(null);
    setCreateMsg(null);
    try {
      const res = await apiFetch<{ pack: StickerPackItem }>('/api/stickers/packs', {
        method: 'POST',
        body: JSON.stringify({ name: newPackName.trim(), kind: newPackKind }),
      });
      setNewPackName('');
      setTargetPackId(res.pack.id);
      setCreateMsg(`Pacote "${res.pack.name}" criado.`);
      await fetchPacks();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Falha ao criar pacote.');
    } finally {
      setBusyCreate(false);
    }
  };

  const handleDeletePack = async (packId: string) => {
    setCreateErr(null);
    try {
      await apiFetch(`/api/stickers/packs/${packId}`, { method: 'DELETE' });
      if (targetPackId === packId) setTargetPackId('');
      if (activePack === packId) setActivePack('expressions');
      await fetchPacks();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Erro ao excluir pacote.');
    }
  };

  const handleDeleteSticker = async (stickerId: string) => {
    setCreateErr(null);
    try {
      await apiFetch(`/api/stickers/${stickerId}`, { method: 'DELETE' });
      if (pendingItem?.id === stickerId) setPendingItem(null);
      await fetchPacks();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Erro ao excluir item.');
    }
  };

  const handleUploadStickerImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyCreate(true);
    setCreateErr(null);
    setCreateMsg(null);
    try {
      const cropped = await cropSquareStickerFile(file);
      const uploaded = await uploadFileWithProgress(cropped, undefined, 'sticker');
      const selectedCustom = customPacks.find((p) => p.id === targetPackId && p.kind === 'sticker');
      await apiFetch('/api/stickers', {
        method: 'POST',
        body: JSON.stringify({
          packId: selectedCustom?.id || undefined,
          kind: 'image',
          label: itemLabel.trim() || file.name.replace(/\.[^.]+$/, '') || 'Figurinha',
          content: itemLabel.trim() || 'Figurinha',
          mediaUrl: uploaded.url,
        }),
      });
      setItemLabel('');
      setCreateMsg('Figurinha adicionada ao pacote.');
      await fetchPacks();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Falha ao criar figurinha.');
    } finally {
      setBusyCreate(false);
    }
  };

  const handleUploadGifFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyCreate(true);
    setCreateErr(null);
    setCreateMsg(null);
    try {
      const uploaded = await uploadFileWithProgress(file, undefined, 'sticker');
      const selectedCustom = customPacks.find((p) => p.id === targetPackId && p.kind === 'gif');
      await apiFetch('/api/stickers', {
        method: 'POST',
        body: JSON.stringify({
          packId: selectedCustom?.id || undefined,
          kind: 'gif',
          label: itemLabel.trim() || file.name.replace(/\.[^.]+$/, '') || 'GIF',
          content: itemLabel.trim() || 'GIF',
          mediaUrl: uploaded.url,
        }),
      });
      setItemLabel('');
      setCreateMsg('GIF salvo no pacote.');
      await fetchPacks();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : 'Falha ao enviar GIF.');
    } finally {
      setBusyCreate(false);
    }
  };

  const activeEmojiStickers =
    activePack === 'recent'
      ? recent
      : EMOJI_STICKER_PACKS.find((p) => p.id === activePack)?.stickers || [];

  const activeCustomPack = stickerPacks.find((p) => p.id === activePack);

  return (
    <div className="rounded-2xl border border-black/10 bg-[#F2F2F7] p-2.5 text-black shadow-2xl dark:border-white/10 dark:bg-[#1C1C1E] dark:text-white">
      {/* Top Section Switcher */}
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-black/[0.06] pb-2 dark:border-white/[0.06]">
        <div className="flex items-center gap-1">
          {[
            { id: 'stickers', label: 'Figurinhas', icon: Smile },
            { id: 'gifs', label: 'GIFs', icon: Film },
            { id: 'create', label: 'Criar', icon: Plus },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSection(tab.id as typeof section);
                  setPendingItem(null);
                }}
                className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'text-[#8E8E93] hover:text-black dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar figurinhas"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-black/5 text-[#8E8E93] hover:text-black dark:bg-[#2C2C2E] dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Pre-Send Confirmation Bar for Image Stickers / GIFs */}
      {pendingItem && pendingItem.mediaUrl && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-black/10 bg-white p-2 dark:border-white/10 dark:bg-[#2C2C2E]">
          <div className="flex min-w-0 items-center gap-2.5">
            <AuthorizedStickerMedia
              src={pendingItem.mediaUrl}
              alt={pendingItem.label}
              className="h-12 w-12 shrink-0 rounded-lg object-contain bg-black/5 dark:bg-black/30"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold">{pendingItem.label || 'Mídia'}</p>
              <p className="text-[11px] text-[#8E8E93]">
                {pendingItem.kind === 'gif' ? 'Confirmar envio de GIF' : 'Confirmar figurinha'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPendingItem(null)}
              className="flex h-8 items-center rounded-lg bg-black/5 px-2.5 text-xs font-medium text-[#8E8E93] dark:bg-white/10"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirmPending}
              className="flex h-8 items-center gap-1 rounded-lg bg-black px-3 text-xs font-semibold text-white dark:bg-white dark:text-black"
            >
              <Send className="h-3 w-3" />
              <span>Enviar</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: STICKERS */}
      {section === 'stickers' && (
        <>
          <div className="mb-2 flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setActivePack('recent')}
              className={`flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium ${
                activePack === 'recent'
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'bg-white/70 text-[#8E8E93] dark:bg-white/[0.05]'
              }`}
            >
              <Clock className="h-3 w-3" />
              <span>Recentes</span>
            </button>

            {EMOJI_STICKER_PACKS.map((pack) => {
              const Icon = pack.icon;
              return (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => setActivePack(pack.id)}
                  className={`flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium ${
                    activePack === pack.id
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-white/70 text-[#8E8E93] dark:bg-white/[0.05]'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{pack.label}</span>
                </button>
              );
            })}

            {stickerPacks.map((pack) => (
              <button
                key={pack.id}
                type="button"
                onClick={() => setActivePack(pack.id)}
                className={`flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium ${
                  activePack === pack.id
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'bg-white/70 text-[#8E8E93] dark:bg-white/[0.05]'
                }`}
              >
                <span>{pack.name}</span>
                <span className="font-mono-tabular opacity-70">({pack.items.length})</span>
              </button>
            ))}
          </div>

          {activeCustomPack ? (
            activeCustomPack.items.length === 0 ? (
              <div className="flex flex-col items-center py-6 text-center">
                <p className="text-xs text-[#8E8E93]">Este pacote ainda está vazio.</p>
                <button
                  type="button"
                  onClick={() => {
                    setTargetPackId(activeCustomPack.id);
                    setSection('create');
                  }}
                  className="mt-2 rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-black"
                >
                  Adicionar figurinha
                </button>
              </div>
            ) : (
              <div className="grid max-h-52 grid-cols-4 gap-2 overflow-y-auto py-1 sm:grid-cols-5">
                {activeCustomPack.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.kind === 'emoji') handlePickEmoji(item.content);
                      else setPendingItem(item);
                    }}
                    className={`flex h-16 items-center justify-center rounded-2xl border p-1 transition-transform active:scale-95 ${
                      pendingItem?.id === item.id
                        ? 'border-black bg-white dark:border-white dark:bg-white/15'
                        : 'border-transparent bg-white/70 hover:bg-white dark:bg-white/[0.05] dark:hover:bg-white/[0.1]'
                    }`}
                  >
                    {item.mediaUrl ? (
                      <AuthorizedStickerMedia
                        src={item.mediaUrl}
                        alt={item.label}
                        className="h-12 w-12 rounded-xl object-contain"
                      />
                    ) : (
                      <IosEmoji char={item.content} size={34} />
                    )}
                  </button>
                ))}
              </div>
            )
          ) : (
            <div className="grid max-h-52 grid-cols-4 gap-2 overflow-y-auto py-1 sm:grid-cols-6">
              {activeEmojiStickers.map((sticker, idx) => (
                <button
                  key={`${sticker}-${idx}`}
                  type="button"
                  onClick={() => handlePickEmoji(sticker)}
                  className="flex h-14 items-center justify-center rounded-2xl bg-white/70 transition-transform hover:bg-white active:scale-90 dark:bg-white/[0.04] dark:hover:bg-white/[0.1]"
                >
                  <IosEmoji char={sticker} size={36} />
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {/* TAB 2: GIFs */}
      {section === 'gifs' && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-1.5 dark:bg-[#2C2C2E]">
            <Search className="h-3.5 w-3.5 text-[#8E8E93]" />
            <input
              type="text"
              value={gifSearch}
              onChange={(e) => setGifSearch(e.target.value)}
              placeholder="Buscar GIFs..."
              className="w-full bg-transparent text-xs text-black placeholder-[#8E8E93] focus:outline-none dark:text-white"
            />
            {gifSearch && (
              <button type="button" onClick={() => setGifSearch('')}>
                <X className="h-3.5 w-3.5 text-[#8E8E93]" />
              </button>
            )}
          </div>

          {loadingPacks ? (
            <div className="flex justify-center py-8 text-[#8E8E93]">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : filteredGifs.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#8E8E93]">
              Nenhum GIF encontrado. Envie seus próprios GIFs na aba Criar.
            </div>
          ) : (
            <div className="grid max-h-52 grid-cols-3 gap-2 overflow-y-auto py-1">
              {filteredGifs.map((gif) => (
                <button
                  key={gif.id}
                  type="button"
                  onClick={() => setPendingItem(gif)}
                  className={`group relative overflow-hidden rounded-xl border bg-black/10 dark:bg-black/40 ${
                    pendingItem?.id === gif.id
                      ? 'border-black ring-2 ring-black dark:border-white dark:ring-white'
                      : 'border-transparent'
                  }`}
                >
                  {gif.mediaUrl && (
                    <AuthorizedStickerMedia
                      src={gif.mediaUrl}
                      alt={gif.label}
                      className="h-20 w-full object-cover"
                    />
                  )}
                  <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">
                    {gif.label || 'GIF'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CREATE & MANAGE CUSTOM STICKERS/PACKS */}
      {section === 'create' && (
        <div className="max-h-60 space-y-3 overflow-y-auto py-1 pr-0.5">
          {createMsg && (
            <p className="rounded-lg bg-black/5 px-2.5 py-1.5 text-[11px] font-medium dark:bg-white/10">
              {createMsg}
            </p>
          )}
          {createErr && (
            <p className="rounded-lg bg-[#FF453A]/15 px-2.5 py-1.5 text-[11px] text-[#FF453A]">
              {createErr}
            </p>
          )}

          {/* Upload Sticker or GIF */}
          <div className="space-y-2 rounded-xl bg-white p-2.5 dark:bg-[#2C2C2E]">
            <p className="text-[11px] font-semibold">Adicionar figurinha ou GIF</p>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={itemLabel}
                onChange={(e) => setItemLabel(e.target.value)}
                placeholder="Nome/etiqueta..."
                maxLength={40}
                className="h-8 rounded-lg bg-[#F2F2F7] px-2.5 text-xs focus:outline-none dark:bg-[#1C1C1E]"
              />
              <select
                value={targetPackId}
                onChange={(e) => setTargetPackId(e.target.value)}
                className="h-8 rounded-lg bg-[#F2F2F7] px-2 text-xs focus:outline-none dark:bg-[#1C1C1E]"
              >
                <option value="">Pacote automático</option>
                {customPacks.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.kind === 'gif' ? 'GIF' : 'Fig.'})
                  </option>
                ))}
              </select>
            </div>

            <input
              ref={stickerFileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleUploadStickerImage}
              className="hidden"
            />
            <input
              ref={gifFileRef}
              type="file"
              accept="image/gif"
              onChange={handleUploadGifFile}
              className="hidden"
            />

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={busyCreate}
                onClick={() => stickerFileRef.current?.click()}
                className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-black text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                <span>{busyCreate ? 'Enviando...' : 'Recortar imagem'}</span>
              </button>
              <button
                type="button"
                disabled={busyCreate}
                onClick={() => gifFileRef.current?.click()}
                className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-black/10 text-xs font-semibold text-black disabled:opacity-50 dark:bg-white/15 dark:text-white"
              >
                <Film className="h-3.5 w-3.5" />
                <span>Enviar GIF</span>
              </button>
            </div>
          </div>

          {/* Create Pack */}
          <div className="space-y-2 rounded-xl bg-white p-2.5 dark:bg-[#2C2C2E]">
            <p className="text-[11px] font-semibold">Novo pacote</p>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newPackName}
                onChange={(e) => setNewPackName(e.target.value)}
                placeholder="Nome do pacote"
                maxLength={40}
                className="h-8 flex-1 rounded-lg bg-[#F2F2F7] px-2.5 text-xs focus:outline-none dark:bg-[#1C1C1E]"
              />
              <select
                value={newPackKind}
                onChange={(e) => setNewPackKind(e.target.value as 'sticker' | 'gif')}
                className="h-8 rounded-lg bg-[#F2F2F7] px-2 text-xs focus:outline-none dark:bg-[#1C1C1E]"
              >
                <option value="sticker">Figurinhas</option>
                <option value="gif">GIFs</option>
              </select>
              <button
                type="button"
                disabled={busyCreate}
                onClick={handleCreatePack}
                className="flex h-8 items-center gap-1 rounded-lg bg-black px-2.5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-black"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>Criar</span>
              </button>
            </div>
          </div>

          {/* Manage Custom Packs & Items */}
          {customPacks.length > 0 && (
            <div className="space-y-2">
              {customPacks.map((pack) => (
                <div key={pack.id} className="rounded-xl bg-white p-2.5 dark:bg-[#2C2C2E]">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-semibold">
                      {pack.name} · {pack.items.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeletePack(pack.id)}
                      aria-label={`Excluir pacote ${pack.name}`}
                      className="text-xs font-medium text-[#FF453A] hover:underline"
                    >
                      Excluir pacote
                    </button>
                  </div>
                  {pack.items.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {pack.items.map((it) => (
                        <div key={it.id} className="relative rounded-lg bg-black/5 p-1 dark:bg-black/30">
                          {it.mediaUrl ? (
                            <AuthorizedStickerMedia
                              src={it.mediaUrl}
                              alt={it.label}
                              className="h-10 w-10 rounded object-contain"
                            />
                          ) : (
                            <div className="flex h-10 w-10 items-center justify-center">
                              <IosEmoji char={it.content} size={24} />
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteSticker(it.id)}
                            aria-label="Remover item"
                            className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#FF453A] text-white"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
